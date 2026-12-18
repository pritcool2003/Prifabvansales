/**
 * Shared helper for tests that need the REAL API process (M4.3F; TEST-INFRA-RELIABILITY-1). Not a test file (the runner only picks *.test.js).
 * Starts `node index.js` from server/ (the supported launch) against the database in DATABASE_URL (the per-file isolated test database).
 *
 * Ports: the server is started with PORT=0 and the operating system assigns the port as it binds (nothing is probed and released first). The exact
 * child reports the port over its own IPC channel (test-report-port.js), and readiness also requires that child to identify itself over HTTP, so
 * no other process can be taken for the test server. Nothing is retried: a bind error is reported as it is.
 * Lifecycle: stop() verifies that the process ended and throws if it did not. A server that was never stopped does not keep the test process
 * alive; it is killed when the test process exits, which then fails visibly.
 */
const { spawn } = require('child_process');
const crypto = require('crypto');
const path = require('path');

const PRELOAD = path.join(__dirname, 'test-report-port.js');
const OUTPUT_TAIL = 1500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const live = new Set();
process.on('exit', () => {
  for (const srv of live) {
    console.error(`[test-api] API process ${srv.pid} was never stopped; killing it now`);
    try { srv.child.kill('SIGKILL'); } catch { /* already gone */ }
    if (!process.exitCode) process.exitCode = 1;
  }
});

/** The environment every API test process gets (PORT is set by launchServer). */
function apiEnv({ jwt = 'test-api-secret-0123456789abcdef0123456789abcdef', databaseUrl = process.env.DATABASE_URL } = {}) {
  const env = { ...process.env, NODE_ENV: 'development', JWT_SECRET: jwt, DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl, CORS_ORIGINS: 'http://localhost:3000' };
  for (const k of Object.keys(env)) if (k.startsWith('TS_NODE_')) delete env[k];
  return env;
}

/** Starts `node <entry>` in `cwd` and returns at once. `port` and `base` are known once the child has bound (null before). */
function launchServer({ cwd = __dirname, entry = 'index.js', env }) {
  const nonce = crypto.randomBytes(16).toString('hex');
  const child = spawn(process.execPath, ['--require', PRELOAD, entry], { cwd, env: { ...env, PORT: '0', TEST_REPORT_PORT_NONCE: nonce }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let output = ''; let exited = null; let closed = false; let port = null; let bindError = null;
  child.stdout.on('data', (d) => { output += d; }); child.stderr.on('data', (d) => { output += d; });
  child.on('exit', (code, signal) => { exited = { code, signal }; live.delete(srv); });
  child.on('close', () => { closed = true; });
  child.on('error', (error) => { output += `\n[test-api] process error: ${error.message}`; if (child.pid === undefined) { exited = { code: null, signal: null }; closed = true; live.delete(srv); } });
  child.on('message', (m) => {
    if (!m || m.testReportPort !== nonce || m.pid !== child.pid) return; // only this exact child
    if (m.event === 'listening' && Number.isInteger(m.port) && m.port > 0) port = m.port;
    if (m.event === 'error') bindError = `${m.code || ''} ${m.message || ''}`.trim();
  });
  const srv = {
    child, nonce, pid: child.pid,
    get port() { return port; },
    get base() { return port === null ? null : `http://127.0.0.1:${port}`; },
    output: () => output, exited: () => exited, closed: () => closed, bindError: () => bindError,
    stop: async () => {
      if (exited) return;
      child.kill();
      for (let i = 0; i < 50 && !exited; i++) await sleep(100);
      if (exited) return;
      if (child.connected) child.disconnect(); // a responsive child ends itself when its channel closes; it stays tracked for the exit hook
      throw new Error(`API process ${child.pid} (port ${port}) is still running 5 s after it was killed`);
    },
  };
  live.add(srv);
  // a server somebody forgot to stop must not keep the test process alive (the exit hook above ends and reports it)
  child.unref(); child.stdout.unref(); child.stderr.unref(); child.channel.unref();
  return srv;
}

/**
 * 'up' when THIS child answers `pathname` with 200; 'exited' if it ends first; 'timeout' otherwise. `srv.foreign` is set when something else answered.
 */
async function waitReady(srv, { pathname = '/ready', attempts = 200, deadline = Infinity } = {}) {
  for (let i = 0; i < attempts && Date.now() < deadline; i++) {
    if (srv.exited()) return 'exited';
    if (srv.base) {
      try {
        const r = await fetch(`${srv.base}${pathname}`, { headers: { 'X-Test-Instance-Probe': '1' }, signal: AbortSignal.timeout(1500) });
        if (r.headers.get('x-test-instance') !== srv.nonce) srv.foreign = `the server on port ${srv.port} did not identify itself as process ${srv.pid}`;
        else if (r.status === 200) return srv.exited() ? 'exited' : 'up';
      } catch { /* not yet */ }
    }
    await sleep(300);
  }
  return srv.exited() ? 'exited' : 'timeout';
}

/** Ends a server that did not become ready and throws the startup error: reason, exit code, bind error and output. A failed stop is its `cause`. */
async function failStart(srv, state) {
  if (srv.exited()) for (let i = 0; i < 20 && !srv.closed(); i++) await sleep(50); // let the last output arrive
  const ended = srv.exited();
  let stopError;
  try { await srv.stop(); } catch (error) { stopError = error; }
  const facts = [ended ? `exit code ${ended.code}${ended.signal ? `, signal ${ended.signal}` : ''}` : `state ${state}, still running`, srv.port === null ? 'never listened' : `port ${srv.port}`, srv.bindError() && `bind error: ${srv.bindError()}`, srv.foreign, stopError && `and it could not be stopped: ${stopError.message}`].filter(Boolean);
  throw new Error(`API did not become ready (${facts.join('; ')}):\n${srv.output().slice(-OUTPUT_TAIL)}`, stopError ? { cause: stopError } : undefined);
}

async function startApi({ cwd = __dirname, jwt } = {}) {
  const srv = launchServer({ cwd, env: apiEnv({ jwt }) });
  const state = await waitReady(srv);
  if (state !== 'up') await failStart(srv, state);
  return srv;
}

/**
 * Authenticated caller: returns { status, body }. When the transport fails (e.g. ECONNRESET) the error names the request and carries the server's
 * last output; the original error is its `cause`. Nothing is retried, and headers, tokens and bodies are never included.
 */
const caller = (srv) => {
  let sequence = 0; let lastDone = null;
  return async (method, path, token, body) => {
    const n = ++sequence; const started = Date.now(); const idle = lastDone === null ? null : started - lastDone;
    try {
      const r = await fetch(srv.base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Mobile-Client': 'vansales-native', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
      let json = null; try { json = await r.json(); } catch { /* no body */ }
      return { status: r.status, body: json };
    } catch (error) {
      const cause = error && error.cause; const ended = srv.exited();
      error.message = `${error.message} [${method} ${path}, request #${n} of this caller, after ${Date.now() - started} ms, ${idle === null ? 'first request' : `${idle} ms since the previous response`}; ${(cause && cause.code) || 'no code'} ${(cause && cause.syscall) || ''}; server process ${srv.pid} ${ended ? `ended (exit code ${ended.code})` : 'running'}]\nserver output:\n${srv.output().slice(-OUTPUT_TAIL)}`;
      throw error;
    } finally { lastDone = Date.now(); }
  };
};
const login = async (call, email, password) => { const r = await call('POST', '/api/auth/login', null, { email, password }); if (r.status !== 200) throw new Error(`login failed ${r.status} ${JSON.stringify(r.body)}`); return r.body.token; };

module.exports = { startApi, launchServer, waitReady, failStart, apiEnv, caller, login, sleep };
