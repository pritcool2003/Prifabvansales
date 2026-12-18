/**
 * TEST-INFRA-RELIABILITY-1: the shared API starter (test-api.js) and its preload (test-report-port.js).
 * Run through scripts/run-tests.js. Most cases start small FIXTURE servers (temporary directories, removed afterwards) through the same starter;
 * the last ones start the real API. Waiting is bounded everywhere; no case retries.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const api = require('./test-api');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, what, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await cond()) return; await sleep(25); } assert.fail(`not reached within ${ms} ms: ${what}`); };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const accepts = (port) => new Promise((resolve) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); });
const listeners = new Set();
const listen = (server, port, host) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => { listeners.add(server); server.unref(); resolve(server.address().port); }); });
const close = (server) => new Promise((resolve) => { server.close(() => { listeners.delete(server); resolve(); }); if (server.closeAllConnections) server.closeAllConnections(); });
/** A bounded wait for a cleanup step that has no limit of its own. */
const bounded = (step, ms = 15000) => { let timer; return Promise.race([Promise.resolve().then(step), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`cleanup step not finished within ${ms} ms: ${step}`)), ms); })]).finally(() => clearTimeout(timer)); };
/**
 * Runs `body`, then every cleanup step in order, once each, also after an earlier step failed. A single failure is thrown as it is (body or cleanup);
 * several are thrown together, the body's first.
 */
async function withCleanup(body, ...steps) {
  const errors = [];
  for (const step of [body, ...steps]) { try { await step(); } catch (error) { errors.push(error); } }
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, errors.map((e) => (e && e.message) || String(e)).join('\nand cleanup failed: '));
}

const dirs = [];
/** A temporary directory with its own index.js (the starter runs `index.js` in the given cwd). */
function fixture(code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-test-api-')); dirs.push(dir);
  fs.writeFileSync(path.join(dir, 'index.js'), `const fs = require('fs'); const http = require('http'); const path = require('path');\n${code}\n`);
  return dir;
}
/** Answers every request with its own pid and the request headers it saw. */
const ANSWER = `const hits = []; const answer = (req, res) => { hits.push(req.url); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ pid: process.pid, url: req.url, headers: req.headers, hits })); };`;
const SERVER = `${ANSWER}\nhttp.createServer(answer).listen(process.env.PORT);`;
test.after(() => withCleanup(async () => {
  const forgotten = [...listeners];
  for (const server of forgotten) await bounded(() => close(server)).catch(() => {}); // what stays open is still in `listeners`
  if (forgotten.length) throw new Error(`${forgotten.length} test-created listener(s) had not been closed; still open now: ${listeners.size}`);
}, ...dirs.map((d) => () => fs.rmSync(d, { recursive: true, force: true }))));

test('TI-01 the port race: another process takes the announced port before the server binds it; the server still starts, on a port nobody else holds', { timeout: 60000 }, async () => {
  const dir = fixture(`${ANSWER}
fs.writeFileSync(path.join(__dirname, 'port.tmp'), String(process.env.PORT)); fs.renameSync(path.join(__dirname, 'port.tmp'), path.join(__dirname, 'port.txt'));
const t = setInterval(() => { if (fs.existsSync(path.join(__dirname, 'go'))) { clearInterval(t); http.createServer(answer).listen(process.env.PORT); } }, 20);`);
  const started = api.startApi({ cwd: dir }).then((srv) => ({ srv }), (error) => ({ error }));
  await until(() => fs.existsSync(path.join(dir, 'port.txt')), 'the server process announced the port it will bind');
  const announced = Number(fs.readFileSync(path.join(dir, 'port.txt'), 'utf8'));
  const blocker = net.createServer();
  await listen(blocker, announced, '::'); // the race: whoever can know the port can take it (port 0 means there is nothing to take)
  fs.writeFileSync(path.join(dir, 'go'), '1');
  const { srv, error } = await started;
  await withCleanup(async () => {
    assert.equal(error && error.message, undefined, 'the server started');
    assert.notEqual(srv.port, blocker.address().port, 'on its own port');
    assert.equal((await (await fetch(`${srv.base}/ready`)).json()).pid, srv.pid, 'answered by its own child');
  }, () => srv && bounded(() => srv.stop()), () => bounded(() => close(blocker)));
});

test('TI-02 a FOREIGN server on the expected port is never accepted as the test server', { timeout: 60000 }, async () => {
  const dir = fixture(`fs.writeFileSync(path.join(__dirname, 'port.tmp'), String(process.env.PORT)); fs.renameSync(path.join(__dirname, 'port.tmp'), path.join(__dirname, 'port.txt'));
setTimeout(() => process.exit(3), 4000); // this process never listens at all`);
  const started = api.startApi({ cwd: dir }).then((srv) => ({ srv }), (error) => ({ error }));
  await until(() => fs.existsSync(path.join(dir, 'port.txt')), 'the announced port');
  const foreign = http.createServer((req, res) => { res.end('{"status":"ready"}'); });
  await listen(foreign, Number(fs.readFileSync(path.join(dir, 'port.txt'), 'utf8')), '127.0.0.1');
  const { srv, error } = await started;
  await withCleanup(async () => {
    assert.equal(srv, undefined, 'the foreign server was not accepted');
    assert.match(error.message, /API did not become ready/); assert.match(error.message, /exit code 3/);
  }, () => srv && bounded(() => srv.stop()), () => bounded(() => close(foreign)));
});

test('TI-03 a port report that points at a foreign server is refused by the HTTP identity check (even with the right nonce and pid)', { timeout: 60000 }, async () => {
  const foreign = http.createServer((req, res) => { res.end('{"status":"ready"}'); });
  const port = await listen(foreign, 0, '127.0.0.1');
  const dir = fixture(`process.send({ testReportPort: process.env.TEST_REPORT_PORT_NONCE, pid: process.pid, event: 'listening', port: ${port} }); setTimeout(() => process.exit(4), 4000);`);
  await withCleanup(async () => { await assert.rejects(api.startApi({ cwd: dir }), (e) => /API did not become ready/.test(e.message) && /exit code 4/.test(e.message) && /did not identify itself/.test(e.message)); }, () => bounded(() => close(foreign)));
});

test('TI-04 a report with a wrong nonce or a wrong pid is ignored', { timeout: 60000 }, async () => {
  for (const forged of [`{ testReportPort: 'wrong', pid: process.pid, event: 'listening', port: 1 }`, `{ testReportPort: process.env.TEST_REPORT_PORT_NONCE, pid: 1, event: 'listening', port: 1 }`]) {
    const srv = api.launchServer({ cwd: fixture(`process.send(${forged}); setTimeout(() => process.exit(5), 1500);`), env: api.apiEnv() });
    await until(() => srv.exited(), 'the fixture exited');
    assert.equal(srv.port, null, forged); assert.equal(srv.exited().code, 5);
  }
});

test('TI-05 a startup failure exposes the actual error and the exit code (EADDRINUSE is neither hidden nor retried)', { timeout: 60000 }, async () => {
  const blocker = net.createServer(); const port = await listen(blocker, 0, '::');
  const dir = fixture(`fs.appendFileSync(path.join(__dirname, 'starts'), 'x'); http.createServer().listen(${port}, '::');`);
  await withCleanup(async () => {
    await assert.rejects(api.startApi({ cwd: dir }), (e) => /API did not become ready/.test(e.message) && /EADDRINUSE/.test(e.message) && /exit code 1/.test(e.message));
    assert.equal(fs.readFileSync(path.join(dir, 'starts'), 'utf8'), 'x', 'started exactly once: no retry');
  }, () => bounded(() => close(blocker)));
  const silent = net.createServer(); const taken = await listen(silent, 0, '::');
  await withCleanup(async () => { await assert.rejects(api.startApi({ cwd: fixture(`http.createServer().on('error', () => setTimeout(() => process.exit(8), 300)).listen(${taken}, '::');`) }), (e) => /bind error: EADDRINUSE/.test(e.message) && /exit code 8/.test(e.message)); }, () => bounded(() => close(silent)));
  await assert.rejects(api.startApi({ cwd: fixture(`console.error('FATAL: fixture initialisation failed'); process.exit(7);`) }), (e) => /FATAL: fixture initialisation failed/.test(e.message) && /exit code 7/.test(e.message));
});

test('TI-06 twenty simultaneous starts get twenty distinct ports and each one is answered by its own child', { timeout: 120000 }, async () => {
  const dir = fixture(SERVER);
  const settled = await Promise.allSettled(Array.from({ length: 20 }, () => api.startApi({ cwd: dir })));
  const servers = settled.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  await withCleanup(async () => {
    assert.deepEqual(settled.filter((r) => r.status === 'rejected').map((r) => r.reason.message.slice(0, 200)), []);
    assert.equal(new Set(servers.map((s) => s.port)).size, 20, 'distinct ports'); assert.equal(new Set(servers.map((s) => s.pid)).size, 20, 'distinct processes');
    const pids = await Promise.all(servers.map(async (s) => (await (await fetch(`${s.base}/who`)).json()).pid));
    assert.deepEqual(pids, servers.map((s) => s.pid), 'every answer comes from that starter\'s own child');
  }, () => bounded(() => Promise.all(servers.map((s) => s.stop()))));
  for (const s of servers) { assert.equal(alive(s.pid), false, `process ${s.pid} gone`); assert.equal(await accepts(s.port), false, `port ${s.port} closed`); }
});

test('TI-07 stop() verifies termination: process and listener are gone; a second stop() is harmless', { timeout: 60000 }, async () => {
  const srv = await api.startApi({ cwd: fixture(SERVER) });
  assert.equal(alive(srv.pid), true); assert.equal(await accepts(srv.port), true);
  await srv.stop();
  assert.equal(alive(srv.pid), false); assert.equal(await accepts(srv.port), false); assert.ok(srv.exited());
  await srv.stop();
});

test('TI-08 stop() reports failure when the child stays alive', { timeout: 60000 }, async () => {
  const srv = await api.startApi({ cwd: fixture(SERVER) });
  const realKill = srv.child.kill.bind(srv.child);
  srv.child.kill = () => true; // the kill has no effect
  srv.child.disconnect = () => {}; // and the process does not learn that its parent gave up
  await withCleanup(async () => { await assert.rejects(srv.stop(), (e) => e.message.includes(String(srv.pid)) && /still running/.test(e.message)); assert.equal(alive(srv.pid), true, 'it really was still alive'); }, async () => { realKill('SIGKILL'); await until(() => !alive(srv.pid), 'cleanup'); });
});

test('TI-16 stop() whose kill has no effect still reports failure, and the closed channel makes the responsive child end itself', { timeout: 60000 }, async () => {
  const srv = await api.startApi({ cwd: fixture(SERVER) });
  const realKill = srv.child.kill.bind(srv.child); srv.child.kill = () => true;
  await withCleanup(async () => { await assert.rejects(srv.stop(), /still running/); await until(() => srv.exited(), 'the exit event of the child that ended itself'); assert.equal(srv.exited().code, 86); }, () => { realKill('SIGKILL'); });
});

test('TI-09 a failed start whose child cannot be stopped reports BOTH errors, the startup error first', { timeout: 60000 }, async () => {
  const dir = fixture(`console.error('startup problem marker'); setInterval(() => {}, 1000);`);
  const srv = api.launchServer({ cwd: dir, env: api.apiEnv() });
  const realKill = srv.child.kill.bind(srv.child); srv.child.kill = () => true; srv.child.disconnect = () => {};
  await until(() => /startup problem marker/.test(srv.output()), 'fixture output');
  await withCleanup(async () => { await assert.rejects(api.failStart(srv, 'not ready'), (e) => /API did not become ready/.test(e.message) && /startup problem marker/.test(e.message) && /still running/.test(String(e.cause && e.cause.message))); }, async () => { realKill('SIGKILL'); await until(() => !alive(srv.pid), 'cleanup'); });
});

/** A separate "test process" that starts a fixture server through the starter; returns the server's pid and port. */
async function parentWithServer(after) {
  const dir = fixture(SERVER);
  const script = path.join(dir, 'parent.js');
  fs.writeFileSync(script, `require(${JSON.stringify(path.join(__dirname, 'test-api.js'))}).startApi({ cwd: ${JSON.stringify(dir)} }).then(async (s) => { const who = await (await fetch(s.base + '/who')).json(); console.log('SERVER ' + JSON.stringify({ pid: who.pid, port: s.port })); ${after} }, (e) => { console.error(e); process.exit(9); });`);
  const parent = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL || 'postgresql://x' } });
  let out = ''; parent.stdout.on('data', (d) => { out += d; }); parent.stderr.on('data', (d) => { out += d; });
  let parentExit = null; parent.on('exit', (code, signal) => { parentExit = { code, signal }; });
  try {
    await until(() => /SERVER \{.*\}/.test(out) || parentExit, 'the parent started its server', 30000);
    assert.match(out, /SERVER \{.*\}/, out.slice(-400));
  } catch (error) { parent.kill('SIGKILL'); throw error; } // do not leave it behind
  return { parent, exited: () => parentExit, out: () => out, ...JSON.parse(out.match(/SERVER (\{.*\})/)[1]) };
}
const gone = (p) => until(async () => !alive(p.pid) && !(await accepts(p.port)), `server ${p.pid} and its listener are gone`);
const sweep = (p) => { if (alive(p.pid)) process.kill(p.pid); if (!p.exited()) p.parent.kill('SIGKILL'); };

test('TI-17 a failed start ends its still-running child before it reports', { timeout: 60000 }, async () => {
  const srv = api.launchServer({ cwd: fixture(`setInterval(() => {}, 1000);`), env: api.apiEnv() });
  await withCleanup(async () => { await assert.rejects(api.failStart(srv, 'timeout'), (e) => /state timeout, still running/.test(e.message) && /never listened/.test(e.message) && e.cause === undefined); assert.equal(alive(srv.pid), false); assert.ok(srv.exited()); }, () => { srv.child.kill('SIGKILL'); });
});

test('TI-10 no orphan when the test process is killed', { timeout: 90000 }, async () => {
  const p = await parentWithServer('setInterval(() => {}, 1000);');
  await withCleanup(async () => { p.parent.kill('SIGKILL'); await gone(p); }, () => sweep(p));
});

test('TI-11 no orphan when setup fails after the start and the test process exits without stop()', { timeout: 90000 }, async () => {
  for (const after of ['process.exit(1);', 'throw new Error("setup failed after the start");']) {
    const p = await parentWithServer(after);
    await withCleanup(async () => { await until(() => p.exited(), 'the failing parent exited'); assert.notEqual(p.exited().code, 0); await gone(p); }, () => sweep(p));
  }
});

test('TI-15 a server nobody stops does not keep the test process alive: it is ended, the omission is reported and the process fails visibly', { timeout: 90000 }, async () => {
  const p = await parentWithServer(''); // finishes normally without stop()
  await withCleanup(async () => {
    await until(() => p.exited(), 'the test process ended by itself');
    assert.equal(p.exited().code, 1, 'and failed visibly'); await until(() => /was never stopped/.test(p.out()), 'the report'); assert.ok(p.out().includes(String(p.pid)));
    await gone(p);
  }, () => sweep(p));
});

test('TI-12 ECONNRESET diagnostics: the failing request is named, the original error is kept, server output is included; nothing is retried and connections are still reused', { timeout: 60000 }, async () => {
  const dir = fixture(`${ANSWER}\nlet resets = 0; http.createServer((req, res) => { if (req.url === '/reset') { resets += 1; console.log('server saw /reset ' + resets); req.socket.resetAndDestroy(); return; } if (req.url === '/resets') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ resets })); } answer(req, res); }).listen(process.env.PORT);`);
  const srv = await api.startApi({ cwd: dir });
  await withCleanup(async () => {
    const call = api.caller(srv);
    assert.match(String((await call('GET', '/first')).body.headers.connection), /keep-alive/i, 'connection reuse is unchanged');
    await assert.rejects(call('POST', '/reset', 'secret-token', { password: 'secret-body' }), (e) => {
      assert.match(e.message, /POST \/reset/); assert.match(e.message, /request #2/); assert.match(e.message, /ECONNRESET|UND_ERR_SOCKET/); assert.match(e.message, /server saw \/reset 1/);
      assert.doesNotMatch(e.message, /secret-token|secret-body/, 'no credentials or bodies in diagnostics');
      assert.equal(e.name, 'TypeError', 'same error type as before'); assert.match(e.message, /^fetch failed/); assert.ok(e.cause, 'the original error is the cause');
      return true;
    });
    assert.equal((await call('GET', '/resets')).body.resets, 1, 'the failing request was sent exactly once');
  }, () => bounded(() => srv.stop()));
});

test('TI-13 the real API: two simultaneous starts, distinct ports, each ready and identified as its own child; both gone after stop()', { timeout: 240000 }, async () => {
  const settled = await Promise.allSettled([api.startApi(), api.startApi()]);
  const servers = settled.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  await withCleanup(async () => {
    assert.deepEqual(settled.filter((r) => r.status === 'rejected').map((r) => r.reason.message.slice(0, 600)), []);
    assert.notEqual(servers[0].port, servers[1].port);
    for (const s of servers) {
      const r = await fetch(`${s.base}/ready`, { headers: { 'X-Test-Instance-Probe': '1' } });
      assert.equal(r.status, 200); assert.equal((await r.json()).status, 'ready'); assert.equal(r.headers.get('x-test-instance'), s.nonce, 'its own child');
      assert.equal((await fetch(`${s.base}/ready`)).headers.get('x-test-instance'), null, 'ordinary requests carry no extra header');
    }
  }, () => bounded(() => Promise.all(servers.map((s) => s.stop()))));
  for (const s of servers) { assert.equal(alive(s.pid), false); assert.equal(await accepts(s.port), false); }
});

test('TI-14 static: no probe-and-release port allocation remains, the server asks the OS for its port, and the preload does nothing outside the starter', () => {
  for (const f of fs.readdirSync(__dirname).filter((n) => n.endsWith('.js') && n !== 'test-api.test.js')) assert.doesNotMatch(fs.readFileSync(path.join(__dirname, f), 'utf8'), /freePort/, f);
  const helper = fs.readFileSync(path.join(__dirname, 'test-api.js'), 'utf8');
  assert.match(helper, /PORT: '0'/); assert.doesNotMatch(helper, /'?Connection'?: *'close'/i);
  const before = net.Server.prototype.emit;
  require('./test-report-port'); // in a process without the starter's nonce
  assert.equal(net.Server.prototype.emit, before, 'inert');
});
