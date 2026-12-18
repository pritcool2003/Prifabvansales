const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { hasPermission, PERMISSIONS } = require('./services/permissionMatrix');

test('least privilege: salesman can create scoped field records but cannot manage finance/configuration', () => {
  assert.equal(hasPermission('SALESMAN', PERMISSIONS.COLLECTION_CREATE), true);
  assert.equal(hasPermission('SALESMAN', PERMISSIONS.RETURN_CREATE), true);
  assert.equal(hasPermission('SALESMAN', PERMISSIONS.COLLECTION_UPDATE), false);
  assert.equal(hasPermission('SALESMAN', PERMISSIONS.CONFIGURATION_MANAGE), false);
  assert.equal(hasPermission('SALESMAN', PERMISSIONS.PROMOTION_MANAGE), false);
});

test('least privilege: warehouse can adjust stock but cannot approve returns or change settings', () => {
  assert.equal(hasPermission('WAREHOUSE', PERMISSIONS.STOCK_ADJUST), true);
  assert.equal(hasPermission('WAREHOUSE', PERMISSIONS.RETURN_APPROVE), false);
  assert.equal(hasPermission('WAREHOUSE', PERMISSIONS.CONFIGURATION_MANAGE), false);
});

test('ownership filters are present for salesman collections and returns', () => {
  const source = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  assert.match(source, /req\.user\.role === 'SALESMAN'\) where\.salesmanId = currentUserId\(req\)/);
  assert.match(source, /invoice: \{ order: \{ salesmanId: currentUserId\(req\) \} \}/);
  assert.match(source, /salesReturn\.salesmanId !== currentUserId\(req\)/);
});

const readWebSource = (directory) => fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const target = path.join(directory, entry.name);
  if (entry.isDirectory()) return readWebSource(target);
  return /\.(ts|tsx)$/.test(entry.name) ? [fs.readFileSync(target, 'utf8')] : [];
});

test('web client does not persist JWTs in browser storage or send bearer tokens', () => {
  const source = [
    ...readWebSource(path.join(__dirname, '..', 'app')),
    ...readWebSource(path.join(__dirname, '..', 'lib')),
    ...readWebSource(path.join(__dirname, '..', 'components')),
  ].join('\n');
  assert.doesNotMatch(source, /localStorage\.getItem\(['\"](?:auth_token|token)['\"]\)|sessionStorage\.getItem\(['\"](?:auth_token|token)['\"]\)|Authorization\s*:\s*`Bearer|document\.cookie.*auth_token/);
  assert.match(source, /credentials: 'include'/);
  assert.match(source, /X-CSRF-Token/);
});

test('uploads are private and served through authenticated file access', () => {
  const server = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  const upload = fs.readFileSync(path.join(__dirname, 'middleware', 'upload.js'), 'utf8');
  assert.match(server, /private_uploads/);
  assert.match(server, /app\.get\('\/api\/files\/:filename', authenticateToken/);
  assert.match(upload, /hasValidSignature/);
  assert.doesNotMatch(server, /express\.static\([^\n]*uploads/);
});
test('deployment configuration uses readiness checks and private upload storage', () => {
  const compose = fs.readFileSync(path.join(__dirname, '..', 'docker-compose.yml'), 'utf8');
  const dockerfile = fs.readFileSync(path.join(__dirname, '..', 'Dockerfile.backend'), 'utf8');
  const server = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  assert.match(server, /app\.get\('\/ready', async/);
  assert.match(server, /\$queryRaw`SELECT 1`/);
  assert.match(compose, /CORS_ORIGINS: \$\{CORS_ORIGINS:\?CORS_ORIGINS is required\}/);
  assert.match(compose, /\.\/private_uploads:\/app\/private_uploads/);
  assert.doesNotMatch(compose, /`r`n/);
  assert.match(dockerfile, /mkdir -p private_uploads/);
});
test('data operations tooling provides backup and migration safeguards', () => {
  const backup = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'backup-postgres.js'), 'utf8');
  const migrations = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'verify-migrations.js'), 'utf8');
  const runbook = fs.readFileSync(path.join(__dirname, '..', 'DATA_OPERATIONS.md'), 'utf8');
  assert.match(backup, /pg_dump/);
  assert.match(backup, /--format=custom/);
  assert.match(migrations, /prisma', 'migrate', 'status/);
  assert.match(runbook, /Do not use `prisma migrate reset`/);
  assert.match(runbook, /Restore drill/);
});
test('client UAT package includes an HTTPS preflight and role-based acceptance scenarios', () => {
  const preflight = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'uat-preflight.js'), 'utf8');
  const guide = fs.readFileSync(path.join(__dirname, '..', 'CLIENT_UAT_GUIDE.md'), 'utf8');
  assert.match(preflight, /UAT_API_URL is required/);
  assert.match(preflight, /check\('\/health'\)/);
  assert.match(preflight, /check\('\/ready'\)/);
  assert.match(guide, /Salesman/);
  assert.match(guide, /Accountant/);
  assert.match(guide, /Current UAT limits/);
});
test('native mobile auth is explicitly marked without weakening browser cookie auth', () => {
  const server = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  const mobileApi = fs.readFileSync(path.join(__dirname, '..', 'mobile-app', 'src', 'services', 'api.ts'), 'utf8');
  const preflight = fs.readFileSync(path.join(__dirname, '..', 'mobile-app', 'scripts', 'release-preflight.js'), 'utf8');
  assert.match(server, /isNativeMobileClient/);
  assert.match(server, /X-Mobile-Client/);
  assert.match(mobileApi, /X-Mobile-Client': 'vansales-native'/);
  assert.match(preflight, /EXPO_PUBLIC_API_URL must use HTTPS/);
});
test('operational diagnostics correlate client errors with safe server logs', () => {
  const server = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  const guide = fs.readFileSync(path.join(__dirname, '..', 'INCIDENT_RESPONSE.md'), 'utf8');
  assert.match(server, /X-Request-Id/);
  assert.match(server, /requestId: req\.requestId/);
  assert.match(server, /rid: req\.requestId/);
  assert.match(guide, /X-Request-Id/);
  assert.match(guide, /GET \/ready/);
});
test('release gate covers server, web, mobile, security, and production build checks', () => {
  const workflow = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release-gate.yml'), 'utf8');
  const guide = fs.readFileSync(path.join(__dirname, '..', 'RELEASE_GATE.md'), 'utf8');
  assert.match(workflow, /npm ci/);
  assert.match(workflow, /npm --prefix mobile-app ci/);
  assert.match(workflow, /node --check server\/index\.js/);
  assert.match(workflow, /npm run typecheck:mobile/);
  assert.match(workflow, /npm run test:security/);
  assert.match(workflow, /npm run build/);
  assert.match(guide, /physical-device validation/);
});
test('go-live handoff defines code, data, UAT, mobile, and stop-condition gates', () => {
  const checklist = fs.readFileSync(path.join(__dirname, '..', 'GO_LIVE_CHECKLIST.md'), 'utf8');
  const gate = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'release-candidate.js'), 'utf8');
  assert.match(checklist, /Code gate/);
  assert.match(checklist, /Data gate/);
  assert.match(checklist, /UAT gate/);
  assert.match(checklist, /Mobile gate/);
  assert.match(checklist, /Stop conditions/);
  assert.match(gate, /test:security/);
  assert.match(gate, /\['run', 'build'\]/);
});
test('M4.2 D1: mobile order payload and customer lookups use the server customer id, not the local WatermelonDB id', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'mobile-app', 'src', 'screens', 'orders', 'CreateOrderScreen.tsx'), 'utf8');
  assert.match(src, /customer_id: orderCustomerServerId/);
  assert.match(src, /creditAPI\.getLedger\(customerServerId\)/);
  assert.match(src, /creditAPI\.getCustomerPricing\(customerServerId\)/);
  assert.doesNotMatch(src, /creditAPI\.getLedger\(customerId\)/);
});
