require('./test-env');

require('ts-node').register({
  compilerOptions: {
    module: "CommonJS",
    moduleResolution: "node",
    esModuleInterop: true,
    skipLibCheck: true
  }
});

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { middleware } = require('../middleware');

const JWT_SECRET = process.env.JWT_SECRET;

function base64UrlDecode(str) {
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function parseJwtPayload(payloadB64) {
  try {
    let base64 = payloadB64.replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4) {
      base64 += '=';
    }
    const json = atob(base64);
    return JSON.parse(json);
  } catch {
    return null;
  }
}

async function verifyJwtToken(token) {
  if (!token || !JWT_SECRET) {
    return false;
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return false;
  }

  const [headerB64, payloadB64, signatureB64] = parts;

  try {
    const payload = parseJwtPayload(payloadB64);
    if (!payload || typeof payload.exp !== 'number' || Math.floor(Date.now() / 1000) >= payload.exp) {
      return false;
    }

    const encoder = new TextEncoder();
    const keyData = encoder.encode(JWT_SECRET);
    const key = await crypto.subtle.importKey(
      'raw',
      keyData.buffer,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );

    const data = encoder.encode(`${headerB64}.${payloadB64}`);
    const signature = base64UrlDecode(signatureB64);

    return await crypto.subtle.verify('HMAC', key, signature.buffer, data.buffer);
  } catch {
    return false;
  }
}

function createMockNextRequest(urlStr, tokenValue) {
  const url = new URL(urlStr);
  return {
    url: urlStr,
    nextUrl: {
      pathname: url.pathname,
      clone: () => new URL(urlStr)
    },
    cookies: {
      get: (name) => (name === 'auth_token' && tokenValue ? { value: tokenValue } : undefined)
    },
    headers: {
      get: (name) => undefined
    }
  };
}

test('helper verifyJwtToken: verifies valid, expired, tampered, wrong-secret, no-exp, and missing tokens', async () => {
  const validToken = jwt.sign({ userId: 'u1', role: 'ADMIN' }, JWT_SECRET, { expiresIn: '15m' });
  const expiredToken = jwt.sign({ userId: 'u1', role: 'ADMIN' }, JWT_SECRET, { expiresIn: '-1s' });
  const noExpToken = jwt.sign({ userId: 'u1', role: 'ADMIN' }, JWT_SECRET);
  const tamperedToken = validToken.slice(0, -6) + 'XXXXXX';
  const invalidSecretToken = jwt.sign({ userId: 'u1', role: 'ADMIN' }, 'wrong-secret-key-12345678901234567890', { expiresIn: '15m' });

  assert.equal(await verifyJwtToken(validToken), true, 'Valid token signed with JWT_SECRET must pass verification');
  assert.equal(await verifyJwtToken(expiredToken), false, 'Expired token must fail verification');
  assert.equal(await verifyJwtToken(noExpToken), false, 'Token without exp claim must fail verification');
  assert.equal(await verifyJwtToken(tamperedToken), false, 'Tampered token must fail verification');
  assert.equal(await verifyJwtToken(invalidSecretToken), false, 'Token signed with wrong secret must fail verification');
  assert.equal(await verifyJwtToken(''), false, 'Empty token string must fail verification');
  assert.equal(await verifyJwtToken(null), false, 'Null token must fail verification');
  assert.equal(await verifyJwtToken(undefined), false, 'Undefined token must fail verification');
});

test('middleware integration test: asserts redirect behavior on protected and public routes', async () => {
  const validToken = jwt.sign({ userId: 'u1', role: 'ADMIN' }, JWT_SECRET, { expiresIn: '15m' });
  const expiredToken = jwt.sign({ userId: 'u1', role: 'ADMIN' }, JWT_SECRET, { expiresIn: '-1s' });
  const noExpToken = jwt.sign({ userId: 'u1', role: 'ADMIN' }, JWT_SECRET);

  // 1. Missing token hitting /dashboard -> redirects to /login
  const reqNoToken = createMockNextRequest('http://localhost:3000/dashboard', null);
  const resNoToken = await middleware(reqNoToken);
  assert.equal(resNoToken.status, 307);
  assert.equal(resNoToken.headers.get('location'), 'http://localhost:3000/login');

  // 2. Expired token hitting /dashboard -> redirects to /login
  const reqExpiredToken = createMockNextRequest('http://localhost:3000/dashboard', expiredToken);
  const resExpiredToken = await middleware(reqExpiredToken);
  assert.equal(resExpiredToken.status, 307);
  assert.equal(resExpiredToken.headers.get('location'), 'http://localhost:3000/login');

  // 3. Token without exp claim hitting /dashboard -> redirects to /login
  const reqNoExpToken = createMockNextRequest('http://localhost:3000/dashboard', noExpToken);
  const resNoExpToken = await middleware(reqNoExpToken);
  assert.equal(resNoExpToken.status, 307);
  assert.equal(resNoExpToken.headers.get('location'), 'http://localhost:3000/login');

  // 4. Valid token hitting /dashboard -> allowed through (NextResponse.next())
  const reqValidDashboard = createMockNextRequest('http://localhost:3000/dashboard', validToken);
  const resValidDashboard = await middleware(reqValidDashboard);
  assert.ok(resValidDashboard, 'Response must exist');
  assert.notEqual(resValidDashboard.status, 307, 'Should not redirect to login when token is valid');

  // 5. Valid token hitting /login -> redirects to /dashboard
  const reqValidLogin = createMockNextRequest('http://localhost:3000/login', validToken);
  const resValidLogin = await middleware(reqValidLogin);
  assert.equal(resValidLogin.status, 307);
  assert.equal(resValidLogin.headers.get('location'), 'http://localhost:3000/dashboard');
});
