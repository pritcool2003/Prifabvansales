// Sentry MUST be required before all other modules (CJS instrumentation requirement).
// instrument.js is a no-op if SENTRY_DSN is not set.
const Sentry = require('./instrument');
const hideCostFrom = require('./middleware/hideCost');
const dbErrors = require('./middleware/dbErrors');

// Register ts-node only in non-production environments when running from source with uncompiled .ts files.
// M4.3C: `project` is explicit. Without it ts-node searches for tsconfig.json from the WORKING DIRECTORY, and from the
// repository root it found the Next.js config (target es5, allowJs) which silently recompiled this server to ES5, where
// Map/Set iteration yields nothing (records saved without their items). See launchGuard.js.
let tsNodeService = null;
if (process.env.NODE_ENV !== 'production') {
  try {
    tsNodeService = require('ts-node').register({
      project: require('path').join(__dirname, 'tsconfig.json'),
      compilerOptions: {
        module: "CommonJS",
        moduleResolution: "node",
        esModuleInterop: true,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        strict: false,
        skipLibCheck: true
      }
    });
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') {
      console.error('Failed to register ts-node:', err);
      throw err;
    }
  }
}
// M4.3C: refuse to start (with a clear message) if the compiler configuration is not the server's own, or if Map/Set
// iteration is broken in this process. Loaded after ts-node registration on purpose, so the canary runs through the same hook.
require('./launchGuard').enforce(tsNodeService);
require('reflect-metadata');

const express = require('express');
const { pickFields } = require('./middleware/pickFields');
// Trigger restart for Prisma client update
const cors = require('cors');
const helmet = require('helmet');
const rateLimitLib = require('express-rate-limit');
const rateLimit = rateLimitLib.rateLimit || rateLimitLib;
const ipKeyGenerator = rateLimitLib.ipKeyGenerator || ((ip) => ip);
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const { PERMISSIONS } = require('./services/permissionMatrix');
const requirePermission = require('./middleware/requirePermission');
const { v4: uuidv4 } = require('uuid');
const db = require('./database');
const validateUploadedFile = require('./middleware/upload').validateFileSignature;
const storageService = require('./services/storageService');
const fieldControl = require('./services/fieldControlService');
const fieldEvidence = require('./services/fieldEvidenceService');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Expo } = require('expo-server-sdk');
const orderService = require('./services/orderService');
const stockLedgerService = require('./services/stockLedgerService');
const { calculatePaymentStatus, roundCurrency, toMoney } = require('./services/vatService');
const { executeIdempotent, IdempotencyError } = require('./services/idempotencyService');
const auditService = require('./services/auditService');
const promotionEngine = require('./services/promotionEngine');
const receivablesService = require('./services/receivables');
const pdcService = require('./services/pdcService');
const inventoryService = require('./services/inventoryService');
const collectionService = require('./services/collectionService');
const compliancePrintService = require('./services/compliancePrintService');
const eInvoicingService = require('./services/eInvoicingService');
const integrationService = require('./services/integrationService');
const backofficeApprovalService = require('./services/backofficeApprovalService');
const returnService = require('./services/returnService');

const app = express();

// Behind a reverse proxy / load balancer (nginx, ALB...) req.ip is the PROXY's address unless Express is told how many
// proxy hops to trust. Without this every user shares one IP for the per-IP rate limits. TRUST_PROXY accepts a hop count
// ("1"), "loopback", or a comma-separated list of proxy addresses/CIDRs. Leave unset when the API is exposed directly.
if (process.env.TRUST_PROXY) {
  const raw = process.env.TRUST_PROXY.trim();
  app.set('trust proxy', /^\d+$/.test(raw) ? Number(raw) : raw === 'true' ? true : raw.includes(',') ? raw.split(',').map((x) => x.trim()) : raw);
} else if (process.env.NODE_ENV === 'production') {
  console.warn('[config] TRUST_PROXY is not set: behind a reverse proxy all clients will share the proxy IP for rate limiting. Set TRUST_PROXY=1 (one proxy hop) when running behind nginx.');
}
const PORT = process.env.PORT || 3001;
const SAFE_USER_SELECT = db.safeUserSelect;

const elevatedRoles = new Set(['ADMIN', 'ACCOUNTANT']);
const isElevated = (req) => elevatedRoles.has(req.user?.role);
const currentUserId = (req) => req.user?.userId;
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;
const taxInvoiceTemplatePath = path.join(__dirname, 'prints', 'templates', 'taxInvoice.html');
let taxInvoiceTemplatePromise;

const redactAISettings = (settings) => ({
  id: settings?.id,
  provider: settings?.provider || 'MOCK',
  modelUrl: settings?.modelUrl || null,
  updatedAt: settings?.updatedAt,
  hasApiKey: Boolean(settings?.apiKey)
});

const getSalesmanCustomerScope = async (req) => {
  if (isElevated(req)) return {};
  // Supervisor, auditor and warehouse see every customer where their role is let in at all (the route decides that).
  if (['SUPERVISOR', 'AUDITOR', 'WAREHOUSE'].includes(req.user?.role)) return {};
  if (req.user?.role !== 'SALESMAN') return { id: '__no_access__' };

  const user = await db.prisma.user.findUnique({
    where: { id: currentUserId(req) },
    select: { territoryId: true }
  });

  if (!user?.territoryId) return { id: '__no_access__' };
  return { territoryId: user.territoryId };
};

const getPagination = (query = {}) => {
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const requestedLimit = parseInt(query.limit, 10) || DEFAULT_PAGE_SIZE;
  const limit = Math.min(Math.max(requestedLimit, 1), MAX_PAGE_SIZE);

  return {
    page,
    limit,
    skip: (page - 1) * limit,
    take: limit
  };
};

const setPaginationHeaders = (res, { page, limit, total }) => {
  res.setHeader('X-Page', String(page));
  res.setHeader('X-Limit', String(limit));
  res.setHeader('X-Total-Count', String(total));
  res.setHeader('X-Total-Pages', String(Math.ceil(total / limit)));
};

const loadTaxInvoiceTemplate = async () => {
  if (!taxInvoiceTemplatePromise) {
    taxInvoiceTemplatePromise = fs.promises.readFile(taxInvoiceTemplatePath, 'utf8').catch((error) => {
      if (error.code === 'ENOENT') return null;
      taxInvoiceTemplatePromise = null;
      throw error;
    });
  }
  return taxInvoiceTemplatePromise;
};

const escapeHtml = (value = '') => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

// Fail-fast if JWT_SECRET is missing
const JWT_SECRET = process.env.JWT_SECRET;
const JWT_ACCESS_TOKEN_EXPIRES_IN = process.env.JWT_ACCESS_TOKEN_EXPIRES_IN || '15m';
const JWT_REFRESH_TOKEN_EXPIRES_IN = process.env.JWT_REFRESH_TOKEN_EXPIRES_IN || '7d';

if (!JWT_SECRET) {
  console.error('âŒ FATAL ERROR: JWT_SECRET environment variable is required but not set.');
  console.error('Please set JWT_SECRET in your .env file with a secure random string (minimum 32 characters).');
  process.exit(1);
}

if (JWT_SECRET === 'your-secret-key-change-in-production') {
  console.error('âŒ FATAL ERROR: JWT_SECRET is still set to the default value.');
  console.error('Please change JWT_SECRET in your .env file to a secure random string.');
  process.exit(1);
}

if (JWT_SECRET.length < 32 || JWT_SECRET.toLowerCase().includes('replace-with')) {
  console.error('FATAL ERROR: JWT_SECRET must be a secure random string of at least 32 characters.');
  process.exit(1);
}

// Launch readiness (group A): these routes used a disk-storage multer here, but validateUploadedFile (middleware/upload.js)
// checks the in-memory buffer, so every merchandising photo, return photo and shelf-analysis upload was refused with 400.
// They now use the shared memory uploader, which also stores the file through storageService and records its uploader.
const upload = require('./middleware/upload');
// Uploaded files live in the private_uploads directory (storageService, mode 0700) or a private S3 bucket and are served only by
// the authenticated /api/files route. Refuse to start if the local storage root was moved anywhere else.
if (path.basename(storageService.uploadDir) !== 'private_uploads') {
  console.error(`FATAL ERROR: local upload storage must be the private_uploads directory, got ${storageService.uploadDir}`);
  process.exit(1);
}

// ---------- Security Middleware ----------
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" } // Allow serving static files
}));


// ---------- Core middleware ----------
const CORS_ORIGINS = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map(s => s.trim())
  : ['http://localhost:3000', 'http://localhost:3002'];

if (process.env.NODE_ENV === 'production' && CORS_ORIGINS.includes('*')) {
  console.error('FATAL ERROR: CORS_ORIGINS cannot contain "*" in production.');
  process.exit(1);
}

app.use(cors({
  origin: CORS_ORIGINS,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Mobile-Client']
}));

// ---- Rate limiting (M4) ------------------------------------------------------------------------------------------
// Two layers so that several employees behind one depot IP do not lock each other out:
//   * per ACCOUNT (email) for credential guessing: failed attempts only, default 10 / 15 min
//   * per IP as an abuse backstop: failed attempts only, default 200 / 15 min (a whole depot, not one person)
// Successful logins are never counted. All values are configurable through environment variables.
const envInt = (name, fallback) => { const n = parseInt(process.env[name], 10); return Number.isFinite(n) && n > 0 ? n : fallback; };
const RATE_WINDOW_MS = envInt('RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000);
const tokenSubject = (req) => {
  const raw = (req.headers.authorization || '').split(' ')[1] || req.cookies?.auth_token;
  if (!raw) return null;
  const decoded = jwt.decode(raw); // key only: authentication is still done by authenticateToken
  return decoded && (decoded.userId || decoded.sub) ? String(decoded.userId || decoded.sub) : null;
};
const authAccountLimiter = rateLimit({
  windowMs: RATE_WINDOW_MS, max: envInt('AUTH_ACCOUNT_RATE_LIMIT_MAX', 10),
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `acct:${String(req.body?.email || '').trim().toLowerCase() || ipKeyGenerator(req.ip)}`,
  message: { error: 'Too many failed login attempts for this account, please try again later', code: 'ACCOUNT_RATE_LIMITED' },
  standardHeaders: true, legacyHeaders: false,
});
const authIpLimiter = rateLimit({
  windowMs: RATE_WINDOW_MS, max: envInt('AUTH_IP_RATE_LIMIT_MAX', 200),
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip)}`,
  message: { error: 'Too many failed login attempts from this network, please try again later', code: 'IP_RATE_LIMITED' },
  standardHeaders: true, legacyHeaders: false,
});
app.use(express.json({ limit: '10mb' }));
app.use(cookieParser());
app.use(['/api/auth/login', '/api/auth/register', '/api/auth/refresh-token'], authIpLimiter, authAccountLimiter);
// Licensed modules (2026-12-24): optional modules answer 403 MODULE_NOT_ENABLED when the installation's licence lacks them.
app.use(require('./middleware/moduleGate').moduleGate);

// Static
// Uploaded evidence is private; access is provided through the authenticated file route below.

// Request logging
// Structured request logging with request IDs
app.use((req, res, next) => {
  const requestId = uuidv4().split('-')[0];
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  const start = Date.now();

  res.on('finish', () => {
    const duration = Date.now() - start;
    console.log(JSON.stringify({
      ts: new Date().toISOString(),
      rid: requestId,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      duration: `${duration}ms`,
      user: req.user?.userId || 'anon'
    }));
  });

  next();
});

// Rate limiting for uploads
const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 50,
  message: 'Too many upload requests',
  standardHeaders: true, legacyHeaders: false,
});

// Rate limiting for write-heavy endpoints: per signed-in user (default 300 writes / 15 min) plus a per-IP ceiling
// (default 3000 / 15 min) that covers a whole depot behind one address. Reads are never counted.
const isRead = (req) => ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
const writeUserLimiter = rateLimit({
  windowMs: RATE_WINDOW_MS, max: envInt('WRITE_USER_RATE_LIMIT_MAX', envInt('WRITE_RATE_LIMIT_MAX', 300)),
  skip: isRead,
  keyGenerator: (req) => { const u = tokenSubject(req); return u ? `user:${u}` : `ip:${ipKeyGenerator(req.ip)}`; },
  message: { error: 'Too many write requests for this user, please slow down', code: 'USER_RATE_LIMITED' },
  standardHeaders: true, legacyHeaders: false,
});
const writeIpLimiter = rateLimit({
  windowMs: RATE_WINDOW_MS, max: envInt('WRITE_IP_RATE_LIMIT_MAX', 3000),
  skip: isRead,
  keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip)}`,
  message: { error: 'Too many write requests from this network, please try again later', code: 'IP_RATE_LIMITED' },
  standardHeaders: true, legacyHeaders: false,
});
const writeLimiter = [writeIpLimiter, writeUserLimiter];

// Rate limiting for location tracking
const locationLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, max: 30,
  standardHeaders: true, legacyHeaders: false,
});

// Apply endpoint-specific rate limiters
app.use('/api/merchandising/photos', uploadLimiter);
app.use('/api/returns/photos', uploadLimiter);
app.use('/api/ai/analyze-shelf', uploadLimiter);
app.use(['/api/ai/order-from-document', '/api/ai/read-cheque', '/api/ai/order-from-text'], uploadLimiter);

app.use('/api/orders', writeLimiter);
app.use('/api/collections', writeLimiter);
app.use('/api/returns', writeLimiter);
app.use('/api/settlements', writeLimiter);
app.use('/api/backoffice/approvals', writeLimiter);
app.use('/api/integrations', writeLimiter);

app.use('/api/tracking/location', locationLimiter);

// ---------- Auth middleware ----------
const authenticateToken = async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  let token = authHeader && authHeader.split(' ')[1];
  if (!token) token = req.cookies.auth_token;
  if (!token) return res.status(401).json({ error: 'Access token required', code: 'AUTH_REQUIRED' });

  jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }, async (err, decoded) => {
    // Security review (2026-12-25): a refresh token is signed with the same key but must never work as an access token
    // (it lives 7 days and survives logout). Only access tokens carry a role.
    if (!err && (!decoded || decoded.type === 'refresh' || !decoded.role)) {
      return res.status(401).json({ error: 'Invalid or expired token', code: 'AUTH_INVALID' });
    }
    if (err) {
      // Token expired or invalid, try to refresh
      if (err.name === 'TokenExpiredError') {
        const refreshToken = req.cookies.refresh_token;
        if (refreshToken) {
          try {
            const refreshResult = await refreshAccessToken(refreshToken);
            if (refreshResult.success) {
              // Set new tokens in cookies
              res.cookie('auth_token', refreshResult.accessToken, {
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'strict',
                maxAge: 15 * 60 * 1000 // 15 minutes
              });
              res.cookie('refresh_token', refreshResult.refreshToken, {
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'strict',
                maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
              });

              // Verify the new token and continue
              jwt.verify(refreshResult.accessToken, JWT_SECRET, { algorithms: ['HS256'] }, (verifyErr, newDecoded) => {
                if (verifyErr) {
                  return res.status(401).json({ error: 'Invalid token after refresh', code: 'AUTH_INVALID' });
                }
                req.user = newDecoded; hideCostFrom(req, res);
                next();
              });
              return;
            }
          } catch (refreshError) {
            console.error('Token refresh failed:', refreshError.message);
          }
        }
      }

      console.error('Token verification failed:', err.message);
      // 401 = the caller is not (or no longer) authenticated; 403 is reserved for authenticated callers lacking permission.
      return res.status(401).json({ error: 'Invalid or expired token', code: err.name === 'TokenExpiredError' ? 'AUTH_EXPIRED' : 'AUTH_INVALID' });
    }
    // Takeover: an access token stays valid for up to its lifetime (15 min) after the account is deleted or its role changes.
    // Check the account (cached for a few seconds) so deletion and role changes take effect almost immediately.
    accountStatus.check(decoded).then((state) => {
      if (state === 'gone') return res.status(401).json({ error: 'Account is no longer active', code: 'AUTH_REVOKED' });
      if (state === 'role-changed') return res.status(401).json({ error: 'Account permissions changed; sign in again', code: 'AUTH_REVOKED' });
      req.user = decoded; hideCostFrom(req, res);
      next();
    }).catch(next);
  });
};

// Account status cache for authenticateToken (takeover). Default 10 s; ACCOUNT_CHECK_TTL_MS=0 checks every request.
const accountStatus = (() => {
  const cache = new Map();
  const ttl = () => Math.max(0, parseInt(process.env.ACCOUNT_CHECK_TTL_MS ?? '10000', 10) || 0);
  return {
    async check(decoded) {
      const id = decoded && decoded.userId;
      if (!id) return 'gone';
      const hit = cache.get(id);
      let row = hit && hit.until > Date.now() ? hit.row : null;
      if (!row) {
        row = await db.prisma.user.findUnique({ where: { id }, select: { role: true, deletedAt: true } });
        row = row || { missing: true };
        if (cache.size > 10000) cache.clear();
        cache.set(id, { row, until: Date.now() + ttl() });
      }
      if (row.missing || row.deletedAt) return 'gone';
      if (decoded.role && row.role !== decoded.role) return 'role-changed';
      return 'ok';
    },
    forget(id) { cache.delete(id); }
  };
})();

// Role-based access control middleware
const requireRole = (allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }

    next();
  };
};

// Role groups used by the route guards below (the permission matrix remains the authority for PERM-guarded routes).
// USER (self-registration role, no permissions) is in none of them.
const ROLE = Object.freeze({
  OFFICE: ['ADMIN', 'ACCOUNTANT'],
  MANAGERS: ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'],
  OVERSIGHT: ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR'],
  FIELD: ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'SALESMAN'],
  FIELD_AND_WAREHOUSE: ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'SALESMAN', 'WAREHOUSE'],
  SALES_READERS: ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR', 'SALESMAN'], // supervisors and auditors read orders and routes, as they already read invoices
  BACKOFFICE: ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR', 'WAREHOUSE'],
  STAFF: ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR', 'WAREHOUSE', 'SALESMAN'],
  AUDIT_READERS: ['ADMIN', 'ACCOUNTANT', 'AUDITOR']
});
const methodRoles = require('./middleware/methodRoles');
// Vehicles: field staff update fuel/mileage/status (mobile); only managers register or remove vehicles.
const vehicleGuard = (req, res, next) => {
  const allowed = ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? ROLE.STAFF : (req.method === 'PUT' || req.method === 'PATCH') ? ROLE.FIELD_AND_WAREHOUSE : ROLE.MANAGERS;
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  if (!allowed.includes(req.user.role)) return res.status(403).json({ error: 'Insufficient permissions' });
  // Security review (2026-12-25): who drives which van, and its registration, are manager decisions.
  if (!ROLE.MANAGERS.includes(req.user.role) && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
    && ['salesmanId', 'plateNumber', 'model', 'capacityKg', 'capacityVol'].some((k) => req.body && req.body[k] !== undefined)) {
    return res.status(403).json({ error: 'Only a manager can change the van registration or its salesman' });
  }
  next();
};

// Refresh token helper function
const refreshAccessToken = async (refreshToken) => {
  try {
    // Verify refresh token
    const decoded = jwt.verify(refreshToken, JWT_SECRET, { algorithms: ['HS256'] });
    if (!decoded || decoded.type !== 'refresh') throw new Error('Not a refresh token');

    // Check if refresh token exists in database
    const storedToken = await db.getRefreshToken(refreshToken);
    if (!storedToken || storedToken.expiresAt < new Date() || !storedToken.user || storedToken.user.deletedAt) {
      throw new Error('Refresh token expired or invalid');
    }

    // Delete old refresh token
    await db.deleteRefreshToken(refreshToken);

    // Generate new tokens
    const newAccessToken = jwt.sign(
      { userId: storedToken.userId, email: storedToken.user.email, role: storedToken.user.role },
      JWT_SECRET,
      { expiresIn: JWT_ACCESS_TOKEN_EXPIRES_IN }
    );

    const newRefreshToken = jwt.sign(
      { userId: storedToken.userId, type: 'refresh', jti: crypto.randomUUID() },
      JWT_SECRET,
      { expiresIn: JWT_REFRESH_TOKEN_EXPIRES_IN }
    );

    // Store new refresh token
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days
    await db.createRefreshToken(newRefreshToken, storedToken.userId, expiresAt);

    return {
      success: true,
      accessToken: newAccessToken,
      refreshToken: newRefreshToken
    };
  } catch (error) {
    return { success: false, error: error.message };
  }
};
const CSRF_COOKIE = 'csrf_token';
const isNativeMobileClient = (req) => req.get('X-Mobile-Client') === 'vansales-native';
const COOKIE_SECURE = process.env.COOKIE_SECURE !== undefined
  ? process.env.COOKIE_SECURE === 'true'
  : process.env.NODE_ENV === 'production';
const AUTH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: COOKIE_SECURE,
  sameSite: 'strict',
  path: '/'
};
const setCsrfCookie = (res, token = crypto.randomBytes(32).toString('hex')) => {
  res.cookie(CSRF_COOKIE, token, { httpOnly: false, secure: AUTH_COOKIE_OPTIONS.secure, sameSite: 'strict', path: '/', maxAge: 15 * 60 * 1000 });
  return token;
};
const csrfProtection = (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.path === '/api/auth/csrf' || req.path === '/api/auth/login' || req.path === '/api/portal/auth/login') return next();
  if (req.headers.authorization) return next();
  const cookieToken = req.cookies?.[CSRF_COOKIE];
  const headerToken = req.get('X-CSRF-Token');
  if (!cookieToken || !headerToken || cookieToken.length !== headerToken.length || !crypto.timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken))) {
    return res.status(403).json({ error: 'CSRF validation failed' });
  }
  next();
};
app.get('/api/files/:filename', authenticateToken, async (req, res) => {
  const filename = path.basename(req.params.filename);
  if (filename !== req.params.filename || filename.includes('..')) {
    return res.status(400).json({ error: 'Invalid file name' });
  }

  // Launch readiness (group A): a file is served to the user who uploaded it and to back-office roles (ADMIN, ACCOUNTANT,
  // SUPERVISOR, AUDITOR, WAREHOUSE), who review delivery proofs, return and merchandising photos. Files uploaded before
  // stored_files existed have no owner row and are served to back-office roles only. Refusals answer 404, like a missing file,
  // so file names cannot be probed.
  const record = await db.prisma.storedFile.findUnique({ where: { filename }, select: { uploadedById: true } }).catch(() => undefined);
  if (record === undefined) return res.status(503).json({ error: 'File storage is temporarily unavailable' });
  const isOwner = Boolean(record && record.uploadedById && record.uploadedById === currentUserId(req));
  if (!isOwner && !ROLE.BACKOFFICE.includes(req.user?.role)) {
    return res.status(404).json({ error: 'File not found' });
  }

  try {
    const fileData = await storageService.getFile({ filename });
    res.setHeader('Content-Type', fileData.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (fileData.contentLength) {
      res.setHeader('Content-Length', String(fileData.contentLength));
    }

    if (fileData.stream && typeof fileData.stream.pipe === 'function') {
      return fileData.stream.pipe(res);
    } else {
      return res.status(404).json({ error: 'File not found' });
    }
  } catch (_error) {
    return res.status(404).json({ error: 'File not found' });
  }
});

// ---------- Health & root ----------
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', timestamp: new Date().toISOString(), uptime: process.uptime() });
});

app.get('/ready', async (_req, res) => {
  // M4.3D: not ready until required database initialization (default settings and document series) has succeeded.
  if (!db.isInitialized()) return res.status(503).json({ status: 'not_ready', reason: 'database_initialization_pending' });
  try {
    await db.prisma.$queryRaw`SELECT 1`;
    res.status(200).json({ status: 'ready', timestamp: new Date().toISOString() });
  } catch (error) {
    console.error('Readiness check failed:', error.message);
    res.status(503).json({ status: 'not_ready' });
  }
});

// Public mobile runtime configuration (ops / remote config — no auth required for bootstrap).
app.get('/api/mobile/runtime-config', (_req, res) => {
  res.status(200).json({
    environment: process.env.NODE_ENV || 'development',
    logLevel: process.env.MOBILE_LOG_LEVEL || 'info',
    printerType: process.env.MOBILE_PRINTER_TYPE || 'auto',
    apiBaseUrl: process.env.PUBLIC_API_URL || undefined,
    featureFlags: {
      bluetooth_print: process.env.FF_BLUETOOTH_PRINT !== 'false',
      barcode_scan: process.env.FF_BARCODE_SCAN !== 'false',
      push_notifications: process.env.FF_PUSH_NOTIFICATIONS !== 'false',
      background_location: process.env.FF_BACKGROUND_LOCATION !== 'false',
      merchandising_gallery: process.env.FF_MERCHANDISING_GALLERY !== 'false',
      ops_health_banner: process.env.FF_OPS_HEALTH_BANNER === 'true',
    },
    sentryEnabled: Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN),
    analyticsEnabled: process.env.MOBILE_ANALYTICS_ENABLED !== 'false',
    healthCheckIntervalMs: Number(process.env.MOBILE_HEALTH_INTERVAL_MS) || 60000,
    updatedAt: new Date().toISOString(),
  });
});

app.get('/', (req, res) => {
  res.json({
    message: 'Vansales Backend API',
    version: '1.0.0',
    endpoints: {
      auth: '/api/auth/*',
      dashboard: '/api/dashboard/*',
      customers: '/api/customers',
      products: '/api/products',
      categories: '/api/categories',
      orders: '/api/orders'
    }
  });
});

// ---------- Create default admin ----------
const createDefaultAdmin = async () => {
  // Only seed admin if explicitly requested via environment variable
  if (process.env.SEED_ADMIN !== 'true') return;

  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;

  if (!email || !password) {
    console.warn('âš ï¸  SEED_ADMIN=true but ADMIN_EMAIL/ADMIN_PASSWORD not set. Skipping.');
    return;
  }

  if (password.length < 12) {
    console.error('âŒ ADMIN_PASSWORD must be at least 12 characters.');
    return;
  }

  try {
    const existing = await db.getUserByEmail(email);
    if (!existing) {
      const hashedPassword = await bcrypt.hash(password, 12);
      await db.createUser({
        id: uuidv4(),
        email,
        password: hashedPassword,
        name: 'Admin',
        role: 'ADMIN'
      });
      console.log('âœ… Admin user seeded (credentials NOT logged)');
    }
  } catch (error) {
    console.error('Error seeding admin:', error.message);
  }
};

// ---------- Validation Middleware ----------
const validate = require('./middleware/validate');
const { loginSchema, registerSchema, createCustomerSchema, createOrderSchema } = require('./schemas');

app.use(csrfProtection);

// ---------- ADDED (Sprint 1): Settings/Series/Credit/Debit routes ----------
// âœ… FIXED: All sensitive endpoints now require authentication
app.use('/api/settings/company', authenticateToken, require('./routes/settingsCompany'));
app.use('/api/series', authenticateToken, methodRoles({ read: ROLE.OFFICE, write: ROLE.OFFICE }), require('./routes/series'));
app.use('/api/credit-notes', authenticateToken, methodRoles({ read: ROLE.OVERSIGHT, write: ROLE.OFFICE }), require('./routes/creditNotes'));
app.use('/api/debit-notes', authenticateToken, methodRoles({ read: ROLE.OVERSIGHT, write: ROLE.OFFICE }), require('./routes/debitNotes'));
app.use(['/api/analytics/forecast', '/api/analytics/abc', '/api/analytics/salesman-score'], authenticateToken, requireRole(ROLE.OVERSIGHT));
app.use('/api/analytics', authenticateToken, methodRoles({ read: ROLE.STAFF, write: ROLE.MANAGERS }), require('./routes/analytics'));
app.use('/api/reports/summary', authenticateToken, requireRole(ROLE.OVERSIGHT));
app.use('/api/reports', authenticateToken, require('./routes/operationalReports'));
app.use('/api/compliance', authenticateToken, require('./routes/compliance'));
app.use('/api/backoffice', authenticateToken, require('./routes/backoffice'));
app.use('/api/warehouse', authenticateToken, require('./routes/warehouse'));
app.use('/api/purchase-orders', authenticateToken, require('./routes/purchaseOrders'));
app.use('/api/sales-sessions', authenticateToken, methodRoles({ read: ROLE.OVERSIGHT, write: ROLE.MANAGERS }), require('./routes/salesSessions'));
app.use('/api/sales-targets', authenticateToken, methodRoles({ read: ROLE.OVERSIGHT, write: ROLE.MANAGERS }), require('./routes/salesTargets'));
app.use('/api/deliveries', authenticateToken, methodRoles({ read: ROLE.STAFF, write: ROLE.FIELD_AND_WAREHOUSE }), require('./presentation/delivery/DeliveryRoutes').default);
app.use('/api/vehicles', authenticateToken, vehicleGuard, require('./presentation/vehicle/VehicleRoutes').default);
app.use('/api/van-transfers', authenticateToken, require('./routes/vanTransfers'));
app.use('/api/stock-ledger', authenticateToken, require('./routes/stockLedger'));
app.use('/api/expenses', authenticateToken, require('./routes/expenses'));
// Competitor coverage (2026-12-24): surveys/audits and customer assets (coolers, racks, POSM). Role rules per route in the router.
const fieldExecutionRoutes = require('./routes/fieldExecution');
app.use('/api/surveys', authenticateToken, requireRole(ROLE.STAFF), fieldExecutionRoutes.surveys);
app.use('/api/assets', authenticateToken, requireRole(ROLE.STAFF), fieldExecutionRoutes.assets);
// Competitor coverage (2026-12-24): B2B self-service portal (own authentication) and its office administration.
const portalRoutes = require('./routes/portal');
app.use('/api/portal', writeLimiter, portalRoutes.portal);
app.use('/api/portal-admin', authenticateToken, requireRole(ROLE.MANAGERS), portalRoutes.admin);
if (process.env.RECURRING_ORDERS_INTERVAL_MS !== '0') {
  const everyMs = Math.max(60000, Number(process.env.RECURRING_ORDERS_INTERVAL_MS) || 3600000);
  const tick = () => require('./services/licenceService').isEnabled('B2B_PORTAL')
    .then((on) => (on ? require('./services/portalService').processDueRecurring() : null))
    .catch((e) => console.error('Recurring orders run failed:', e));
  setInterval(tick, everyMs).unref();
}
// AI features (2026-12-24): order from text / photo / PDF, cheque reading, shelf confirmation, AI call log.
app.use('/api/ai', authenticateToken, requireRole(ROLE.STAFF), require('./routes/ai'));
// Knowledge base (2026-12-25): help articles for every signed-in user; administrators edit them.
app.use('/api/kb', authenticateToken, require('./routes/knowledgeBase')({ requireRole, logAction: (...x) => logAction(...x) }));
// Demo sample data (2026-12-24): load for testing, then keep or remove exactly what was added. ADMIN only.
app.use('/api/demo-data', authenticateToken, requireRole(['ADMIN']), require('./routes/demoData')({ jwtSecret: JWT_SECRET, logAction: (...a) => logAction(...a) }));
// UAE data rules (2026-12-24): privacy notices, consent, data requests, retention, breach register, data location.
app.use('/api/privacy', authenticateToken, requireRole(ROLE.STAFF), require('./routes/privacy'));
if (process.env.RETENTION_INTERVAL_MS !== '0') {
  const everyMs = Math.max(3600000, Number(process.env.RETENTION_INTERVAL_MS) || 6 * 3600000);
  const tick = () => require('./services/settingsService').get('privacy.retention')
    .then((cfg) => (cfg.enabled === false ? null : require('./services/privacyService').runRetention({ dryRun: false })))
    .catch((e) => console.error('Retention run failed:', e));
  setInterval(tick, everyMs).unref();
}
// Licensed modules (2026-12-24): licence status and installation, module list for the apps.
{
  const licence = require('./services/licenceService');
  const sendLicenceError = (res, e) => (e instanceof licence.LicenceError ? res.status(e.statusCode).json({ error: e.message, code: e.code }) : (console.error('Licence error:', e), res.status(500).json({ error: 'Internal server error' })));
  // which modules are on (web menus, phone screens); every signed-in staff user
  app.get('/api/modules', authenticateToken, (req, res) => licence.summary().then((s) => res.json({ status: s.status, message: s.message, modules: s.modules, catalogue: s.catalogue })).catch((e) => sendLicenceError(res, e)));
  app.get('/api/licence', authenticateToken, requireRole(['ADMIN']), (req, res) => licence.summary().then((s) => res.json(s)).catch((e) => sendLicenceError(res, e)));
  app.put('/api/licence', authenticateToken, requireRole(['ADMIN']), (req, res) => licence.install(req.body?.key, req.user).then(() => licence.summary()).then((s) => res.json(s)).catch((e) => sendLicenceError(res, e)));
}
// Essential gaps (2026-12-24): planned vs actual route, skip reasons, automatic field warnings, return authorisation limits.
const fieldWarningRoutes = require('./routes/fieldWarnings');
app.use('/api/route-compliance', authenticateToken, requireRole(ROLE.STAFF), fieldWarningRoutes.compliance);
app.use('/api/visit-skips', authenticateToken, requireRole(ROLE.STAFF), fieldWarningRoutes.skips);
app.use('/api/field-warnings', authenticateToken, requireRole(ROLE.STAFF), fieldWarningRoutes.warnings);
app.use('/api/return-authorization', authenticateToken, requireRole(ROLE.STAFF), fieldWarningRoutes.returnAuth);
if (process.env.FIELD_WARNINGS_INTERVAL_MS !== '0') {
  const everyMs = Math.max(60000, Number(process.env.FIELD_WARNINGS_INTERVAL_MS) || 3600000);
  const tick = () => require('./services/fieldWarningsService').runFieldWarnings().catch((e) => console.error('Field warnings run failed:', e));
  setInterval(tick, everyMs).unref();
}
// Competitor coverage (2026-12-24): exception approval codes, field integrity alerts, messaging (rules per route in the router).
const fieldControlRoutes = require('./routes/fieldControl');
app.use('/api/exception-approvals', authenticateToken, requireRole(ROLE.STAFF), fieldControlRoutes.approvals);
app.use('/api/field-alerts', authenticateToken, requireRole(ROLE.STAFF), fieldControlRoutes.alerts);
app.use('/api/messages', authenticateToken, requireRole(ROLE.STAFF), fieldControlRoutes.messages);
// Competitor coverage (2026-12-24): customer contacts (salesmen may add/edit for their customers; managers delete) and delivery windows.
const sendEvidenceError = (res, error) => {
  if (error instanceof fieldEvidence.FieldEvidenceError) return res.status(error.statusCode).json({ error: error.message, code: error.code });
  console.error('Customer contact error:', error);
  return res.status(500).json({ error: 'Internal server error' });
};
app.get('/api/customers/:id/contacts', authenticateToken, requireRole(ROLE.STAFF), (req, res) => fieldEvidence.listContacts(req.params.id, req.user).then((r) => res.json(r)).catch((e) => sendEvidenceError(res, e)));
app.post('/api/customers/:id/contacts', authenticateToken, requireRole(ROLE.FIELD), (req, res) => fieldEvidence.saveContact(req.params.id, null, req.body || {}, req.user).then((r) => res.status(201).json(r)).catch((e) => sendEvidenceError(res, e)));
app.put('/api/customers/:id/contacts/:contactId', authenticateToken, requireRole(ROLE.FIELD), (req, res) => fieldEvidence.saveContact(req.params.id, req.params.contactId, req.body || {}, req.user).then((r) => res.json(r)).catch((e) => sendEvidenceError(res, e)));
app.delete('/api/customers/:id/contacts/:contactId', authenticateToken, requireRole(ROLE.MANAGERS), (req, res) => fieldEvidence.deleteContact(req.params.id, req.params.contactId, req.user).then((r) => res.json(r)).catch((e) => sendEvidenceError(res, e)));
app.put('/api/customers/:id/delivery-window', authenticateToken, requireRole(ROLE.MANAGERS), (req, res) => fieldEvidence.setDeliveryWindow(req.params.id, req.body || {}, req.user).then((r) => res.json(r)).catch((e) => sendEvidenceError(res, e)));
app.use('/api/settlements', authenticateToken, require('./routes/settlements'));
app.use('/api/customer-pricing', authenticateToken, require('./routes/customerPricing'));
app.use('/api/shifts', authenticateToken, methodRoles({ read: ROLE.STAFF, write: ROLE.FIELD }), require('./routes/shifts'));
app.use('/api/discounts', authenticateToken, methodRoles({ read: ROLE.STAFF, write: ROLE.OFFICE }), require('./routes/discounts'));
const promotionWriteGuard = methodRoles({ read: ROLE.STAFF, write: ROLE.OFFICE });
// POST /api/promotions/calculate is a read-style calculation with its own permission check (promotion:view), registered below.
app.use('/api/promotions', authenticateToken, (req, res, next) => (req.method === 'POST' && req.path === '/calculate' ? next() : promotionWriteGuard(req, res, next)), require('./routes/promotions'));
app.use('/api/journey-plans', authenticateToken, require('./routes/journeyPlans'));
app.use('/api/route-optimization', authenticateToken, requireRole(ROLE.FIELD), require('./routes/routeOptimization'));
app.use('/api/gamification', authenticateToken, requireRole(ROLE.STAFF), require('./routes/gamification'));
app.use('/api/load-balancing', authenticateToken, requireRole(ROLE.FIELD_AND_WAREHOUSE), require('./routes/loadBalancing'));
app.use('/api/settings/ai', authenticateToken, require('./routes/settingsAI'));
app.use('/api/einvoicing', authenticateToken, require('./routes/einvoicing'));
app.use('/api/sync', authenticateToken, require('./routes/sync'));
app.use('/api/mobile', authenticateToken, require('./routes/mobile'));
app.use('/api/integrations', authenticateToken, require('./routes/integrations'));
app.use('/api/inventory', authenticateToken, require('./routes/inventory'));
app.use('/api/pdcs', authenticateToken, require('./routes/receivables').pdcRouter);
app.use('/api/receivables', authenticateToken, require('./routes/receivables').receivablesRouter);

// ---------- Auth routes ----------
// Idempotent: reuse a well-formed token that is already in the cookie (refreshing its lifetime) instead of rotating it, so
// concurrent first requests from one browser cannot invalidate each other's token (M4.1).
app.get('/api/auth/csrf', (req, res) => {
  const existing = req.cookies?.[CSRF_COOKIE];
  const reusable = typeof existing === 'string' && /^[0-9a-f]{64}$/.test(existing) ? existing : undefined;
  res.json({ csrfToken: setCsrfCookie(res, reusable) });
});

const DUMMY_PASSWORD_HASH = bcrypt.hashSync('timing-equaliser-not-a-real-password', 10);
app.post('/api/auth/login', validate(loginSchema), async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });

    const user = await db.getUserByEmail(email);
    // Takeover: a deleted (deactivated) account could still sign in. It now gets the same answer as a wrong password.
    // Security review (2026-12-25): spend the same bcrypt time either way, so response time does not reveal which emails exist.
    if (!user || user.deletedAt) { await bcrypt.compare(password, DUMMY_PASSWORD_HASH); return res.status(401).json({ error: 'Invalid credentials' }); }

    const isValidPassword = await bcrypt.compare(password, user.password);
    if (!isValidPassword) return res.status(401).json({ error: 'Invalid credentials' });

    // Generate access token (short-lived)
    const accessToken = jwt.sign(
      { userId: user.id, email: user.email, role: user.role },
      JWT_SECRET,
      { expiresIn: JWT_ACCESS_TOKEN_EXPIRES_IN }
    );

    // Generate refresh token (long-lived)
    const refreshToken = jwt.sign(
      { userId: user.id, type: 'refresh', jti: crypto.randomUUID() },
      JWT_SECRET,
      { expiresIn: JWT_REFRESH_TOKEN_EXPIRES_IN }
    );

    // Store refresh token in database
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days
    await db.createRefreshToken(refreshToken, user.id, expiresAt);

    // Set access token cookie (short-lived)
    res.cookie('auth_token', accessToken, { ...AUTH_COOKIE_OPTIONS, maxAge: 15 * 60 * 1000 });

    // Set refresh token cookie (long-lived)
    res.cookie('refresh_token', refreshToken, { ...AUTH_COOKIE_OPTIONS, maxAge: 7 * 24 * 60 * 60 * 1000 });

    console.log(`âœ… User ${user.email} logged in successfully`);

    // Audit Log
    await logAction(user.id, 'LOGIN', 'USER', user.id, 'User logged in', req);

    res.json({
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      csrfToken: setCsrfCookie(res),
      ...(isNativeMobileClient(req) ? { token: accessToken, refreshToken } : {})
    });
  } catch (error) {
    console.error('Login error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Refresh token endpoint
app.post('/api/auth/refresh-token', async (req, res) => {
  try {
    const refreshToken = req.cookies.refresh_token || req.body?.refreshToken;
    if (!refreshToken) {
      return res.status(401).json({ error: 'Refresh token required' });
    }

    const result = await refreshAccessToken(refreshToken);
    if (!result.success) {
      res.clearCookie('auth_token');
      res.clearCookie('refresh_token');
      return res.status(401).json({ error: result.error });
    }

    // Set new tokens in cookies
    res.cookie('auth_token', result.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 15 * 60 * 1000 // 15 minutes
    });

    res.cookie('refresh_token', result.refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
    });

    res.json({
      success: true,
      csrfToken: setCsrfCookie(res),
      ...(isNativeMobileClient(req) ? { token: result.accessToken, refreshToken: result.refreshToken } : {})
    });
  } catch (error) {
    console.error('Refresh token error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Internal server error' });
  }
});
app.post('/api/auth/register', validate(registerSchema), async (req, res) => {
  try {
    if (process.env.ENABLE_PUBLIC_REGISTRATION !== 'true') {
      return res.status(403).json({ error: 'Public registration is disabled' });
    }

    const { email, password, name } = req.body;
    if (!email || !password || !name) return res.status(400).json({ error: 'Email, password, and name are required' });

    const existingUser = await db.getUserByEmail(email);
    if (existingUser) return res.status(400).json({ error: 'User already exists' });

    const hashedPassword = await bcrypt.hash(password, 10);
    const userId = uuidv4();
    await db.createUser({ id: userId, email, password: hashedPassword, name, role: 'USER' });

    // Generate tokens
    const accessToken = jwt.sign(
      { userId, email, role: 'USER' },
      JWT_SECRET,
      { expiresIn: JWT_ACCESS_TOKEN_EXPIRES_IN }
    );

    const refreshToken = jwt.sign(
      { userId, type: 'refresh', jti: crypto.randomUUID() },
      JWT_SECRET,
      { expiresIn: JWT_REFRESH_TOKEN_EXPIRES_IN }
    );

    // Store refresh token
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await db.createRefreshToken(refreshToken, userId, expiresAt);

    // Set cookies
    res.cookie('auth_token', accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 15 * 60 * 1000
    });

    res.cookie('refresh_token', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });

    console.log(`âœ… User ${email} registered successfully`);

    // Audit Log
    await logAction(userId, 'REGISTER', 'USER', userId, 'User registered', req);

    res.status(201).json({
      user: { id: userId, email, name, role: 'USER' },
      csrfToken: setCsrfCookie(res),
      ...(isNativeMobileClient(req) ? { token: accessToken, refreshToken } : {})
    });
  } catch (error) {
    console.error('Registration error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  const refreshToken = req.cookies.refresh_token || req.body?.refreshToken;
  const { invalidateAll } = req.body || {};
  const authHeader = req.headers['authorization'];
  const accessToken = authHeader && authHeader.split(' ')[1];

  try {
    if (invalidateAll && accessToken) {
      const decoded = jwt.verify(accessToken, JWT_SECRET, { algorithms: ['HS256'] });
      if (decoded && decoded.type !== 'refresh' && decoded.role) await db.deleteUserRefreshTokens(decoded.userId);
    } else if (refreshToken) {
      await db.prisma.refreshToken.deleteMany({
        where: { token: refreshToken }
      });
    }
  } catch (error) {
    console.error('Logout token invalidation error:', error?.message || error);
  }

  res.clearCookie('auth_token', AUTH_COOKIE_OPTIONS);
  res.clearCookie('refresh_token', AUTH_COOKIE_OPTIONS);
  res.clearCookie(CSRF_COOKIE, { path: '/', sameSite: 'strict', secure: AUTH_COOKIE_OPTIONS.secure });
  console.log('âœ… User logged out');
  res.json({ message: 'Logged out successfully' });
});

app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const user = await db.getUserById(req.user.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ user: { id: user.id, email: user.email, name: user.name, role: user.role } });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/notifications/device-token', authenticateToken, async (req, res) => {
  try {
    const { token } = req.body || {};

    if (!token || typeof token !== 'string') {
      return res.status(400).json({ error: 'Valid push token is required' });
    }

    if (!Expo.isExpoPushToken(token)) {
      return res.status(400).json({ error: 'Invalid Expo push token' });
    }

    await db.updateUser(req.user.userId, { pushToken: token });
    res.json({ success: true });
  } catch (error) {
    console.error('Register device token error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to register push token' });
  }
});

app.delete('/api/notifications/device-token', authenticateToken, async (req, res) => {
  try {
    await db.updateUser(req.user.userId, { pushToken: null });
    res.json({ success: true });
  } catch (error) {
    console.error('Remove device token error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to remove push token' });
  }
});

app.get('/api/notifications', authenticateToken, async (req, res) => {
  try {
    const now = new Date();
    // Security review (2026-12-25): the bell showed every role who signed in, every receipt and every cheque in the company.
    const oversight = ROLE.OVERSIGHT.includes(req.user.role);
    const isSalesman = req.user.role === 'SALESMAN';
    const nextThirtyDays = new Date(now);
    nextThirtyDays.setDate(nextThirtyDays.getDate() + 30);
    const nextSevenDays = new Date(now);
    nextSevenDays.setDate(nextSevenDays.getDate() + 7);

    const [
      pendingApprovals,
      complianceItems,
      products,
      pdcs,
      auditLogs
    ] = await Promise.all([
      !oversight ? [] : db.prisma.backofficeApproval.findMany({
        where: { status: 'PENDING' },
        orderBy: { requestedAt: 'desc' },
        take: 5
      }).catch(() => []),
      !oversight ? [] : db.prisma.complianceItem.findMany({
        where: {
          deletedAt: null,
          completedAt: null,
          dueDate: { lte: nextThirtyDays }
        },
        orderBy: { dueDate: 'asc' },
        take: 8
      }).catch(() => []),
      !(oversight || req.user.role === 'WAREHOUSE') ? [] : db.prisma.$queryRaw`
        SELECT id, name, sku, stock_quantity AS "stockQuantity", min_stock_level AS "minStockLevel", updated_at AS "updatedAt"
        FROM products WHERE deleted_at IS NULL AND status = 'active' AND min_stock_level > 0 AND stock_quantity <= min_stock_level
        ORDER BY updated_at DESC LIMIT 5`.catch(() => []),
      !(oversight || isSalesman) ? [] : db.prisma.pDC.findMany({
        where: {
          ...(isSalesman ? { customer: await getSalesmanCustomerScope(req) } : {}),
          status: 'PENDING',
          dueDate: { lte: nextSevenDays }
        },
        include: { customer: { select: { name: true } } },
        orderBy: { dueDate: 'asc' },
        take: 5
      }).catch(() => []),
      db.prisma.auditLog.findMany({
        where: ['ADMIN', 'ACCOUNTANT', 'AUDITOR'].includes(req.user.role) ? {} : { userId: req.user.userId },
        include: { user: { select: { name: true, email: true } } },
        orderBy: { ts: 'desc' },
        take: 8
      }).catch(() => [])
    ]);

    const notifications = [];
    const dateOnly = (value) => new Date(value).toISOString().slice(0, 10);
    const relativeDue = (value) => {
      const due = new Date(value);
      due.setHours(0, 0, 0, 0);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const days = Math.round((due.getTime() - today.getTime()) / 86400000);
      if (days < 0) return `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} overdue`;
      if (days === 0) return 'Due today';
      return `Due in ${days} day${days === 1 ? '' : 's'}`;
    };

    pendingApprovals.forEach((approval) => {
      notifications.push({
        id: `approval-${approval.id}`,
        type: 'approval',
        severity: 'warning',
        title: 'Approval pending',
        message: `${approval.approvalNo || approval.type} needs review`,
        href: '/dashboard/notifications',
        created_at: approval.requestedAt
      });
    });

    complianceItems.forEach((item) => {
      const dueDate = new Date(item.dueDate);
      notifications.push({
        id: `compliance-${item.id}`,
        type: 'compliance',
        severity: dueDate < now ? 'critical' : 'warning',
        title: dueDate < now ? 'Compliance overdue' : 'Compliance due soon',
        message: `${item.title} - ${relativeDue(item.dueDate)}`,
        href: '/dashboard/compliance',
        created_at: item.dueDate
      });
    });

    products
      .filter((product) => product.minStockLevel > 0 && product.stockQuantity <= product.minStockLevel)
      .slice(0, 5)
      .forEach((product) => {
        notifications.push({
          id: `stock-${product.id}`,
          type: 'stock',
          severity: product.stockQuantity === 0 ? 'critical' : 'warning',
          title: product.stockQuantity === 0 ? 'Out of stock' : 'Low stock',
          message: `${product.name}${product.sku ? ` (${product.sku})` : ''}: ${product.stockQuantity}/${product.minStockLevel}`,
          href: '/dashboard/products',
          created_at: product.updatedAt
        });
      });

    pdcs.forEach((pdc) => {
      const dueDate = new Date(pdc.dueDate);
      notifications.push({
        id: `pdc-${pdc.id}`,
        type: 'collection',
        severity: dueDate < now ? 'critical' : 'info',
        title: dueDate < now ? 'PDC overdue' : 'PDC due soon',
        message: `${pdc.customer?.name || 'Customer'} cheque ${pdc.chequeNo} - ${relativeDue(pdc.dueDate)}`,
        href: '/dashboard/collections/pdc',
        created_at: pdc.dueDate
      });
    });

    const auditCopy = (log) => {
      const actor = log.user?.name || log.user?.email || 'System';
      const action = log.action.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
      if (log.action === 'LOGIN') return { title: 'User signed in', message: `${actor} signed in` };
      if (log.action === 'DOWNLOAD_VAT_RETURN') return { title: 'VAT return downloaded', message: `${log.entityId} downloaded by ${actor}` };
      if (log.action === 'FILE_VAT_RETURN') return { title: 'VAT return filed', message: `${log.entityId} filed by ${actor}` };
      if (log.action === 'GENERATE_REPORT') return { title: 'Report generated', message: `${log.entity} report generated by ${actor}` };
      return { title: action, message: `${log.entity} ${log.entityId} by ${actor}` };
    };

    auditLogs.forEach((log) => {
      const copy = auditCopy(log);
      notifications.push({
        id: `activity-${log.id}`,
        type: 'activity',
        severity: 'info',
        title: copy.title,
        message: copy.message,
        href: '/dashboard/reports',
        created_at: log.ts
      });
    });

    notifications.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    res.json({
      notifications: notifications.slice(0, 20).map((notification) => ({
        ...notification,
        created_at: new Date(notification.created_at).toISOString(),
        date: dateOnly(notification.created_at)
      }))
    });
  } catch (error) {
    console.error('Get notifications error:', error);
    res.status(500).json({ error: 'Failed to fetch notifications' });
  }
});
// ---------- Users ----------
app.get('/api/users', authenticateToken, requireRole(ROLE.BACKOFFICE), async (req, res) => {
  try {
    const role = req.query.role;
    // Supervisors, storekeepers and auditors choose a salesman in many forms: they get the names only.
    if (!ROLE.OFFICE.includes(req.user.role)) {
      if (role !== 'SALESMAN') return res.status(403).json({ error: 'Insufficient permissions' });
      return res.json(await db.prisma.user.findMany({ where: { role: 'SALESMAN', deletedAt: null }, select: { id: true, name: true, role: true, territoryId: true }, orderBy: { name: 'asc' } }));
    }
    res.json(await db.getUsers(role));
  } catch (error) { console.error('Get users error:', error); res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/users', authenticateToken, requireRole(['ADMIN']), async (req, res) => {
  try {
    const { email, password, name, role, phone } = req.body;
    if (!email || !password || !name || !role) {
      return res.status(400).json({ error: 'Email, password, name, and role are required' });
    }

    // Validate role against Prisma UserRole enum
    const VALID_ROLES = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR', 'WAREHOUSE', 'SALESMAN', 'USER'];
    if (!VALID_ROLES.includes(role)) {
      return res.status(400).json({ error: `Invalid role. Must be one of: ${VALID_ROLES.join(', ')}` });
    }

    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters long' });
    }

    const existingUser = await db.getUserByEmail(email);
    if (existingUser) return res.status(400).json({ error: 'User already exists' });

    const hashedPassword = await bcrypt.hash(password, 10);
    const userId = uuidv4();

    // Create user with validated role
    await db.createUser({
      id: userId,
      email,
      password: hashedPassword,
      name,
      phone: phone ? String(phone).trim().slice(0, 30) : null,
      role
    });

    console.log(`âœ… User created by admin: ${email} (${role})`);

    // Audit Log
    await logAction(req.user.userId, 'CREATE', 'USER', userId, `Created user ${email} as ${role}`, req);

    res.status(201).json({
      id: userId,
      email,
      name,
      role
    });
  } catch (error) {
    console.error('Create user error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/users/:id', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT', 'SALESMAN']), async (req, res) => {
  try {
    if (req.user.role === 'SALESMAN' && req.params.id !== req.user.userId) return res.status(403).json({ error: 'Insufficient permissions' });
    const user = await db.getUserById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ user });
  } catch (error) {
    console.error('Get user by id error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/users/:id', authenticateToken, requireRole(['ADMIN']), async (req, res) => {
  try {
    const { id } = req.params;
    const { name, email, role, password, phone } = req.body;

    // Security review (2026-12-25): only real roles; a password shorter than 8 is refused instead of silently ignored.
    const ALL_ROLES = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR', 'WAREHOUSE', 'SALESMAN', 'USER'];
    if (role !== undefined && !ALL_ROLES.includes(role)) return res.status(400).json({ error: `Invalid role. Must be one of: ${ALL_ROLES.join(', ')}` });
    if (password !== undefined && password !== '' && String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters long' });
    if (id === req.user.userId && role !== undefined && role !== 'ADMIN') return res.status(400).json({ error: 'You cannot remove your own administrator role' });

    const updateData = { name, email, role, ...(phone !== undefined ? { phone: phone ? String(phone).trim().slice(0, 30) : null } : {}) };
    if (password) {
      updateData.password = await bcrypt.hash(password, 10);
    }

    const before = await db.prisma.user.findUnique({ where: { id }, select: { role: true } });
    const updatedUser = await db.updateUser(id, updateData);
    // A new password or role signs the user out everywhere (refresh tokens deleted; access tokens fail the account check).
    if (password || (role !== undefined && before && before.role !== role)) {
      await db.deleteUserRefreshTokens(id);
      accountStatus.forget(id);
    }
    console.log(`âœ… User updated: ${email} (${role})`);

    // Audit Log
    await logAction(req.user.userId, 'UPDATE', 'USER', id, `Updated user ${email}`, req);

    res.json(updatedUser);
  } catch (error) {
    console.error('Update user error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/users/:id', authenticateToken, requireRole(['ADMIN']), async (req, res) => {
  try {
    const { id } = req.params;

    // Prevent deleting self
    if (id === req.user.userId) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }

    await db.deleteUser(id);
    await db.deleteUserRefreshTokens(id); // takeover: sign the deleted user out everywhere
    accountStatus.forget(id);
    console.log(`âœ… User deleted: ${id}`);

    // Audit Log
    await logAction(req.user.userId, 'DELETE', 'USER', id, `Deleted user ${id}`, req);

    res.json({ message: 'User deleted successfully' });
  } catch (error) {
    console.error('Delete user error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ---------- Dashboard ----------
// The salesman's own day: only his orders, visits, receipts and van. Company figures stay with the office (below).
app.get('/api/dashboard/my-day', authenticateToken, requireRole(['SALESMAN']), async (req, res) => {
  try {
    const { todaysSales, todaysVisits, todaysCollections, totalOrders, pendingOrders, activeOrders, completedOrders, recentOrders, totalVans } = await db.getDashboardStats(req.user.userId, 'SALESMAN');
    res.json({ todaysSales, todaysVisits, todaysCollections, totalOrders, pendingOrders, activeOrders, completedOrders, totalVans, recentOrders: recentOrders.map((o) => ({ id: o.id, orderNumber: o.orderNumber, status: o.status, totalAmount: o.totalAmount, createdAt: o.createdAt, customer_name: o.customer_name })) });
  } catch (error) { console.error('My day error:', error); res.status(500).json({ error: 'Internal server error' }); }
});
app.get('/api/dashboard/stats', authenticateToken, requireRole(ROLE.BACKOFFICE), async (req, res) => {
  try { res.json(await db.getDashboardStats(req.user.userId, req.user.role)); }
  catch (error) {
    console.error('Dashboard stats error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/dashboard/revenue-trend', authenticateToken, requireRole(ROLE.BACKOFFICE), async (req, res) => {
  try { res.json(await db.getDashboardRevenueTrend(req.user.userId, req.user.role)); }
  catch (error) {
    console.error('Dashboard revenue trend error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/dashboard/activity', authenticateToken, requireRole(ROLE.BACKOFFICE), async (req, res) => {
  try { res.json(await db.getDashboardActivity(req.user.userId, req.user.role)); }
  catch (error) {
    console.error('Dashboard activity error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/dashboard/top-performers', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT', 'SUPERVISOR']), async (req, res) => {
  try { res.json(await db.getDashboardTopPerformers()); }
  catch (error) {
    console.error('Dashboard top performers error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/dashboard/fleet-status', authenticateToken, requireRole(ROLE.BACKOFFICE), async (req, res) => {
  try { res.json(await db.getDashboardFleetStatus(req.user.userId, req.user.role)); }
  catch (error) {
    console.error('Dashboard fleet status error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ---------- Categories ----------
app.get('/api/categories', authenticateToken, requireRole(ROLE.STAFF), async (req, res) => {
  try { res.json(await db.getCategories()); }
  catch (error) { console.error('Get categories error:', error); res.status(500).json({ error: 'Internal server error' }); }
});
app.post('/api/categories', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const fields = pickFields(req.body, ['name', 'description', 'status']);
    if (!String(fields.name || '').trim()) return res.status(400).json({ error: 'Category name is required' });
    const categoryData = await db.prisma.category.create({ data: { ...fields, name: String(fields.name).trim() } });
    console.log(`âœ… Category created: ${categoryData.name}`);
    res.status(201).json(categoryData);
  } catch (error) { console.error('Create category error:', error); res.status(500).json({ error: 'Internal server error' }); }
});
app.put('/api/categories/:id', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const { id } = req.params;
    const updateData = pickFields(req.body, ['name', 'description', 'status']);
    if (updateData.name !== undefined && !String(updateData.name || '').trim()) return res.status(400).json({ error: 'Category name is required' });
    const found = await db.prisma.category.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
    if (!found) return res.status(404).json({ error: 'Category not found' });
    await db.updateCategory(id, updateData);
    console.log(`âœ… Category updated: ${id}`);
    res.json({ id, ...updateData });
  } catch (error) { console.error('Update category error:', error); res.status(500).json({ error: 'Internal server error' }); }
});
app.delete('/api/categories/:id', authenticateToken, requireRole(['ADMIN']), async (req, res) => {
  try { await db.deleteCategory(req.params.id); console.log(`âœ… Category deleted: ${req.params.id}`); res.json({ message: 'Category deleted successfully' }); }
  catch (error) { console.error('Delete category error:', error); if (dbErrors(res, error)) return; res.status(500).json({ error: 'Internal server error' }); }
});

// ---------- Products ----------
const searchService = require('./services/searchService');
// Lists used by pickers and list pages. Search runs in the database (any word order, best match first), never on one loaded page.
const withoutCost = (req, rows) => (req.user.role === 'SALESMAN' ? rows.map(({ cost, ...rest }) => rest) : rows);
app.get('/api/products', authenticateToken, requireRole(ROLE.STAFF), async (req, res) => {
  try {
    const pagination = getPagination(req.query);
    const status = ['active', 'inactive'].includes(req.query.status) ? req.query.status : undefined;
    const categoryId = typeof req.query.categoryId === 'string' && req.query.categoryId ? req.query.categoryId : undefined;
    if (searchService.wordsOf(req.query.search).length) {
      const { rows, total } = await searchService.searchProducts(req.query.search, { status, categoryId, skip: pagination.skip, take: pagination.take, include: { category: true } });
      setPaginationHeaders(res, { ...pagination, total });
      return res.json(withoutCost(req, rows));
    }
    const where = { deletedAt: null, ...(status ? { status } : {}), ...(categoryId ? { categoryId } : {}) };
    const [products, total] = await Promise.all([
      db.prisma.product.findMany({ where, include: { category: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: pagination.skip, take: pagination.take }),
      db.prisma.product.count({ where })
    ]);
    setPaginationHeaders(res, { ...pagination, total });
    res.json(withoutCost(req, products));
  }
  catch (error) { console.error('Get products error:', error); res.status(500).json({ error: 'Internal server error' }); }
});
// Products (takeover): fields are whitelisted and validated. The request body used to be passed to Prisma as-is, so the web
// form (which sends `supervisorCategory`) and the server's own snake_case timestamps made every create and update fail with
// HTTP 500, and stock_quantity could be overwritten without a ledger entry. Stock now changes only through the ledger
// (opening balance, GRN, transfers, adjustments, sales); a product starts with stock 0.
const PRODUCT_TEXT = ['itemCode', 'name', 'description', 'imageUrl', 'categoryId', 'brandId', 'itemGroup', 'itemLob', 'barcode', 'sku', 'erpCode', 'hsn', 'status', 'salesmanSupervisorCategory'];
const PRODUCT_MONEY = ['price', 'cost'];
const PRODUCT_DECIMAL = ['weight', 'volume'];
const PRODUCT_INT = ['shelfLife', 'minStockLevel'];
const PRODUCT_BOOL = ['isPromotional', 'isTaxApplicable', 'hasExcise', 'isNewLaunch'];
const productError = (message, code = 'INVALID_PRODUCT', statusCode = 400) => Object.assign(new Error(message), { statusCode, code });
function productDataFrom(body, { creating }) {
  const src = { ...(body || {}) };
  if (src.supervisorCategory !== undefined && src.salesmanSupervisorCategory === undefined) src.salesmanSupervisorCategory = src.supervisorCategory;
  const stockSent = src.stockQuantity ?? src.stock_quantity ?? src.current_stock;
  if (stockSent !== undefined && stockSent !== null && stockSent !== '' && Number(stockSent) !== 0) {
    throw productError('Stock is not edited on the product. Record it through an opening balance, a goods receipt or a stock adjustment so the stock ledger stays complete.', 'STOCK_VIA_LEDGER_ONLY');
  }
  const data = {};
  for (const k of PRODUCT_TEXT) if (src[k] !== undefined) data[k] = src[k] === null || src[k] === '' ? (k === 'name' ? src[k] : null) : String(src[k]).trim();
  for (const k of PRODUCT_MONEY) if (src[k] !== undefined) {
    const v = Number(src[k]);
    if (!Number.isFinite(v) || v < 0 || v >= 1e8 || Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) throw productError(`${k} must be a non-negative amount with at most 2 decimals`);
    data[k] = v;
  }
  for (const k of PRODUCT_DECIMAL) if (src[k] !== undefined) {
    if (src[k] === null || src[k] === '') { data[k] = null; continue; }
    const v = Number(src[k]); if (!Number.isFinite(v) || v < 0) throw productError(`${k} must be a non-negative number`); data[k] = v;
  }
  for (const k of PRODUCT_INT) if (src[k] !== undefined) {
    if (src[k] === null || src[k] === '') { data[k] = k === 'minStockLevel' ? 0 : null; continue; }
    const v = Number(src[k]); if (!Number.isInteger(v) || v < 0) throw productError(`${k} must be a non-negative whole number`); data[k] = v;
  }
  for (const k of PRODUCT_BOOL) if (src[k] !== undefined) { if (typeof src[k] !== 'boolean') throw productError(`${k} must be true or false`); data[k] = src[k]; }
  if (src.vatPercentage !== undefined) {
    const v = Number(src.vatPercentage); if (!Number.isFinite(v) || v < 0 || v > 100) throw productError('vatPercentage must be between 0 and 100'); data.vatPercentage = v;
  }
  // The VAT class and the percentage must agree: orders use the percentage, the phone and returns use the class. Setting 0% alone
  // left the class at 5%, so the phone charged VAT on zero-rated goods.
  if (src.vatClass !== undefined) {
    if (!['STANDARD5', 'ZERO', 'EXEMPT'].includes(src.vatClass)) throw productError('vatClass must be STANDARD5, ZERO or EXEMPT');
    data.vatClass = src.vatClass; data.vatPercentage = src.vatClass === 'STANDARD5' ? 5 : 0;
  } else if (data.vatPercentage !== undefined) {
    if (![0, 5].includes(data.vatPercentage)) throw productError('VAT in the UAE is 5% or 0%');
    data.vatClass = data.vatPercentage === 5 ? 'STANDARD5' : 'ZERO';
  }
  if (creating || data.name !== undefined) {
    if (typeof data.name !== 'string' || data.name.trim().length < 2) throw productError('name is required (at least 2 characters)');
    data.name = data.name.trim();
  }
  if (data.status !== undefined && data.status !== null && !['active', 'inactive'].includes(data.status)) throw productError('status must be active or inactive');
  return data;
}
const sendProductError = (res, error, context) => {
  if (error && error.code === 'P2002') return res.status(409).json({ error: 'Item code already exists', code: 'DUPLICATE_ITEM_CODE' });
  if (error && (error.code === 'P2003' || error.code === 'P2025')) return res.status(400).json({ error: 'Unknown category, brand or product', code: 'INVALID_REFERENCE' });
  if (error && error.statusCode) return res.status(error.statusCode).json({ error: error.message, code: error.code });
  console.error(`${context} error:`, error);
  return res.status(500).json({ error: 'Internal server error' });
};
app.get('/api/products/:id', authenticateToken, requireRole(ROLE.STAFF), async (req, res) => {
  try {
    const product = await db.prisma.product.findFirst({ where: { id: req.params.id, deletedAt: null }, include: { category: true, brand: true } });
    if (!product) return res.status(404).json({ error: 'Product not found', code: 'PRODUCT_NOT_FOUND' });
    res.json(withoutCost(req, [product])[0]);
  } catch (error) { sendProductError(res, error, 'Get product'); }
});
app.post('/api/products', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const data = productDataFrom(req.body, { creating: true });
    const product = await db.prisma.$transaction(async (tx) => {
      const created = await tx.product.create({ data });
      await auditService.record({ prisma: tx, actor: req, entity: 'Product', entityId: created.id, action: 'PRODUCT_CREATED', details: { itemCode: created.itemCode, name: created.name, price: Number(created.price) } });
      return created;
    });
    res.status(201).json(product);
  } catch (error) { sendProductError(res, error, 'Create product'); }
});
app.put('/api/products/:id', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const data = productDataFrom(req.body, { creating: false });
    if (!Object.keys(data).length) return res.status(400).json({ error: 'Nothing to update', code: 'INVALID_PRODUCT' });
    const product = await db.prisma.$transaction(async (tx) => {
      const before = await tx.product.findFirst({ where: { id: req.params.id, deletedAt: null } });
      if (!before) throw productError('Product not found', 'PRODUCT_NOT_FOUND', 404);
      const updated = await tx.product.update({ where: { id: before.id }, data });
      const changed = Object.keys(data).filter((k) => String(before[k] ?? '') !== String(updated[k] ?? ''));
      if (changed.length) {
        await auditService.record({ prisma: tx, actor: req, entity: 'Product', entityId: before.id, action: changed.includes('price') ? 'PRODUCT_PRICE_CHANGED' : 'PRODUCT_UPDATED',
          details: { changed, before: Object.fromEntries(changed.map((k) => [k, before[k] === null ? null : String(before[k])])), after: Object.fromEntries(changed.map((k) => [k, updated[k] === null ? null : String(updated[k])])) } });
      }
      return updated;
    });
    res.json(product);
  } catch (error) { sendProductError(res, error, 'Update product'); }
});
app.delete('/api/products/:id', authenticateToken, requireRole(['ADMIN']), async (req, res) => {
  try { await db.deleteProduct(req.params.id); console.log(`âœ… Product deleted: ${req.params.id}`); res.json({ message: 'Product deleted successfully' }); }
  catch (error) { console.error('Delete product error:', error); if (dbErrors(res, error)) return; res.status(500).json({ error: 'Internal server error' }); }
});

// Top bar search (2026-12-25): a few best matches per kind, limited to what the role may open.
app.get('/api/search', authenticateToken, requireRole(ROLE.STAFF), async (req, res) => {
  try {
    const q = searchService.normalize(req.query.q);
    if (q.length < 2) return res.json({ products: [], customers: [], orders: [], invoices: [], articles: [] });
    const role = req.user.role; const sales = ROLE.SALES_READERS.includes(role);
    const own = role === 'SALESMAN' ? { salesmanId: currentUserId(req) } : {};
    const number = { contains: q, mode: 'insensitive' };
    const [products, customers, orders, invoices, articles] = await Promise.all([
      searchService.searchProducts(q, { take: 5, select: { id: true, name: true, itemCode: true, price: true } }).then((r) => r.rows),
      ROLE.FIELD.includes(role) ? searchService.searchCustomers(q, { scope: await getSalesmanCustomerScope(req), take: 5, select: { id: true, name: true, customerCode: true, phone: true } }).then((r) => r.rows) : [],
      sales ? db.prisma.order.findMany({ where: { deletedAt: null, ...own, orderNumber: number }, select: { id: true, orderNumber: true, status: true, customer: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 5 }) : [],
      sales ? db.prisma.invoice.findMany({ where: { deletedAt: null, ...(role === 'SALESMAN' ? { order: own } : {}), invoiceNo: number }, select: { id: true, invoiceNo: true, status: true, order: { select: { customer: { select: { name: true } } } } }, orderBy: { createdAt: 'desc' }, take: 5 }) : [],
      require('./services/knowledgeBaseService').search(q, { role, lang: req.query.lang, take: 5 })
    ]);
    res.json({ products, customers, orders, invoices, articles });
  } catch (error) { console.error('Search error:', error); res.status(500).json({ error: 'Internal server error' }); }
});

// ---------- Customers ----------
app.get('/api/customers', authenticateToken, requireRole(ROLE.FIELD), async (req, res) => {
  try {
    const customerScope = await getSalesmanCustomerScope(req);
    const pagination = getPagination(req.query);
    if (searchService.wordsOf(req.query.search).length) {
      const { rows, total } = await searchService.searchCustomers(req.query.search, { scope: customerScope, skip: pagination.skip, take: pagination.take });
      setPaginationHeaders(res, { ...pagination, total });
      return res.json(rows);
    }
    const where = { deletedAt: null, ...customerScope };
    const [customers, total] = await Promise.all([
      db.prisma.customer.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: pagination.skip, take: pagination.take }),
      db.prisma.customer.count({ where })
    ]);
    setPaginationHeaders(res, { ...pagination, total });
    res.json(customers);
  } catch (error) {
    console.error('Get customers error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get a single customer by ID
// M4.3F: registered BEFORE /api/customers/:id on purpose. After it, Express matched "generate-code" as an id and always answered 404 "Customer not found".
app.get('/api/customers/generate-code', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT', 'SALESMAN']), async (req, res) => {
  try {
    const customerCode = await db.reserveDocumentNumber('CUST', 'MAIN');
    res.json({ customerCode });
  } catch (error) {
    console.error('Generate customer code error:', error);
    if (error && error.code === 'SERIES_NOT_CONFIGURED') return res.status(503).json({ error: error.message, code: error.code });
    res.status(500).json({ error: 'Failed to generate customer code' });
  }
});

app.get('/api/customers/:id', authenticateToken, requireRole(ROLE.FIELD), async (req, res) => {
  try {
    const { id } = req.params;
    const customerScope = await getSalesmanCustomerScope(req);
    const customer = await db.prisma.customer.findFirst({
      where: { id, deletedAt: null, ...customerScope }
    });

    if (!customer) {
      return res.status(404).json({ error: 'Customer not found' });
    }

    res.json(customer);
  } catch (error) {
    console.error('Get customer error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Generate next customer code using atomic DocumentSeries
app.post('/api/customers', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT', 'SALESMAN']), validate(createCustomerSchema), async (req, res) => {
  try {
    const customerData = { ...req.body };
    const isSalesman = req.user.role === 'SALESMAN';
    // Credit terms and ERP identity are office decisions: a salesman-created customer gets the defaults, whatever is sent.
    if (isSalesman) {
      for (const k of ['creditLimit', 'creditDays', 'rebate', 'erpCode', 'customerCode', 'status']) delete customerData[k];
    }
    // A customer created by a salesman belongs to the salesman's territory (otherwise the salesman could not see it afterwards).
    let territoryId = customerData.territoryId || customerData.territory_id || undefined;
    if (isSalesman) {
      const me = await db.prisma.user.findUnique({ where: { id: currentUserId(req) }, select: { territoryId: true } });
      territoryId = me?.territoryId || undefined;
    }

    // Takeover: retry-safe with a clientRequestId / Idempotency-Key (same key + same body = same customer, never a second one).
    const result = await executeIdempotent({ req, entityType: 'customers', action: 'create', handler: () => db.prisma.$transaction(async (prisma) => {
      const customerCode = customerData.customerCode || (await db.reserveDocumentNumber('CUST', 'MAIN', prisma));
      const created = await prisma.customer.create({
        data: {
          customerCode,
          firstName: customerData.firstName,
          lastName: customerData.lastName,
          name: customerData.name,
          email: customerData.email,
          phone: customerData.phone,
          profileImageUrl: customerData.profileImageUrl,
          officeAddress: customerData.officeAddress,
          homeAddress: customerData.homeAddress,
          address: customerData.address,
          city: customerData.city,
          state: customerData.state,
          postalCode: customerData.postalCode,
          country: customerData.country || 'UAE',
          region: customerData.region,
          emirate: customerData.emirate || 'Dubai',
          latitude: customerData.latitude,
          longitude: customerData.longitude,
          erpCode: customerData.erpCode,
          customerGroup: customerData.customerGroup,
          customerCategory: customerData.customerCategory,
          customerType: customerData.customerType,
          grandChannel: customerData.grandChannel,
          parentChannel: customerData.parentChannel,
          salesOrganization: customerData.salesOrganization,
          trn: customerData.trn,
          trnName: customerData.trnName,
          vatTreatment: customerData.vatTreatment || 'Registered',
          withVat: customerData.withVat !== undefined ? customerData.withVat : true,
          rebate: customerData.rebate || 0,
          creditLimit: customerData.creditLimit || 0,
          creditDays: customerData.creditDays ?? 30, // 0 = cash customer
          shipToParty: customerData.shipToParty,
          soldToParty: customerData.soldToParty,
          payer: customerData.payer,
          billToParty: customerData.billToParty,
          expiryDate: customerData.expiryDate,
          bilingualNameAr: customerData.bilingualNameAr,
          ...(territoryId ? { territoryId } : {}),
        }
      });

      await integrationService.createOutboxEvent({
        eventType: integrationService.OUTBOX_EVENT_TYPES.CUSTOMER_CREATED,
        aggregateType: 'Customer',
        aggregateId: created.id,
        payload: {
          customerId: created.id,
          customerCode: created.customerCode,
          name: created.name,
          email: created.email,
          phone: created.phone,
          erpCode: created.erpCode,
          trn: created.trn,
          status: created.status,
          createdAt: created.createdAt
        },
        prisma
      });

      return created;
    }) });

    const customer = result.body;
    console.log(`Customer created: ${customer.name} (${customer.customerCode})${result.replayed ? ' [replay]' : ''}`);
    res.status(result.statusCode).json(customer);
  } catch (error) {
    if (error && error.code === 'P2002') {
      const target = [].concat(error.meta?.target || error.meta?.driverAdapterError?.cause?.constraint?.fields || []).join(',');
      return res.status(409).json({
        error: /customer_code|customerCode/.test(target) || !target
          ? 'Customer code already exists. If no code was supplied, the CUST series is behind an existing code: move it forward (PATCH /api/series/:id {next_no}).'
          : `Duplicate value (${target})`,
        code: 'DUPLICATE_CUSTOMER'
      });
    }
    if (error && error.statusCode) {
      if (error.statusCode >= 500) console.error('Create customer error:', error.message);
      return res.status(error.statusCode).json({ error: error.message, code: error.code });
    }
    console.error('Create customer error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});
app.put('/api/customers/:id', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT', 'SALESMAN']), async (req, res) => {
  try {
    const customerScope = await getSalesmanCustomerScope(req);
    const existing = await db.prisma.customer.findFirst({
      where: { id: req.params.id, deletedAt: null, ...customerScope }
    });
    if (!existing) return res.status(404).json({ error: 'Customer not found' });

    // Security review (2026-12-25): the raw body was written, so a salesman could raise his own customers' credit limit.
    const updateData = require('./services/customerEditService').customerChanges(existing, req.body, req.user.role);
    if (!Object.keys(updateData).length) return res.json({ id: existing.id, customerCode: existing.customerCode, name: existing.name, unchanged: true });

    const updated = await db.prisma.$transaction(async (prisma) => {
      const customer = await prisma.customer.update({
        where: { id: req.params.id },
        data: updateData,
        select: {
          id: true,
          customerCode: true,
          name: true,
          email: true,
          phone: true,
          erpCode: true,
          trn: true,
          status: true,
          updatedAt: true
        }
      });

      await integrationService.createOutboxEvent({
        eventType: integrationService.OUTBOX_EVENT_TYPES.CUSTOMER_UPDATED,
        aggregateType: 'Customer',
        aggregateId: customer.id,
        payload: {
          customerId: customer.id,
          customerCode: customer.customerCode,
          name: customer.name,
          email: customer.email,
          phone: customer.phone,
          erpCode: customer.erpCode,
          trn: customer.trn,
          status: customer.status,
          updatedAt: customer.updatedAt
        },
        idempotencyKey: `${integrationService.OUTBOX_EVENT_TYPES.CUSTOMER_UPDATED}:${customer.id}:${customer.updatedAt.getTime()}`,
        prisma
      });

      return customer;
    });
    const sensitive = ['creditLimit', 'creditDays', 'rebate', 'status', 'isBlocked', 'territoryId', 'trn', 'latitude', 'longitude', 'geofenceRadius'].filter((k) => k in updateData && String(existing[k]) !== String(updateData[k]));
    if (sensitive.length) await require('./services/auditService').record({ actor: req.user, entity: 'Customer', entityId: existing.id, action: 'CUSTOMER_CONTROLS_CHANGED', details: { changes: sensitive.map((k) => ({ field: k, from: existing[k] === null || existing[k] === undefined ? null : String(existing[k]), to: updateData[k] === null ? null : String(updateData[k]) })) } });
    console.log(`âœ… Customer updated: ${req.params.id}`);
    res.json(updated);
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message, code: error.code, details: error.details });
    if (error.code === 'P2003') return res.status(400).json({ error: 'Unknown territory' });
    console.error('Update customer error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});
app.delete('/api/customers/:id', authenticateToken, requireRole(['ADMIN']), async (req, res) => {
  try { await db.deleteCustomer(req.params.id); console.log(`âœ… Customer deleted: ${req.params.id}`); res.json({ message: 'Customer deleted successfully' }); }
  catch (error) { console.error('Delete customer error:', error); if (dbErrors(res, error)) return; res.status(500).json({ error: 'Internal server error' }); }
});
app.get('/api/customers/:id/aging', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT', 'SALESMAN']), async (req, res) => {
  try {
    const customerScope = await getSalesmanCustomerScope(req);
    const existing = await db.prisma.customer.findFirst({
      where: { id: req.params.id, deletedAt: null, ...customerScope },
      select: { id: true }
    });
    if (!existing) return res.status(404).json({ error: 'Customer not found' });
    // The old query named a column alias in HAVING and always failed; figures now come from the receivables service.
    const st = await require('./services/receivables').getCustomerStatement(req.params.id);
    res.json({ customerId: req.params.id, aging: st.aging, openInvoices: st.openInvoices });
  }
  catch (error) { console.error('Get customer aging error:', error); res.status(500).json({ error: 'Internal server error' }); }
});

// ---------- Orders ----------
// Status counts for the tabs, over everything that matches (not only the loaded page).
const statusCounts = async (model, where) => {
  const rows = await model.groupBy({ by: ['status'], where, _count: { _all: true } });
  const counts = Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
  return { all: rows.reduce((n, r) => n + r._count._all, 0), ...counts };
};
app.get('/api/orders', authenticateToken, requireRole(ROLE.SALES_READERS), async (req, res) => {
  try {
    const base = { deletedAt: null, ...(req.user.role === 'SALESMAN' ? { salesmanId: currentUserId(req) } : {}) };
    if (typeof req.query.customerId === 'string' && req.query.customerId) base.customerId = req.query.customerId;
    const match = await searchService.documentMatch(req.query.search);
    if (match) base.AND = [searchService.orderWhere(match)];
    const where = { ...base };
    if (typeof req.query.status === 'string' && req.query.status) {
      if (!Object.values(require('@prisma/client').OrderStatus).includes(req.query.status)) return res.status(400).json({ error: 'Unknown status' });
      where.status = req.query.status;
    }
    const pagination = getPagination(req.query);
    const [orders, total, counts] = await Promise.all([
      db.prisma.order.findMany({
        where,
        include: { customer: true, salesman: { select: SAFE_USER_SELECT } },
        orderBy: { createdAt: 'desc' },
        skip: pagination.skip,
        take: pagination.take
      }),
      db.prisma.order.count({ where }),
      req.query.counts === '1' ? statusCounts(db.prisma.order, base) : null
    ]);
    setPaginationHeaders(res, { ...pagination, total });
    if (counts) res.setHeader('X-Status-Counts', JSON.stringify(counts));
    res.json(orders);
  }
  catch (error) { console.error('Get orders error:', error); res.status(500).json({ error: 'Internal server error' }); }
});

app.get('/api/orders/:id', authenticateToken, requireRole(ROLE.SALES_READERS), async (req, res) => {
  try {
    const order = await db.prisma.order.findFirst({
      where: {
        id: req.params.id,
        deletedAt: null,
        ...(req.user.role === 'SALESMAN' ? { salesmanId: currentUserId(req) } : {})
      },
      include: {
        customer: true,
        salesman: { select: SAFE_USER_SELECT },
        orderItems: { include: { product: true } },
        invoices: true
      }
    });

    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json({ ...order, items: order.orderItems });
  } catch (error) {
    console.error('Get order detail error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/orders', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT', 'SALESMAN']), validate(createOrderSchema), async (req, res, next) => {
  try {
    const result = await executeIdempotent({
      req,
      entityType: 'orders',
      action: 'create',
      handler: ({ clientRequestId }) => orderService.createOrder({
        ...req.body,
        clientRequestId
      }, req.user)
    });

    console.log(`Order created: ${result.body.orderNumber}`);
    return res.status(result.statusCode).json(result.body);
  } catch (error) {
    console.error('Create order error:', error);
    if (dbErrors(res, error)) return;
    return res.status(error.statusCode || 500).json({
      error: error.statusCode ? error.message : 'Internal server error',
      code: error.code,
      details: error.details
    });
  }
});
app.put('/api/orders/:id', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT', 'SALESMAN']), async (req, res) => {
  try {
    if (req.body.status === 'CONFIRMED') {
      const order = await orderService.confirmOrder(req.params.id, req.user, { warehouseId: req.body.warehouse_id, reason: req.body.override_reason, allowSplit: req.body.allow_split, allowPartial: req.body.allow_partial, allocateLater: req.body.allocate_later });
      console.log(`âœ… Order confirmed and van stock decremented: ${req.params.id}`);
      return res.json(order);
    }

    if (req.body.status === 'CANCELLED') {
      const order = await orderService.cancelOrder(req.params.id, req.user, req.body.reason);
      return res.json(order);
    }
    // Whitelist: totals, customer, salesman and stock-relevant fields are not editable here.
    const updateData = {};
    if (req.body.status) {
      const allowedNext = { CONFIRMED: ['DISPATCHED', 'DELIVERED'], DISPATCHED: ['DELIVERED'] };
      const current = await db.prisma.order.findFirst({
        where: { id: req.params.id, deletedAt: null, ...(req.user.role === 'SALESMAN' ? { salesmanId: currentUserId(req) } : {}) },
        select: { status: true }
      });
      if (!current) return res.status(404).json({ error: 'Order not found' });
      if (!(allowedNext[current.status] || []).includes(req.body.status)) {
        return res.status(409).json({ error: `Order cannot move from ${current.status} to ${req.body.status}`, code: 'STATUS_CONTROLLED' });
      }
      updateData.status = req.body.status;
    }
    if (req.body.notes !== undefined) updateData.notes = req.body.notes;
    const planned = req.body.delivery_date_planned || req.body.deliveryDatePlanned;
    if (planned) updateData.deliveryDatePlanned = new Date(planned);
    const result = await db.prisma.order.updateMany({
      where: { id: req.params.id, deletedAt: null, ...(req.user.role === 'SALESMAN' ? { salesmanId: currentUserId(req) } : {}) },
      data: updateData
    });
    if (result.count === 0) return res.status(404).json({ error: 'Order not found' });
    console.log(`Order updated: ${req.params.id}`);
    return res.json(await db.prisma.order.findUnique({ where: { id: req.params.id } }));
  } catch (error) {
    console.error('Update order error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({
      error: error.statusCode ? error.message : 'Internal server error',
      code: error.code,
      details: undefined
    });
  }
});
app.delete('/api/orders/:id', authenticateToken, requireRole(['ADMIN']), async (req, res) => {
  try { await db.deleteOrder(req.params.id); console.log(`âœ… Order deleted: ${req.params.id}`); res.json({ message: 'Order deleted successfully' }); }
  catch (error) { console.error('Delete order error:', error); if (dbErrors(res, error)) return; res.status(500).json({ error: 'Internal server error' }); }
});

// ---------- Invoices ----------
app.post('/api/invoices/from-order', authenticateToken, requirePermission(PERMISSIONS.INVOICE_MANAGE), async (req, res) => {
  try {
    const { order_id } = req.body;
    if (!order_id) return res.status(400).json({ error: 'order_id is required' });
    const existing = await db.getInvoiceByOrder?.(order_id);
    if (existing) return res.json(existing);
    const invoice = await db.createInvoiceFromOrder(order_id);
    res.json(invoice);
  } catch (e) {
    console.error('Create invoice error:', e.message);
    if (dbErrors(res, e)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/invoices', authenticateToken, requirePermission(PERMISSIONS.INVOICE_VIEW), async (req, res) => {
  try {
    const pagination = getPagination(req.query);
    // M4.4.3 (S3): `customerId` is honoured (it used to be ignored, so a customer's screen could list other customers' invoices).
    // When it is given, the response also carries the invoice lines (what the Create Return screen needs); without it the payload is unchanged.
    const customerId = typeof req.query.customerId === 'string' && req.query.customerId.trim() ? req.query.customerId.trim() : null;
    const include = {
      order: { include: { customer: true } },
      ...(customerId ? { invoiceItems: { select: { id: true, productId: true, qty: true, price: true, product: { select: { id: true, name: true, itemCode: true } } } } } : {})
    };
    const base = {
      deletedAt: null,
      ...(req.user.role === 'SALESMAN' || customerId ? { order: { ...(req.user.role === 'SALESMAN' ? { salesmanId: currentUserId(req) } : {}), ...(customerId ? { customerId } : {}) } } : {})
    };
    const match = await searchService.documentMatch(req.query.search);
    if (match) base.AND = [await searchService.invoiceWhere(match)];
    const where = { ...base };
    if (typeof req.query.status === 'string' && req.query.status) {
      if (!['OPEN', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'].includes(req.query.status)) return res.status(400).json({ error: 'Unknown status' });
      where.status = req.query.status;
    }
    const [invoices, total, counts] = await Promise.all([
      db.prisma.invoice.findMany({ where, include, orderBy: { createdAt: 'desc' }, skip: pagination.skip, take: pagination.take }),
      db.prisma.invoice.count({ where }),
      req.query.counts === '1' ? statusCounts(db.prisma.invoice, base) : null
    ]);
    setPaginationHeaders(res, { ...pagination, total });
    if (counts) res.setHeader('X-Status-Counts', JSON.stringify(counts));
    res.json(invoices);
  }
  catch (e) { res.status(500).json({ error: 'Internal server error' }); }
});

app.get('/api/invoices/:id', authenticateToken, requirePermission(PERMISSIONS.INVOICE_VIEW), async (req, res) => {
  try {
    const inv = req.user.role === 'SALESMAN'
      ? await db.prisma.invoice.findFirst({
        where: { id: req.params.id, deletedAt: null, order: { salesmanId: currentUserId(req) } },
        include: { order: { include: { customer: true } } }
      })
      : await db.getInvoiceById(req.params.id);
    if (!inv || inv.deletedAt) return res.status(404).json({ error: 'Invoice not found' });
    const [items, eInvoiceLog] = await Promise.all([db.getInvoiceItems(inv.id), db.prisma.eInvoiceLog.findFirst({ where: { invoiceId: inv.id }, orderBy: { createdAt: 'desc' }, select: { uuid: true, status: true, createdAt: true } })]);
    res.json({ ...inv, items, eInvoiceLog });
  } catch (e) { res.status(500).json({ error: 'Internal server error' }); }
});

// Paid / partly paid follow the receipts and credit notes (receivables service); nobody sets them by hand. The office may cancel an
// invoice only while nothing has been paid or credited against it; afterwards the correction is a credit note.
app.put('/api/invoices/:id/status', authenticateToken, requirePermission(PERMISSIONS.INVOICE_MANAGE), async (req, res) => {
  try {
    const status = String(req.body?.status || '').toUpperCase();
    if (!['OPEN', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
    const result = await db.prisma.$transaction(async (tx) => {
      const invoice = await tx.invoice.findFirst({ where: { id: req.params.id, deletedAt: null }, include: receivablesService.PAID_INCLUDE });
      if (!invoice) return { code: 404, body: { error: 'Invoice not found' } };
      if (invoice.status === status) return { code: 200, body: { ok: true } };
      if (status !== 'CANCELLED') return { code: 409, body: { error: 'The payment status follows the receipts. Record a payment under Collections.', code: 'STATUS_CONTROLLED' } };
      if (receivablesService.invoicePaidFils(invoice) > 0) return { code: 409, body: { error: 'Something is already paid or credited on this invoice. Issue a credit note instead.', code: 'INVOICE_HAS_PAYMENTS' } };
      await tx.invoice.update({ where: { id: invoice.id }, data: { status } });
      await auditService.record({ prisma: tx, actor: req, entity: 'Invoice', entityId: invoice.id, action: 'INVOICE_CANCELLED', details: { invoiceNo: invoice.invoiceNo, before: invoice.status, reason: String(req.body?.reason || '').slice(0, 500) || null } });
      return { code: 200, body: { ok: true } };
    });
    res.status(result.code).json(result.body);
  } catch (e) { console.error('Invoice status error:', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ADDED: FTA-style HTML print using server/prints/templates/taxInvoice.html
app.get('/api/invoices/:id/print', authenticateToken, requirePermission(PERMISSIONS.INVOICE_VIEW), async (req, res) => {
  try {
    const { id } = req.params;
    const invoice = await db.prisma.invoice.findUnique({
      where: { id },
      include: {
        order: { include: { customer: true } },
        invoiceItems: { include: { product: true } }
      }
    });
    if (!invoice || invoice.deletedAt || (req.user.role === 'SALESMAN' && invoice.order?.salesmanId !== req.user.userId)) return res.status(404).json({ error: 'Invoice not found' });
    const items = invoice.invoiceItems || [];

    const company = typeof db.getCompanySettings === 'function'
      ? await db.getCompanySettings().catch(() => ({}))
      : {};
    const html = compliancePrintService.renderInvoiceHtml({ invoice, items, company });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  } catch (error) {
    console.error('Get invoice print data error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Competitor coverage (2026-12-24): invoice PDF download and email, notification log and readiness, customer opt-in.
const notifications = require('./services/notificationService');
const sendNotificationError = (res, error) => {
  if (error instanceof notifications.NotificationError) return res.status(error.statusCode).json({ error: error.message, code: error.code });
  console.error('Notification error:', error);
  return res.status(500).json({ error: 'Internal server error' });
};
app.get('/api/invoices/:id/pdf', authenticateToken, requirePermission(PERMISSIONS.INVOICE_VIEW), async (req, res) => {
  try {
    const invoice = await db.prisma.invoice.findFirst({ where: { id: req.params.id, deletedAt: null }, include: { order: { include: { customer: true } }, invoiceItems: { include: { product: true } } } });
    if (!invoice || (req.user.role === 'SALESMAN' && invoice.order?.salesmanId !== req.user.userId)) return res.status(404).json({ error: 'Invoice not found' });
    const company = typeof db.getCompanySettings === 'function' ? await db.getCompanySettings().catch(() => ({})) : {};
    const pdf = await require('./services/invoicePdfService').renderInvoicePdf({ invoice, items: invoice.invoiceItems, company });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${String(invoice.invoiceNo).replace(/[^A-Za-z0-9._-]/g, '_')}.pdf"`);
    return res.send(pdf);
  } catch (error) {
    console.error('Invoice PDF error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});
app.post('/api/invoices/:id/email', authenticateToken, requireRole(ROLE.FIELD), (req, res) => notifications.emailInvoice(req.params.id, { to: req.body?.to }, req.user)
  .then((r) => res.status(r.status === 'SENT' ? 200 : r.status === 'SKIPPED' ? 202 : 502).json(r)).catch((e) => sendNotificationError(res, e)));
app.get('/api/notification-log', authenticateToken, requireRole(ROLE.OVERSIGHT), async (req, res) => {
  try {
    const where = {};
    if (req.query.status) where.status = String(req.query.status).toUpperCase();
    if (req.query.relatedId) where.relatedId = String(req.query.relatedId);
    res.json({ readiness: notifications.readiness(), logs: await db.prisma.notificationLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 }) });
  } catch (e) { sendNotificationError(res, e); }
});
app.put('/api/customers/:id/notify-opt-in', authenticateToken, requireRole(ROLE.MANAGERS), async (req, res) => {
  try {
    const optIn = req.body?.optIn === true;
    const exists = await db.prisma.customer.findFirst({ where: { id: req.params.id, deletedAt: null }, select: { id: true } });
    if (!exists) return res.status(404).json({ error: 'Customer not found' });
    const row = await db.prisma.customer.update({ where: { id: req.params.id }, data: { notifyOptIn: optIn }, select: { id: true, notifyOptIn: true } });
    await require('./services/auditService').record({ actor: req.user, entity: 'Customer', entityId: row.id, action: optIn ? 'NOTIFY_OPT_IN' : 'NOTIFY_OPT_OUT', details: { source: req.body?.source || 'office' } });
    // UAE PDPL: consent history (who agreed, to what, when and how)
    const method = ['WEB_FORM', 'PHONE', 'IN_PERSON', 'WRITTEN', 'PORTAL'].includes(req.body?.method) ? req.body.method : 'WEB_FORM';
    await require('./services/privacyService').recordConsent({ subjectType: 'CUSTOMER', subjectId: row.id, purpose: 'DELIVERY_NOTICES', granted: optIn, method, note: req.body?.note }, req.user);
    res.json(row);
  } catch (e) { sendNotificationError(res, e); }
});

// ---------- Returns ----------
app.post('/api/returns', authenticateToken, requirePermission(PERMISSIONS.RETURN_CREATE), async (req, res) => {
  try {
    const { customer_id, invoice_id, order_id, items, reason } = req.body;
    const customerScope = await getSalesmanCustomerScope(req);
    const customer = await db.prisma.customer.findFirst({
      where: { id: customer_id || req.body.customerId, deletedAt: null, ...customerScope },
      select: { id: true }
    });
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    const salesReturn = await returnService.createSalesReturn(req.body, req.user);

    console.log(`✅ Return created with exact VAT reversal: ${salesReturn.returnNumber}`);
    const totalAmount = salesReturn.totalAmount;
    const approvalThreshold = Number(process.env.RETURN_APPROVAL_THRESHOLD_AED || 500);
    if (totalAmount >= approvalThreshold) {
      await backofficeApprovalService.createApprovalRequest({
        type: 'RETURN_APPROVAL',
        targetType: 'SalesReturn',
        targetId: salesReturn.id,
        reason: `Return value AED ${toMoney(totalAmount)} requires approval`,
        payload: { totalAmount, approvalThreshold }
      }, req.user).catch((approvalError) => {
        console.error('Create return approval request error:', approvalError);
      });
    }

    res.status(201).json(salesReturn);
  } catch (error) {
    console.error('Create return error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.message || 'Internal server error' });
  }
});

// M4.4.3 (S1): the credit note generated by return approval (relation salesReturnId); null until the return is approved
const RETURN_CREDIT_NOTE_SELECT = { id: true, number: true, status: true, totalIncVat: true };

app.get('/api/returns', authenticateToken, requirePermission(PERMISSIONS.RETURN_VIEW), async (req, res) => {
  try {
    const where = {};
    if (req.query.status) where.status = req.query.status;
    if (req.query.customerId) where.customerId = req.query.customerId;
    if (req.user.role === 'SALESMAN') where.salesmanId = currentUserId(req);
    const pagination = getPagination(req.query);

    const [returns, total] = await Promise.all([
      db.prisma.salesReturn.findMany({
        where,
        include: {
          customer: true,
          invoice: true,
          creditNote: { select: RETURN_CREDIT_NOTE_SELECT }
        },
        orderBy: { createdAt: 'desc' },
        skip: pagination.skip,
        take: pagination.take
      }),
      db.prisma.salesReturn.count({ where })
    ]);
    setPaginationHeaders(res, { ...pagination, total });
    res.json(returns);
  } catch (error) {
    console.error('Get returns error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/returns/:id', authenticateToken, requirePermission(PERMISSIONS.RETURN_VIEW), async (req, res) => {
  try {
    const salesReturn = await db.prisma.salesReturn.findUnique({
      where: { id: req.params.id },
      include: {
        customer: true,
        invoice: true,
        items: {
          include: {
            product: true
          }
        },
        salesman: { select: SAFE_USER_SELECT },
        creditNote: { select: RETURN_CREDIT_NOTE_SELECT }
      }
    });

    if (!salesReturn) return res.status(404).json({ error: 'Return not found' });
    if (req.user.role === 'SALESMAN' && salesReturn.salesmanId !== currentUserId(req)) {
      return res.status(404).json({ error: 'Return not found' });
    }
    res.json(salesReturn);
  } catch (error) {
    console.error('Get return error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.patch('/api/returns/:id/status', authenticateToken, requirePermission(PERMISSIONS.RETURN_APPROVE), async (req, res) => {
  try {
    // Approval is financial only (creates a pending credit note). Stock is restored later by
    // POST /api/inventory/returns/:id/inspect, after physical inspection and disposition.
    const result = await inventoryService.approveSalesReturn(req.params.id, String(req.body.status || '').toUpperCase(), req.user);
    res.json(result);
  } catch (error) {
    console.error('Update return status error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Internal server error', code: error.code });
  }
});

app.put('/api/returns/:id', authenticateToken, requirePermission(PERMISSIONS.RETURN_APPROVE), async (req, res) => {
  try {
    const status = String(req.body.status || '').toUpperCase();
    if (['APPROVED', 'REJECTED'].includes(status)) {
      return res.json(await inventoryService.approveSalesReturn(req.params.id, status, req.user));
    }
    if (status && status !== 'PENDING') {
      return res.status(409).json({ error: 'Return status is controlled by approval and inspection', code: 'STATUS_CONTROLLED' });
    }
    const salesReturn = await db.prisma.salesReturn.update({
      where: { id: req.params.id },
      data: { notes: req.body.notes },
      include: { customer: true, invoice: true, items: { include: { product: true } } }
    });
    res.json(salesReturn);
  } catch (error) {
    console.error('Update return error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Internal server error', code: error.code });
  }
});

// ---------- Collections ----------
app.post('/api/collections', authenticateToken, requirePermission(PERMISSIONS.COLLECTION_CREATE), async (req, res) => {
  try {
    const result = await executeIdempotent({
      req,
      entityType: 'collections',
      action: 'create',
      handler: ({ clientRequestId }) => collectionService.createCollection(req.body, req.user, { clientRequestId })
    });

    console.log(`Collection recorded: ${result.body.receiptNo}`);
    res.status(result.statusCode).json(result.body);
  } catch (error) {
    console.error('Create collection error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({
      error: error.statusCode ? error.message : 'Internal server error',
      code: error.code,
      details: error.details || error.message
    });
  }
});
app.get('/api/collections', authenticateToken, requirePermission(PERMISSIONS.COLLECTION_VIEW), async (req, res) => {
  try {
    const where = { deletedAt: null };
    if (req.query.customer_id) where.customerId = req.query.customer_id;
    if (req.query.method) where.method = req.query.method;
    if (req.user.role === 'SALESMAN') where.invoice = { order: { salesmanId: currentUserId(req) } };
    const pagination = getPagination(req.query);

    const [collections, total] = await Promise.all([
      db.prisma.collection.findMany({
        where,
        include: {
          customer: true,
          invoice: true
        },
        orderBy: { createdAt: 'desc' },
        skip: pagination.skip,
        take: pagination.take
      }),
      db.prisma.collection.count({ where })
    ]);
    setPaginationHeaders(res, { ...pagination, total });
    res.json(collections);
  } catch (error) {
    console.error('Get collections error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/collections/pdc', authenticateToken, requirePermission(PERMISSIONS.COLLECTION_VIEW), async (req, res) => {
  try {
    const today = new Date();
    const pdcs = await db.prisma.collection.findMany({
      where: {
        method: 'CHEQUE',
        collectedAt: { gt: today },
        deletedAt: null,
        ...(req.user.role === 'SALESMAN' ? { invoice: { order: { salesmanId: currentUserId(req) } } } : {})
      },
      include: {
        customer: true,
        invoice: true
      },
      orderBy: { collectedAt: 'asc' }
    });
    res.json(pdcs);
  } catch (error) {
    console.error('Get PDCs error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/collections/:id', authenticateToken, requirePermission(PERMISSIONS.COLLECTION_VIEW), async (req, res) => {
  try {
    const collection = await db.prisma.collection.findFirst({
      where: {
        id: req.params.id,
        deletedAt: null,
        ...(req.user.role === 'SALESMAN' ? { invoice: { order: { salesmanId: currentUserId(req) } } } : {})
      },
      include: { customer: true, invoice: { include: { order: true } } }
    });

    if (!collection) return res.status(404).json({ error: 'Collection not found' });
    res.json(collection);
  } catch (error) {
    console.error('Get collection detail error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/collections/:id', authenticateToken, requirePermission(PERMISSIONS.COLLECTION_UPDATE), async (req, res) => {
  try {
    // Amount / method / customer / invoice are financial facts: change them by reversing the
    // receipt (POST /api/receivables/collections/:id/reverse) and re-issuing, never by editing in place.
    if (req.body.amount !== undefined || req.body.method !== undefined) {
      return res.status(409).json({
        error: 'Amount and method cannot be edited. Reverse the receipt and record a new one.',
        code: 'COLLECTION_IMMUTABLE'
      });
    }
    // M4.4.1: a collection has no verify / deposit lifecycle. Before, `status` was silently ignored (HTTP 200) and `depositReference`
    // was copied into refNo, overwriting the cheque / transfer reference (the old mobile Verify and Deposit buttons did exactly that).
    if (req.body.status !== undefined || req.body.depositReference !== undefined) {
      return res.status(409).json({
        error: 'Collections have no verify or deposit state. Only refNo and collectedAt can be edited; use the PDC lifecycle for cheques.',
        code: 'COLLECTION_STATE_NOT_SUPPORTED'
      });
    }
    const updateData = {};
    if (req.body.refNo || req.body.ref_no) {
      updateData.refNo = req.body.refNo || req.body.ref_no;
    }
    if (req.body.collectedAt || req.body.collected_at) {
      const collectedAt = new Date(req.body.collectedAt || req.body.collected_at);
      if (Number.isNaN(collectedAt.getTime())) return res.status(400).json({ error: 'collectedAt is not a valid date', code: 'INVALID_DATE' });
      updateData.collectedAt = collectedAt;
    }
    const existing = await db.prisma.collection.findFirst({ where: { id: req.params.id, deletedAt: null } });
    if (!existing) return res.status(404).json({ error: 'Collection not found' });

    const collection = await db.prisma.$transaction(async (tx) => {
      const updated = await tx.collection.update({ where: { id: req.params.id }, data: updateData, include: { customer: true, invoice: true } });
      await auditService.record({ prisma: tx, actor: req, entity: 'Collection', entityId: req.params.id, action: 'COLLECTION_UPDATED',
        details: { before: { refNo: existing.refNo, collectedAt: existing.collectedAt }, after: updateData } });
      return updated;
    });
    res.json(collection);
  } catch (error) {
    console.error('Update collection error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Legacy stub replaced by the PDC lifecycle: POST /api/pdcs/:id/{deposit,realize,bounce,cancel}
app.patch('/api/collections/pdc/:id/clear', authenticateToken, requirePermission(PERMISSIONS.COLLECTION_UPDATE), (req, res) => {
  res.status(410).json({
    error: 'Replaced by the PDC lifecycle. Use POST /api/pdcs/:id/deposit then /realize.',
    code: 'ENDPOINT_REPLACED'
  });
});

// ---------- Routes / Journey ----------
app.post('/api/routes', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const { name, description } = req.body;
    if (!name) return res.status(400).json({ error: 'Route name is required' });
    const route = await db.createRoute({ name, description });
    console.log(`âœ… Route created: ${name}`);
    res.status(201).json(route);
  } catch (error) { console.error('Create route error:', error); res.status(500).json({ error: 'Internal server error' }); }
});
app.get('/api/routes', authenticateToken, requireRole(ROLE.SALES_READERS), async (req, res) => {
  try {
    if (req.user.role === 'SALESMAN') {
      const user = await db.prisma.user.findUnique({
        where: { id: currentUserId(req) },
        select: { territoryId: true }
      });
      if (!user?.territoryId) return res.json([]);
      return res.json(await db.prisma.route.findMany({
        where: { territoryId: user.territoryId },
        include: { _count: { select: { routeCustomers: true } } },
        orderBy: { name: 'asc' }
      }));
    }
    res.json(await db.getRoutes());
  }
  catch (error) { console.error('Get routes error:', error); res.status(500).json({ error: 'Internal server error' }); }
});
app.get('/api/routes/:id/plan', authenticateToken, requireRole(ROLE.SALES_READERS), async (req, res) => {
  try {
    if (req.user.role === 'SALESMAN') {
      const user = await db.prisma.user.findUnique({
        where: { id: currentUserId(req) },
        select: { territoryId: true }
      });
      const route = await db.prisma.route.findFirst({
        where: { id: req.params.id, territoryId: user?.territoryId || '__no_access__' },
        select: { id: true }
      });
      if (!route) return res.status(404).json({ error: 'Route not found' });
    }
    res.json(await db.getRoutePlan(req.params.id));
  }
  catch (error) { console.error('Get route plan error:', error); res.status(500).json({ error: 'Internal server error' }); }
});
app.post('/api/routes/:id/customers', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const { id } = req.params;
    const { customer_id, sequence, visit_days } = req.body;
    if (!customer_id || !sequence) return res.status(400).json({ error: 'Customer ID and sequence are required' });
    await db.assignCustomerToRoute(id, customer_id, sequence, visit_days);
    console.log(`âœ… Customer assigned to route: ${customer_id} -> ${id}`);
    res.json({ message: 'Customer assigned successfully' });
  } catch (error) { console.error('Assign customer to route error:', error); res.status(500).json({ error: 'Internal server error' }); }
});
app.delete('/api/routes/:id/customers/:stopId', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const gone = await db.prisma.routeCustomer.deleteMany({ where: { id: req.params.stopId, routeId: req.params.id } });
    if (!gone.count) return res.status(404).json({ error: 'This customer is not on the route' });
    res.json({ success: true });
  } catch (error) { console.error('Remove route customer error:', error); if (dbErrors(res, error)) return; res.status(500).json({ error: 'Internal server error' }); }
});
app.get('/api/routes/today', authenticateToken, requireRole(ROLE.SALES_READERS), async (req, res) => {
  try {
    const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const weekday = DAYS.includes(req.query.weekday) ? req.query.weekday : new Date().toLocaleDateString('en-US', { weekday: 'short', timeZone: 'Asia/Dubai' });
    const where = { visitDays: { contains: weekday }, customer: { deletedAt: null } };
    if (req.user.role === 'SALESMAN') {
      const user = await db.prisma.user.findUnique({ where: { id: currentUserId(req) }, select: { territoryId: true } });
      if (!user?.territoryId) return res.json([]);
      where.route = { territoryId: user.territoryId };
    }
    const stops = await db.prisma.routeCustomer.findMany({ where, include: { customer: true, route: true }, orderBy: [{ routeId: 'asc' }, { sequence: 'asc' }] });
    // "Completed" is a visit recorded today (UAE day), not a fixed zero.
    const start = new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' })}T00:00:00+04:00`);
    const visits = stops.length ? await db.prisma.customerVisit.findMany({ where: { customerId: { in: [...new Set(stops.map((x) => x.customerId))] }, createdAt: { gte: start }, ...(req.user.role === 'SALESMAN' ? { userId: currentUserId(req) } : {}) }, select: { customerId: true } }) : [];
    const visited = new Set(visits.map((v) => v.customerId));
    res.json(stops.map((x) => ({ ...x, route_id: x.routeId, route_name: x.route?.name, customer_id: x.customerId, customer_name: x.customer?.name, address: x.customer?.address || x.customer?.officeAddress || null, phone: x.customer?.phone || null, visit_days: x.visitDays || '', visited_today: visited.has(x.customerId) })));
  } catch (error) { console.error('Get todays route error:', error); res.status(500).json({ error: 'Internal server error' }); }
});

// ---------- Van Stock ----------
app.get('/api/van-stock', authenticateToken, requireRole(ROLE.STAFF), async (req, res) => {
  try {
    const where = {};
    if (req.user.role === 'SALESMAN') where.salesmanId = currentUserId(req);
    else if (req.query.salesman_id) where.salesmanId = req.query.salesman_id;
    if (req.query.product_id) where.productId = req.query.product_id;
    const pagination = getPagination(req.query);

    const [stocks, total] = await Promise.all([
      db.prisma.vanStock.findMany({
        where,
        include: {
          product: true,
          salesman: { select: SAFE_USER_SELECT }
        },
        orderBy: { updatedAt: 'desc' },
        skip: pagination.skip,
        take: pagination.take
      }),
      db.prisma.vanStock.count({ where })
    ]);
    setPaginationHeaders(res, { ...pagination, total });
    res.json(stocks);
  } catch (error) {
    console.error('Get van stock error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/van-stock', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const { salesman_id, product_id, quantity, batch_number, batch_key, expiry_date, reason } = req.body;
    if (!salesman_id || !product_id || quantity === undefined) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    const targetQuantity = parseInt(quantity, 10);
    if (!Number.isInteger(targetQuantity) || targetQuantity < 0) {
      return res.status(400).json({ error: 'Quantity must be a non-negative integer' });
    }
    const batch = stockLedgerService.normalizeBatch({ batchNumber: batch_number, batchKey: batch_key, expiryDate: expiry_date });

    const stock = await db.prisma.$transaction(async (prisma) => {
      await prisma.$queryRaw`SELECT id FROM users WHERE id = ${salesman_id} FOR UPDATE`;
      const existing = await prisma.vanStock.findUnique({
        where: { salesmanId_productId_batchKey: { salesmanId: salesman_id, productId: product_id, batchKey: batch.batchKey } }
      });
      const delta = targetQuantity - (existing?.quantity || 0);
      if (delta !== 0) {
        await inventoryService.adjustVan({
          salesmanId: salesman_id, productId: product_id, delta, reason: reason || `Manual stock count set to ${targetQuantity}`,
          batchNumber: batch.batchNumber, batchKey: batch.batchKey, expiryDate: batch.expiryDate
        }, req.user);
      }
      return prisma.vanStock.findUnique({
        where: { salesmanId_productId_batchKey: { salesmanId: salesman_id, productId: product_id, batchKey: batch.batchKey } }
      });
    });
    res.json({ message: 'Stock updated successfully', stock });
  } catch (error) {
    console.error('Update van stock error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Internal server error', code: error.code });
  }
});

app.post('/api/van-stock/load-request', authenticateToken, requireRole(ROLE.FIELD_AND_WAREHOUSE), async (req, res) => {
  try {
    const loadRequest = await inventoryService.createLoadRequest(req.body, req.user);
    res.status(201).json(loadRequest);
  } catch (error) {
    console.error('Create load request error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Internal server error', code: error.code });
  }
});

app.get('/api/van-stock/load-requests', authenticateToken, requireRole(ROLE.STAFF), async (req, res) => {
  try {
    const where = {};
    if (req.query.status) where.status = req.query.status;
    if (req.user.role === 'SALESMAN') where.salesmanId = currentUserId(req);

    const requests = await db.prisma.loadRequest.findMany({
      where,
      include: {
        salesman: { select: SAFE_USER_SELECT },
        items: {
          include: { product: true }
        }
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json(requests);
  } catch (error) {
    console.error('Get load requests error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Legacy single-call endpoint. APPROVED approves AND issues (the old behaviour); use /api/inventory/load-requests
// for the separate approve -> issue steps. Re-approving an already processed request now fails with 409.
app.patch('/api/van-stock/load-request/:id/status', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const { status, items, warehouseId } = req.body;
    if (!['APPROVED', 'REJECTED', 'PENDING'].includes(status)) {
      return res.status(400).json({ error: 'Invalid load request status' });
    }
    if (status === 'PENDING') return res.status(409).json({ error: 'A request cannot be moved back to PENDING', code: 'INVALID_STATE' });
    const result = status === 'REJECTED'
      ? await inventoryService.closeLoadRequest(req.params.id, 'REJECTED', req.body.reason || 'Rejected', req.user)
      : await inventoryService.approveLoadRequest(req.params.id, { items, warehouseId, issueNow: true }, req.user);
    res.json(result);
  } catch (error) {
    console.error('Update load request status error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Internal server error', code: error.code });
  }
});

// ---------- E-Invoicing ----------
app.post('/api/invoices/:id/generate-einvoice', authenticateToken, requirePermission(PERMISSIONS.INVOICE_MANAGE), async (req, res) => {
  try {
    const invoice = await db.prisma.invoice.findUnique({
      where: { id: req.params.id },
      include: {
        order: { include: { customer: true } },
        invoiceItems: { include: { product: true } }
      }
    });

    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
    const company = await db.getCompanySettings().catch(() => ({}));
    const artifact = await eInvoicingService.generateReadinessArtifact({
      prisma: db.prisma,
      invoice,
      company
    });

    console.log(`E-invoice readiness artifact generated: ${invoice.invoiceNo}`);
    return res.json({
      ...artifact.log,
      submitted: false,
      submissionStatus: artifact.status,
      message: 'Generated locally for UAE e-invoicing readiness; not submitted to an accredited channel.'
    });

    // 1. Generate UUID
    const uuid = crypto.randomUUID();

    // 2. Calculate Hash (Simplified for demo)
    // In real ZATCA/FTA, this involves canonicalization of XML
    const dataToHash = `${invoice.invoiceNo}${invoice.createdAt.toISOString()}${invoice.grandTotal}`;
    const hash = crypto.createHash('sha256').update(dataToHash).digest('hex');
    const prevHash = "0000000000000000000000000000000000000000000000000000000000000000"; // Should get from previous invoice

    // 3. Generate XML (Simplified)
    const xmlContent = `<Invoice><ID>${invoice.invoiceNo}</ID><UUID>${uuid}</UUID><Hash>${hash}</Hash></Invoice>`;

    // 4. Save Log
    const log = await db.prisma.eInvoiceLog.create({
      data: {
        invoiceId: invoice.id,
        uuid,
        hash,
        prevHash,
        status: 'PENDING',
        xmlContent,
        response: 'GENERATED_NOT_SUBMITTED'
      }
    });

    console.log(`âœ… E-Invoice generated: ${invoice.invoiceNo}`);
    res.json(log);
  } catch (error) {
    console.error('Generate e-invoice error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/invoices/:id/qr-code', authenticateToken, requirePermission(PERMISSIONS.INVOICE_VIEW), async (req, res) => {
  try {
    const log = await db.prisma.eInvoiceLog.findFirst({
      where: { invoiceId: req.params.id },
      orderBy: { createdAt: 'desc' }
    });

    if (!log) return res.status(404).json({ error: 'E-Invoice not generated' });

    // Generate TLV for QR Code (Simplified)
    // Tag 1: Seller Name, Tag 2: VAT No, Tag 3: Time, Tag 4: Total, Tag 5: VAT Total
    // We'll just return the hash/uuid for now as data for QR
    res.json({ qrData: `Seller: VanSales\nUUID: ${log.uuid}\nHash: ${log.hash}` });
  } catch (error) {
    console.error('Get QR code error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ---------- Merchandising ----------
app.post('/api/merchandising/visits', authenticateToken, requireRole(ROLE.FIELD), async (req, res) => {
  try {
    const { customer_id, notes, latitude, longitude } = req.body;
    if (!customer_id) return res.status(400).json({ error: 'Customer ID is required' });

    const visit = await db.prisma.merchandisingVisit.create({
      data: {
        salesmanId: currentUserId(req),
        customerId: customer_id,
        notes,
        // latitude, longitude could be added to schema if needed
      },
      include: { customer: true }
    });

    console.log(`âœ… Merchandising visit started: ${req.user.name} @ ${visit.customer.name}`);
    res.status(201).json(visit);
  } catch (error) {
    console.error('Create visit error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/merchandising/visits', authenticateToken, requireRole(ROLE.STAFF), async (req, res) => {
  try {
    const where = {};
    if (req.user.role === 'SALESMAN') where.salesmanId = currentUserId(req);
    if (req.query.customer_id) where.customerId = req.query.customer_id;

    const visits = await db.prisma.merchandisingVisit.findMany({
      where,
      include: {
        customer: true,
        salesman: { select: SAFE_USER_SELECT },
        shelfProducts: { include: { product: true } },
        planogramChecks: { include: { planogram: true } }
      },
      orderBy: { visitDate: 'desc' }
    });
    res.json(visits);
  } catch (error) {
    console.error('Get visits error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/merchandising/visits/:id/shelf-audit', authenticateToken, requireRole(ROLE.FIELD), async (req, res) => {
  // Competitor coverage (2026-12-24): validated audit with share of shelf (competitor facings) and expiry checks; a salesman
  // can only audit his own visit (this endpoint used to accept any body for any visit).
  try {
    res.json(await fieldEvidence.recordShelfAudit(req.params.id, req.body || {}, req.user));
  } catch (error) {
    if (error instanceof fieldEvidence.FieldEvidenceError) return res.status(error.statusCode).json({ error: error.message, code: error.code });
    console.error('Shelf audit error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/merchandising/share-of-shelf', authenticateToken, requireRole(ROLE.OVERSIGHT), async (req, res) => {
  try { res.json(await fieldEvidence.shareOfShelfReport({ from: req.query.from, to: req.query.to })); }
  catch (error) { console.error('Share of shelf error:', error); res.status(500).json({ error: 'Internal server error' }); }
});

app.get('/api/merchandising/expiry-risk', authenticateToken, requireRole(ROLE.OVERSIGHT), async (req, res) => {
  try { res.json(await fieldEvidence.expiryRiskReport({ days: req.query.days })); }
  catch (error) { console.error('Expiry risk error:', error); res.status(500).json({ error: 'Internal server error' }); }
});

app.post('/api/merchandising/visits/:id/planogram-check', authenticateToken, requireRole(ROLE.FIELD), async (req, res) => {
  try {
    const { planogram_id, is_compliant, photo_url, notes } = req.body;
    if (!planogram_id || typeof is_compliant !== 'boolean') return res.status(400).json({ error: 'planogram_id and is_compliant are required' });
    const visit = await db.prisma.merchandisingVisit.findFirst({ where: { id: req.params.id, ...(req.user.role === 'SALESMAN' ? { salesmanId: req.user.userId } : {}) }, select: { id: true } });
    if (!visit) return res.status(404).json({ error: 'Visit not found' });
    if (!await db.prisma.planogram.findUnique({ where: { id: planogram_id }, select: { id: true } })) return res.status(404).json({ error: 'Planogram not found' });

    const check = await db.prisma.planogramCheck.create({
      data: {
        visitId: req.params.id,
        planogramId: planogram_id,
        isCompliant: is_compliant,
        photoUrl: photo_url,
        notes
      }
    });

    res.json(check);
  } catch (error) {
    console.error('Planogram check error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Shelf pictures the merchandisers compare against. The page had a form but there was nothing behind it.
app.post('/api/merchandising/planograms', authenticateToken, requireRole(ROLE.MANAGERS), async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const imageUrl = req.body?.imageUrl || null;
    if (!name || name.length > 200) return res.status(400).json({ error: 'Enter a title' });
    if (imageUrl && !/^\/api\/files\/[A-Za-z0-9._-]+$/.test(String(imageUrl))) return res.status(400).json({ error: 'Upload the picture first' });
    res.status(201).json(await db.prisma.planogram.create({ data: { name, description: String(req.body?.description || '').trim().slice(0, 2000) || null, imageUrl } }));
  } catch (error) {
    console.error('Create planogram error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});
app.get('/api/merchandising/planograms', authenticateToken, requireRole(ROLE.STAFF), async (req, res) => {
  try {
    const planograms = await db.prisma.planogram.findMany({
      include: { customer: true }
    });
    res.json(planograms);
  } catch (error) {
    console.error('Get planograms error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ---------- Brand Master ----------
app.get('/api/brands', authenticateToken, requireRole(ROLE.STAFF), async (req, res) => {
  try {
    const brands = await db.prisma.brand.findMany({
      orderBy: { name: 'asc' }
    });
    res.json(brands);
  } catch (error) {
    console.error('Get brands error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/brands', authenticateToken, requireRole(ROLE.OFFICE), async (req, res) => {
  try {
    const { name, description } = req.body;
    if (!name) return res.status(400).json({ error: 'Name is required' });

    const brand = await db.prisma.brand.create({
      data: { name, description }
    });
    res.status(201).json(brand);
  } catch (error) {
    console.error('Create brand error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/brands/:id', authenticateToken, requireRole(ROLE.OFFICE), async (req, res) => {
  try {
    const { name, description } = req.body;
    const brand = await db.prisma.brand.update({
      where: { id: req.params.id },
      data: { name, description }
    });
    res.json(brand);
  } catch (error) {
    console.error('Update brand error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/brands/:id', authenticateToken, requireRole(['ADMIN']), async (req, res) => {
  try {
    await db.prisma.brand.delete({
      where: { id: req.params.id }
    });
    res.json({ message: 'Brand deleted' });
  } catch (error) {
    console.error('Delete brand error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ---------- Promotional Schemes ----------
app.get('/api/schemes', authenticateToken, requirePermission(PERMISSIONS.SCHEME_VIEW), async (req, res) => {
  try {
    const schemes = await db.prisma.scheme.findMany({
      orderBy: { createdAt: 'desc' }
    });
    res.json(schemes);
  } catch (error) {
    console.error('Get schemes error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/schemes', authenticateToken, requirePermission(PERMISSIONS.SCHEME_MANAGE), async (req, res) => {
  try {
    const { name, description, type, value, startDate, endDate } = req.body;
    if (!name || !value || !startDate || !endDate) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const scheme = await db.prisma.scheme.create({
      data: {
        name,
        description,
        type,
        value,
        startDate: new Date(startDate),
        endDate: new Date(endDate)
      }
    });
    res.status(201).json(scheme);
  } catch (error) {
    console.error('Create scheme error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/schemes/:id', authenticateToken, requirePermission(PERMISSIONS.SCHEME_MANAGE), async (req, res) => {
  try {
    const { name, description, type, value, startDate, endDate, isActive } = req.body;
    const scheme = await db.prisma.scheme.update({
      where: { id: req.params.id },
      data: {
        name,
        description,
        type,
        value,
        startDate: startDate ? new Date(startDate) : undefined,
        endDate: endDate ? new Date(endDate) : undefined,
        isActive
      }
    });
    res.json(scheme);
  } catch (error) {
    console.error('Update scheme error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/schemes/:id', authenticateToken, requirePermission(PERMISSIONS.SCHEME_MANAGE), async (req, res) => {
  try {
    await db.prisma.scheme.delete({
      where: { id: req.params.id }
    });
    res.json({ message: 'Scheme deleted' });
  } catch (error) {
    console.error('Delete scheme error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ---------- Route Optimization ----------
const routeOptimization = require('./services/routeOptimization');

app.post('/api/routes/optimize', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT', 'SALESMAN']), async (req, res) => {
  try {
    const { salesman_id, start_location } = req.body;
    const salesmanId = salesman_id || req.user.userId;

    const startLoc = start_location || { lat: 25.2048, lng: 55.2708 }; // Default: Dubai

    const optimizedRoute = await routeOptimization.optimizeRoute(salesmanId, startLoc);
    console.log(`âœ… Route optimized for salesman: ${salesmanId}`);
    res.json(optimizedRoute);
  } catch (error) { console.error('Route optimization error:', error); res.status(500).json({ error: 'Internal server error' }); }
});

app.get('/api/routes/stats', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT', 'SALESMAN']), async (req, res) => {
  try {
    const salesmanId = req.query.salesman_id || req.user.userId;
    const date = req.query.date ? new Date(req.query.date) : new Date();

    const stats = await routeOptimization.getRouteStats(salesmanId, date);
    res.json(stats);
  } catch (error) { console.error('Route stats error:', error); res.status(500).json({ error: 'Internal server error' }); }
});

// ---------- Global error & 404 ----------
app.use((err, req, res, _next) => {
  console.error(JSON.stringify({ level: 'error', rid: req.requestId || 'unknown', message: err.message, stack: err.stack }));
  res.status(500).json({ error: 'Internal server error', requestId: req.requestId, message: process.env.NODE_ENV === 'development' ? err.message : undefined });
});

// ---------- Tracking & Attendance Routes ----------

// Clock In
app.post('/api/attendance/check-in', authenticateToken, requireRole(ROLE.STAFF), async (req, res) => {
  try {
    const { latitude, longitude, notes } = req.body;
    const userId = req.user.userId;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Check if already checked in
    const existing = await db.prisma.attendance.findFirst({
      where: {
        userId,
        date: today
      }
    });

    if (existing) {
      return res.status(400).json({ error: 'Already checked in for today' });
    }

    const attendance = await db.prisma.attendance.create({
      data: {
        userId,
        date: today,
        checkInTime: new Date(),
        checkInLat: latitude,
        checkInLng: longitude,
        notes,
        status: 'PRESENT'
      }
    });

    res.json(attendance);
  } catch (error) {
    console.error('Check-in error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to check in' });
  }
});

// Clock Out
app.post('/api/attendance/check-out', authenticateToken, requireRole(ROLE.STAFF), async (req, res) => {
  try {
    const { latitude, longitude, notes } = req.body;
    const userId = req.user.userId;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const attendance = await db.prisma.attendance.findFirst({
      where: {
        userId,
        date: today
      }
    });

    if (!attendance) {
      return res.status(400).json({ error: 'No check-in record found for today' });
    }

    const checkOutTime = new Date();
    const totalHours = (checkOutTime - new Date(attendance.checkInTime)) / (1000 * 60 * 60);

    const updated = await db.prisma.attendance.update({
      where: { id: attendance.id },
      data: {
        checkOutTime,
        checkOutLat: latitude,
        checkOutLng: longitude,
        totalHours,
        notes: notes ? `${attendance.notes || ''}\n${notes}` : attendance.notes
      }
    });

    res.json(updated);
  } catch (error) {
    console.error('Check-out error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to check out' });
  }
});

// Location Update
app.post('/api/tracking/location', authenticateToken, requireRole(ROLE.FIELD_AND_WAREHOUSE), async (req, res) => {
  try {
    const { latitude, longitude, speed, heading, accuracy, batteryLevel, activityType, isOffline, timestamp } = req.body;
    const userId = req.user.userId;
    const inRange = (v, max) => v !== null && v !== '' && Number.isFinite(Number(v)) && Math.abs(Number(v)) <= max;
    if (!inRange(latitude, 90) || !inRange(longitude, 180)) return res.status(400).json({ error: 'A valid latitude and longitude are required' });
    // UAE PDPL (2026-12-24): a salesman's location is stored only during his working day (an open shift)
    if (req.user.role === 'SALESMAN') {
      const at = timestamp ? new Date(timestamp) : new Date();
      const open = await db.prisma.shift.findFirst({ where: { salesmanId: userId, startTime: { lte: at }, OR: [{ endTime: null }, { endTime: { gte: at } }] }, select: { id: true } });
      if (!open) return res.json({ success: true, stored: false, reason: 'OUTSIDE_WORKING_DAY' });
    }

    const log = await db.prisma.locationLog.create({
      data: {
        userId,
        latitude,
        longitude,
        speed,
        heading,
        accuracy,
        batteryLevel,
        activityType,
        isOffline: isOffline || false,
        timestamp: timestamp ? new Date(timestamp) : new Date()
      }
    });

    res.json({ success: true, id: log.id });
  } catch (error) {
    console.error('Location update error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to update location' });
  }
});

// Get Live Locations (for Dashboard)
app.get('/api/tracking/live', authenticateToken, requireRole(ROLE.MANAGERS), async (req, res) => {
  try {
    // Get latest location for each salesman
    const users = await db.prisma.user.findMany({
      where: { role: 'SALESMAN' },
      select: {
        id: true,
        name: true,
        email: true,
        locationLogs: {
          orderBy: { timestamp: 'desc' },
          take: 1
        },
        attendance: {
          where: { date: new Date(new Date().setHours(0, 0, 0, 0)) },
          take: 1
        }
      }
    });

    const liveData = users.map(user => ({
      id: user.id,
      name: user.name,
      lastLocation: user.locationLogs[0] || null,
      status: user.attendance[0] ? (user.attendance[0].checkOutTime ? 'OFF_DUTY' : 'ON_DUTY') : 'OFFLINE',
      checkInTime: user.attendance[0]?.checkInTime
    }));

    res.json(liveData);
  } catch (error) {
    console.error('Live tracking error:', error);
    res.status(500).json({ error: 'Failed to fetch live tracking data' });
  }
});

function calculateDistanceMeters(lat1, lon1, lat2, lon2) {
  const toRadians = (deg) => (deg * Math.PI) / 180;
  const earthRadiusMeters = 6371000;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusMeters * c;
}

// Customer Visit Check-in
app.post('/api/visits/check-in', authenticateToken, requireRole(ROLE.FIELD), async (req, res) => {
  try {
    const { customerId, latitude, longitude } = req.body;
    const userId = req.user.userId;

    if (!customerId || typeof latitude !== 'number' || typeof longitude !== 'number') {
      return res.status(400).json({ error: 'customerId, latitude, and longitude are required' });
    }

    // Competitor coverage (2026-12-24): one rule set for online and offline visits (fieldControlService): fake GPS is refused
    // and reported; outside the geofence is refused and reported unless a supervisor approval code for this customer is given.
    let location;
    try {
      location = await fieldControl.evaluateVisitLocation({
        user: req.user, customerId, latitude, longitude, isMocked: req.body.isMocked === true,
        approvalCode: req.body.approvalCode, occurredAt: new Date(), ref: req.body.clientRequestId || null, mode: 'online'
      });
    } catch (locationError) {
      if (locationError instanceof fieldControl.FieldControlError) {
        return res.status(locationError.statusCode).json({ error: locationError.message, code: locationError.code, ...(locationError.details || {}) });
      }
      throw locationError;
    }
    const { isGeofenceVerified, distanceFromStore } = location;

    const visit = await db.prisma.customerVisit.create({
      data: {
        userId,
        customerId,
        checkInTime: new Date(),
        checkInLat: latitude,
        checkInLng: longitude,
        isGeofenceVerified,
        distanceFromStore,
        geofenceApprovalId: location.approval?.id || null
      }
    });

    res.json(visit);
  } catch (error) {
    console.error('Visit check-in error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to check in visit' });
  }
});

// Customer Visit Check-out
app.post('/api/visits/check-out', authenticateToken, requireRole(ROLE.FIELD), async (req, res) => {
  try {
    const { visitId, latitude, longitude, notes } = req.body;

    if (!visitId || typeof latitude !== 'number' || typeof longitude !== 'number') {
      return res.status(400).json({ error: 'visitId, latitude, and longitude are required' });
    }

    const visit = await db.prisma.customerVisit.findUnique({
      where: { id: visitId },
      include: {
        customer: {
          select: { latitude: true, longitude: true, geofenceRadius: true },
        },
      },
    });
    if (!visit) return res.status(404).json({ error: 'Visit not found' });
    if (visit.checkOutTime) return res.status(400).json({ error: 'Visit already checked out' });

    if (visit.customer?.latitude != null && visit.customer?.longitude != null) {
      const distanceFromStore = calculateDistanceMeters(
        Number(latitude),
        Number(longitude),
        Number(visit.customer.latitude),
        Number(visit.customer.longitude)
      );
      const geofenceRadius = visit.customer.geofenceRadius || 100;
      if (distanceFromStore > geofenceRadius) {
        return res.status(400).json({
          error: `Outside geofence for check-out. Distance ${Math.round(distanceFromStore)}m exceeds ${geofenceRadius}m radius`,
          distanceFromStore,
          geofenceRadius,
        });
      }
    }

    const checkOutTime = new Date();
    const duration = Math.round((checkOutTime - new Date(visit.checkInTime)) / (1000 * 60)); // minutes

    const updated = await db.prisma.customerVisit.update({
      where: { id: visitId },
      data: {
        checkOutTime,
        checkOutLat: latitude,
        checkOutLng: longitude,
        notes,
        duration
      }
    });

    res.json(updated);
  } catch (error) {
    console.error('Visit check-out error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to check out visit' });
  }
});

// ---------- Merchandising Routes ----------

// Get Planograms
app.get('/api/planograms', authenticateToken, requireRole(ROLE.STAFF), async (req, res) => {
  try {
    const planograms = await db.prisma.planogram.findMany({
      where: { active: true },
      include: { category: true }
    });
    res.json(planograms);
  } catch (error) {
    console.error('Get planograms error:', error);
    res.status(500).json({ error: 'Failed to fetch planograms' });
  }
});

// Submit Merchandising Visit
// The old combined endpoint wrote columns that do not exist, so it always failed. Shelf audits come from the phone (sync shelfAudits).
app.post('/api/merchandising', authenticateToken, requireRole(ROLE.FIELD), (req, res) => res.status(410).json({ error: 'Replaced by the phone app shelf audit', code: 'REPLACED' }));

// Get Merchandising History
app.get('/api/merchandising/customer/:customerId', authenticateToken, requireRole(ROLE.STAFF), async (req, res) => {
  try {
    const { customerId } = req.params;
    const customer = await db.prisma.customer.findFirst({ where: { id: customerId, deletedAt: null, ...(await getSalesmanCustomerScope(req)) }, select: { id: true } });
    if (!customer) return res.status(404).json({ error: 'Customer not found' });
    const visits = await db.prisma.merchandisingVisit.findMany({
      where: { customerId },
      include: { salesman: { select: { name: true } } },
      orderBy: { visitDate: 'desc' },
      take: 200,
    });
    res.json(visits.map((v) => ({ ...v, user: v.salesman })));
  } catch (error) {
    console.error('Get merchandising history error:', error);
    res.status(500).json({ error: 'Failed to fetch history' });
  }
});

// Upload Photo
app.post('/api/merchandising/photos', authenticateToken, requireRole(ROLE.FIELD), upload.single('photo'), validateUploadedFile, (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No photo uploaded' });
    }
    const photoUrl = `/api/files/${req.file.filename}`;
    res.json({ photoUrl });
  } catch (error) {
    console.error('Photo upload error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to upload photo' });
  }
});

// ---------- Promotion Routes ----------

// Get Active Promotions
app.get('/api/promotions', authenticateToken, requirePermission(PERMISSIONS.PROMOTION_VIEW), async (req, res) => {
  try {
    const today = new Date();
    const promotions = await db.prisma.promotion.findMany({
      where: {
        isActive: true,
        startDate: { lte: today },
        endDate: { gte: today }
      },
      orderBy: { priority: 'desc' }
    });
    res.json(promotions);
  } catch (error) {
    console.error('Get promotions error:', error);
    res.status(500).json({ error: 'Failed to fetch promotions' });
  }
});

// Create Promotion
app.post('/api/promotions', authenticateToken, requirePermission(PERMISSIONS.PROMOTION_MANAGE), async (req, res) => {
  try {
    const promoData = req.body;
    const promotion = await db.prisma.promotion.create({
      data: {
        ...promoData,
        startDate: new Date(promoData.startDate),
        endDate: new Date(promoData.endDate)
      }
    });
    res.json(promotion);
  } catch (error) {
    console.error('Create promotion error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to create promotion' });
  }
});

// Calculate Promotions (Server-side engine)
app.post('/api/promotions/calculate', authenticateToken, requirePermission(PERMISSIONS.PROMOTION_VIEW), async (req, res) => {
  // Takeover: the old implementation read fields the Promotion table did not have (priority, productIds...) and always failed.
  // It now runs the same engine the server applies to field orders (services/promotionEngine.js).
  try {
    const { cartItems, customerId } = req.body || {};
    if (!Array.isArray(cartItems) || !cartItems.length) return res.status(400).json({ error: 'cartItems[] is required', code: 'INVALID_CART' });
    const ids = [...new Set(cartItems.map((i) => i.productId || i.product_id).filter(Boolean))];
    const cats = await db.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, categoryId: true } });
    const catOf = new Map(cats.map((c) => [c.id, c.categoryId]));
    const lines = cartItems.map((i, index) => ({ index, productId: i.productId || i.product_id, categoryId: catOf.get(i.productId || i.product_id) || null, quantity: Number(i.quantity || 0), unitPrice: Number(i.price ?? i.unitPrice ?? i.unit_price ?? 0) }));
    const r = promotionEngine.evaluate({ lines, customerId, rules: await promotionEngine.loadActive(db.prisma) });
    res.json({
      totalDiscount: r.totalDiscount,
      appliedPromotions: r.applied,
      lineDiscounts: Object.fromEntries(lines.map((l) => [l.productId, r.lineDiscounts.get(l.index) || 0]).filter(([, v]) => v > 0)),
      freeBonusItems: r.freeGoods.map(({ productId, quantity, unitPrice, totalValue }) => ({ productId, quantity, unitPrice, totalValue }))
    });
  } catch (error) {
    console.error('Calculate promotions error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to calculate promotions' });
  }
});

// Upload Return Photo
app.post('/api/returns/photos', authenticateToken, requirePermission(PERMISSIONS.RETURN_CREATE), upload.single('photo'), validateUploadedFile, (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No photo uploaded' });
    }
    const photoUrl = `/api/files/${req.file.filename}`;
    res.json({ photoUrl });
  } catch (error) {
    console.error('Return photo upload error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to upload photo' });
  }
});

// ---------- Load Planning Routes ----------

// Calculate Optimal Load
app.get('/api/load-planning/calculate', authenticateToken, requireRole(ROLE.FIELD_AND_WAREHOUSE), async (req, res) => {
  try {
    const userId = req.user.userId;
    const { date } = req.query; // Optional date override

    // 1. Get Salesman's Van
    const van = await db.prisma.van.findUnique({
      where: { salesmanId: userId }
    });

    if (!van) {
      return res.status(400).json({ error: 'No van assigned to this user' });
    }

    // 2. Get Route Customers (Simplified: All customers for now, or specific route logic)
    // In a real app, we'd check RouteCustomer for the day
    const customers = await db.prisma.customer.findMany({
      where: { status: 'active', deletedAt: null }, // Simplified: Load for all active customers? No, that's too much.
      // Better: Load based on Pending Orders + Predicted Sales
    });

    // 3. Get Pending Orders
    const pendingOrders = await db.prisma.order.findMany({
      where: {
        status: 'PENDING',
        salesmanId: userId
      },
      include: { orderItems: true }
    });

    // 4. Calculate Required Stock
    const requiredStock = {};

    // Add from pending orders
    pendingOrders.forEach(order => {
      order.orderItems.forEach(item => {
        if (!requiredStock[item.productId]) requiredStock[item.productId] = 0;
        requiredStock[item.productId] += item.quantity;
      });
    });

    // Add buffer/prediction (e.g. +20%)
    // For now, just use pending orders as base

    // 5. Check Van Capacity (Weight/Volume)
    // Fetch product details
    const productIds = Object.keys(requiredStock);
    const products = await db.prisma.product.findMany({
      where: { id: { in: productIds }, deletedAt: null }
    });

    let totalWeight = 0;
    let totalVolume = 0;
    const suggestions = [];

    products.forEach(p => {
      const qty = requiredStock[p.id];
      const weight = (Number(p.weight) || 0) * qty;
      const volume = (Number(p.volume) || 0) * qty;

      totalWeight += weight;
      totalVolume += volume;

      suggestions.push({
        productId: p.id,
        productName: p.name,
        quantity: qty,
        weight,
        volume
      });
    });

    res.json({
      vanCapacity: {
        kg: van.capacityKg,
        vol: van.capacityVol
      },
      load: {
        totalWeight,
        totalVolume,
        items: suggestions
      },
      isOverloaded: totalWeight > Number(van.capacityKg)
    });

  } catch (error) {
    console.error('Calculate load error:', error);
    res.status(500).json({ error: 'Failed to calculate load' });
  }
});

// Create Load Request
app.post('/api/load-requests', authenticateToken, requireRole(ROLE.FIELD_AND_WAREHOUSE), async (req, res) => {
  try {
    const van = await db.prisma.van.findUnique({ where: { salesmanId: req.user.userId } });
    if (req.user.role === 'SALESMAN' && !van) return res.status(400).json({ error: 'No van assigned' });
    res.json(await inventoryService.createLoadRequest(req.body, req.user));
  } catch (error) {
    console.error('Create load request error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Failed to create load request', code: error.code });
  }
});

// Previously any authenticated user could mark a request LOADED (repeatedly), moving warehouse stock each time.
app.put('/api/load-requests/:id/status', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'WAREHOUSE']), async (req, res) => {
  try {
    const status = String(req.body.status || '').toUpperCase();
    if (status === 'APPROVED') {
      if (!['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'].includes(req.user.role)) return res.status(403).json({ error: 'Insufficient permissions' });
      return res.json(await inventoryService.approveLoadRequest(req.params.id, req.body, req.user));
    }
    if (status === 'LOADED') {
      if (!['ADMIN', 'ACCOUNTANT', 'WAREHOUSE'].includes(req.user.role)) return res.status(403).json({ error: 'Insufficient permissions' });
      return res.json(await inventoryService.issueLoadRequest(req.params.id, req.body, req.user));
    }
    if (status === 'REJECTED' || status === 'CANCELLED') {
      return res.json(await inventoryService.closeLoadRequest(req.params.id, status, req.body.reason, req.user));
    }
    return res.status(400).json({ error: 'Unsupported status transition', code: 'INVALID_STATUS' });
  } catch (error) {
    console.error('Update load request status error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Failed to update status', code: error.code });
  }
});

// ---------- Beat Planning Routes ----------

// Generate Beat Plan (Daily Job or Manual Trigger)
// The old generator wrote columns the beat plan table does not have, so it always failed. Beat plans are made at /api/beat-plans.
app.post('/api/beats/generate', authenticateToken, requireRole(ROLE.MANAGERS), (req, res) => res.status(410).json({ error: 'Replaced by POST /api/beat-plans', code: 'REPLACED' }));

// Get Today's Beat Plan
app.get('/api/beats/today', authenticateToken, requireRole(ROLE.FIELD), async (req, res) => {
  try {
    // Security review (2026-12-25): the old query used a field the model does not have and always failed. Today's stops are the
    // items of the salesman's active beat plan for today's weekday (UAE time).
    const userId = req.user.userId;
    const day = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'Asia/Dubai' }).format(new Date()).toUpperCase();
    const plan = await db.prisma.beatPlan.findFirst({
      where: { salesmanId: userId, isActive: true },
      orderBy: { startDate: 'desc' },
      include: { items: { where: { dayOfWeek: day }, include: { customer: true }, orderBy: { sequence: 'asc' } } },
    });

    res.json(plan || { items: [] });
  } catch (error) {
    console.error('Get beat plan error:', error);
    res.status(500).json({ error: 'Failed to fetch beat plan' });
  }
});

// ---------- E-Invoicing Routes ----------

// Helper: Generate TLV QR Code (Base64)
function generateTLV(tags) {
  const buffer = [];
  tags.forEach((tag, index) => {
    const value = Buffer.from(String(tag));
    buffer.push(index + 1); // Tag ID (1-based)
    buffer.push(value.length); // Length
    buffer.push(...value); // Value bytes
  });
  return Buffer.from(buffer).toString('base64');
}

// Generate a local UAE e-invoicing readiness artifact. This does not submit to FTA.
app.post('/api/einvoice/generate/:invoiceId', authenticateToken, requirePermission(PERMISSIONS.INVOICE_MANAGE), async (req, res) => {
  try {
    const { invoiceId } = req.params;

    // 1. Fetch Invoice Data
    const invoice = await db.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        order: { include: { customer: true } },
        invoiceItems: true
      }
    });

    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
    if (invoice.submissionStatus === 'SUBMITTED') {
      return res.json({ message: 'Already submitted', invoice });
    }
    const company = await db.getCompanySettings().catch(() => ({}));
    const artifact = await eInvoicingService.generateReadinessArtifact({
      prisma: db.prisma,
      invoice,
      company
    });

    return res.json({
      invoice: artifact.invoice,
      log: artifact.log,
      submitted: false,
      submissionStatus: artifact.status,
      message: 'Generated locally for UAE e-invoicing readiness; not submitted to an accredited channel.'
    });

    // 2. Generate UBL XML (Simplified Mock)
    const ublXml = `<Invoice>
      <ID>${invoice.invoiceNo}</ID>
      <IssueDate>${invoice.createdAt.toISOString().split('T')[0]}</IssueDate>
      <Total>${invoice.grandTotal}</Total>
    </Invoice>`;

    // 3. Generate Hash (SHA-256)
    const crypto = require('crypto');
    const hash = crypto.createHash('sha256').update(ublXml).digest('hex');

    // 4. Generate QR Code (TLV)
    // Tags: 1. Seller, 2. TRN, 3. Time, 4. Total, 5. VAT
    const sellerName = "VanSales Company"; // Should come from settings
    const sellerTRN = "100200300400003"; // Should come from settings
    const timestamp = invoice.createdAt.toISOString();
    const total = invoice.grandTotal.toString();
    const vat = invoice.taxTotal.toString();

    const qrCode = generateTLV([sellerName, sellerTRN, timestamp, total, vat]);

    // 5. Generate the local e-invoice artifact only. Actual FTA submission belongs in a later integration phase.
    const submissionId = null;
    const status = 'PENDING';

    // 6. Update Database
    const uuid = crypto.randomUUID();
    const updatedInvoice = await db.prisma.invoice.update({
      where: { id: invoiceId },
      data: {
        uuid,
        hash,
        qrCode,
        submissionStatus: status,
        submissionId
      }
    });

    // 7. Log Event
    await db.prisma.eInvoiceLog.create({
      data: {
        invoiceId,
        uuid,
        hash,
        prevHash: '0'.repeat(64),
        status,
        xmlContent: ublXml,
        response: JSON.stringify({ submissionId, status: 'Generated locally, not submitted' })
      }
    });

    res.json(updatedInvoice);

  } catch (error) {
    console.error('E-Invoice generation error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to generate E-Invoice' });
  }
});

// ---------- Competitor Intelligence Routes ----------

// Market Share Analysis
app.get('/api/competitors/market-share', authenticateToken, requireRole(ROLE.OVERSIGHT), async (req, res) => {
  try {
    // Simplified: Count occurrences of brands in tracking
    const stats = await db.prisma.competitorTracking.groupBy({
      by: ['brandName'],
      _count: {
        brandName: true
      },
      orderBy: {
        _count: {
          brandName: 'desc'
        }
      }
    });

    const total = stats.reduce((sum, item) => sum + item._count.brandName, 0);
    const marketShare = stats.map(item => ({
      brand: item.brandName,
      count: item._count.brandName,
      percentage: ((item._count.brandName / total) * 100).toFixed(1)
    }));

    res.json(marketShare);
  } catch (error) {
    console.error('Market share analysis error:', error);
    res.status(500).json({ error: 'Failed to analyze market share' });
  }
});

// Competitor Promotions
app.get('/api/competitors/promotions', authenticateToken, requireRole(ROLE.OVERSIGHT), async (req, res) => {
  try {
    const promotions = await db.prisma.competitorTracking.findMany({
      where: {
        isPromo: true
      },
      orderBy: {
        createdAt: 'desc'
      },
      take: 20
    });
    res.json(promotions);
  } catch (error) {
    console.error('Competitor promotions error:', error);
    res.status(500).json({ error: 'Failed to fetch competitor promotions' });
  }
});

// ---------- Audit Log Routes ----------

// Helper: Log Action
async function logAction(userId, action, entity, entityId, details, req) {
  try {
    const data = {
      userId: userId || null,
      action,
      entity,
      entityId: entityId || 'N/A',
      diffJson: {
        details,
        ipAddress: req?.ip || req?.connection?.remoteAddress,
        userAgent: req?.headers['user-agent']
      }
    };

    await db.prisma.auditLog.create({
      data
    });
  } catch (error) {
    console.error('Audit log error:', error);
  }
}

// Get Audit Logs
app.get('/api/audit-logs', authenticateToken, requireRole(ROLE.AUDIT_READERS), async (req, res) => {
  try {
    const { userId, entity, action, startDate, endDate } = req.query;

    const where = {};
    if (userId) where.userId = userId;
    if (entity) where.entity = entity;
    if (action) where.action = action;
    if (startDate && endDate) {
      where.ts = {
        gte: new Date(startDate),
        lte: new Date(endDate)
      };
    }

    const logs = await db.prisma.auditLog.findMany({
      where,
      include: { user: { select: { name: true, email: true } } },
      orderBy: { ts: 'desc' },
      take: 100
    });

    res.json(logs);
  } catch (error) {
    console.error('Get audit logs error:', error);
    res.status(500).json({ error: 'Failed to fetch audit logs' });
  }
});

// ---------- AI Shelf Analysis Routes ----------

// Analyze Shelf Image (Mock AI)
// AI shelf recognition (2026-12-24): the random mock is gone. Runs through aiService (licence, provider, UAE PDPL checks, log);
// without a configured provider it answers 503 AI_NOT_CONFIGURED. The photo is stored as visit evidence; the counts are a draft
// that the merchandiser confirms at POST /api/ai/shelf-analyses/:id/confirm.
app.post('/api/ai/analyze-shelf', authenticateToken, requireRole(ROLE.FIELD), upload.single('photo'), validateUploadedFile, async (req, res) => {
  try {
    if (!req.file?.buffer) return res.status(400).json({ error: 'Photo is required', code: 'FILE_REQUIRED' });
    const photoUrl = `/api/files/${req.file.filename}`;
    res.json(await require('./services/aiFeaturesService').recognizeShelf(req.file, { visitId: req.body?.visitId || null, photoUrl }, req.user));
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message, code: error.code, problems: error.problems });
    console.error('AI analysis error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to analyze shelf image' });
  }
});

// ---------- AI Settings Routes ----------

app.get('/api/settings/ai', authenticateToken, requireRole(['ADMIN']), async (req, res) => {
  try {
    const settings = await db.prisma.aISettings.findFirst();
    res.json(redactAISettings(settings));
  } catch (error) {
    console.error('Get AI settings error:', error);
    res.status(500).json({ error: 'Failed to fetch settings' });
  }
});

app.put('/api/settings/ai', authenticateToken, requireRole(['ADMIN']), async (req, res) => {
  try {
    const { provider, apiKey, modelUrl } = req.body;

    // Upsert settings (we only want one row)
    const first = await db.prisma.aISettings.findFirst();

    let settings;
    if (first) {
      settings = await db.prisma.aISettings.update({
        where: { id: first.id },
        data: { provider, apiKey, modelUrl }
      });
    } else {
      settings = await db.prisma.aISettings.create({
        data: { provider, apiKey, modelUrl }
      });
    }

    res.json(redactAISettings(settings));
  } catch (error) {
    console.error('Update AI settings error:', error);
    if (dbErrors(res, error)) return;
    res.status(500).json({ error: 'Failed to update settings' });
  }
});

// ---------- Credit Management Routes ----------

// Get Aging Report
app.get('/api/credit/aging', authenticateToken, requireRole(['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'AUDITOR', 'SALESMAN']), async (req, res) => {
  try {
    const { customerId } = req.query;

    const where = {
      status: { in: ['OPEN', 'PARTIALLY_PAID'] },
      deletedAt: null,
      ...(customerId ? { order: { customerId } } : {}),
      ...(req.user.role === 'SALESMAN' ? { order: { salesmanId: currentUserId(req), ...(customerId ? { customerId } : {}) } } : {})
    };

    const invoices = await db.prisma.invoice.findMany({
      where,
      include: {
        ...receivablesService.PAID_INCLUDE,
        order: {
          include: {
            customer: { select: { id: true, name: true, creditDays: true } }
          }
        }
      }
    });

    const today = new Date();
    const buckets = {
      '0-30': 0,
      '31-60': 0,
      '61-90': 0,
      '90+': 0,
      total: 0
    };

    const details = invoices.map(inv => {
      const creditDays = inv.order?.customer?.creditDays ?? 30;
      const dueDate = new Date(inv.createdAt);
      dueDate.setDate(dueDate.getDate() + creditDays);
      const diffTime = Math.max(today.getTime() - dueDate.getTime(), 0);
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      const amount = receivablesService.invoiceOutstanding(inv);
      buckets.total += amount;

      if (diffDays <= 30) buckets['0-30'] += amount;
      else if (diffDays <= 60) buckets['31-60'] += amount;
      else if (diffDays <= 90) buckets['61-90'] += amount;
      else buckets['90+'] += amount;

      return {
        id: inv.id,
        invoiceNo: inv.invoiceNo,
        customerId: inv.order?.customer?.id,
        customerName: inv.order?.customer?.name,
        invoiceDate: inv.createdAt,
        dueDate,
        grandTotal: Number(inv.grandTotal),
        paidAmount: roundCurrency(Number(inv.grandTotal) - amount),
        balanceAmount: amount,
        daysOverdue: diffDays
      };
    });

    Object.keys(buckets).forEach((key) => {
      buckets[key] = roundCurrency(buckets[key]);
    });

    res.json({ buckets, details });
  } catch (error) {
    console.error('Aging report error:', error);
    res.status(500).json({ error: 'Failed to generate aging report' });
  }
});

// Register PDC (legacy path, kept for compatibility; prefer POST /api/pdcs)
app.post('/api/credit/pdc', authenticateToken, requirePermission(PERMISSIONS.COLLECTION_CREATE), async (req, res) => {
  try {
    const pdc = await pdcService.receive(req.body, req.user);
    res.json(pdc);
  } catch (error) {
    console.error('PDC registration error:', error);
    if (dbErrors(res, error)) return;
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Failed to register PDC', code: error.code });
  }
});

app.use('*', (req, res) => {
  console.log(`404 - Route not found: ${req.method} ${req.originalUrl}`);
  res.status(404).json({
    error: 'Route not found',
    method: req.method,
    path: req.originalUrl
  });
});

// ---------- Global error handler ----------
// Must be registered after all routes (four-argument signature required by Express).
// Reuses req.requestId set by the request-logging middleware (search for "req.requestId = requestId").
// Logs with the same "rid" key used throughout this file so INCIDENT_RESPONSE.md's
// "search logs by rid" workflow finds these entries automatically.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const rid = req.requestId || 'unknown';
  console.error(JSON.stringify({
    ts: new Date().toISOString(),
    rid,
    event: 'unhandled_error',
    message: err.message,
    stack: err.stack
  }));
  // Report to Sentry with the request id as a tag so incidents can be
  // found in Sentry using the same rid that appears in the JSON logs
  // (see INCIDENT_RESPONSE.md: "Search API logs by rid").
  Sentry.captureException(err, { tags: { rid } });
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Internal server error', requestId: rid });
});

// ---------- Start server ----------
let server;
if (require.main === module) {
  // M4.3D: wait for required database initialization before accepting traffic; if it fails, say so and exit non-zero.
  db.initializeData().then(() => {
  server = app.listen(PORT, async () => {
  console.log(`ðŸš€ Server running on http://localhost:${PORT}`);
  console.log(`ðŸ“Š Dashboard API available at http://localhost:${PORT}/api/dashboard/stats`);
  console.log(`ðŸ” Auth endpoints available at http://localhost:${PORT}/api/auth/*`);
  console.log(`ðŸ’¾ Database initialized and ready`);
  await createDefaultAdmin();
});
  }).catch((error) => {
    console.error('FATAL: database initialization failed; the API will not start and is not ready.', error && error.message ? error.message : error);
    process.exit(1);
  });
}

module.exports = app;

// ---------- Graceful shutdown ----------
const gracefulShutdown = (signal) => {
  console.log(`\n${signal} received, shutting down gracefully...`);
  if (!server) process.exit(0); // stopped while database initialization was still running
  server.close(() => {
    console.log('HTTP server closed');
    db.close().then(() => {
      console.log('Database connection closed');
      process.exit(0);
    }).catch((err) => {
      console.error('Error closing database:', err);
      process.exit(1);
    });
  });
};
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// ---------- Crash handlers ----------
process.on('uncaughtException', (err) => { console.error('Uncaught Exception:', err); process.exit(1); });
process.on('unhandledRejection', (reason, promise) => { console.error('Unhandled Rejection at:', promise, 'reason:', reason); process.exit(1); });
