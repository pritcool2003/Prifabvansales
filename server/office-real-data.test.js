/**
 * The office app shows only real figures (2026-12-26): sales come from invoices and credit notes, "working" from Day Start on the phone,
 * positions from the phone, every address a page calls exists, and nothing is scored against invented numbers. Run through scripts/run-tests.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const bcrypt = require('bcryptjs');
const db = require('./database');
const { startApi, caller, login } = require('./test-api');
const { seedDocumentSeries } = require('./scripts/seedDocumentSeries');
const figures = require('./services/salesFigures');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const compiled = (file) => ts.transpileModule(read(...file.split('/')), { compilerOptions: { module: 'commonjs', target: 'es2021', esModuleInterop: true } }).outputText;
const round2 = (n) => Math.round(n * 100) / 100;
let srv; let call; let admin; let field; let me; let order; let invoice;
const get = async (url, tok = admin) => { const r = await call('GET', url, tok); assert.equal(r.status, 200, `${url}: ${JSON.stringify(r.body).slice(0, 200)}`); return r.body; };

test.before(async () => {
  await db.initializeData();
  const log = console.log; console.log = () => {}; try { await seedDocumentSeries({ apply: true }); } finally { console.log = log; }
  await db.prisma.user.create({ data: { email: 'office-real@example.com', password: await bcrypt.hash('Office-real-Pw-2026!', 4), name: 'Office real', role: 'ADMIN' } });
  srv = await startApi(); call = caller(srv); admin = await login(call, 'office-real@example.com', 'Office-real-Pw-2026!');
  const d = (await call('POST', '/api/demo-data/load', admin, {})).body;
  const l = d.logins.find((x) => x.email.startsWith('salesman1'));
  field = await login(call, l.email, d.password); me = await db.prisma.user.findUnique({ where: { email: l.email } });
  order = await db.prisma.order.findFirst({ where: { salesmanId: me.id, invoices: { some: {} } }, include: { invoices: true } }); invoice = order.invoices[0];
  await db.prisma.shift.deleteMany({ where: { salesmanId: me.id } }); await db.prisma.locationLog.deleteMany({ where: { userId: me.id } });
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

test('every address the office pages call exists on the server', async () => {
  const text = (n) => (ts.isStringLiteralLike(n) ? n.text : ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((s) => `nope${s.literal.text}`).join('') : null);
  const urls = new Map();
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.tsx?$/.test(e.name)) scan(p); } };
  const scan = (p) => {
    const sf = ts.createSourceFile(p, fs.readFileSync(p, 'utf8'), ts.ScriptTarget.Latest, true, p.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    (function visit(n) {
      const t = (ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) ? text(n) : null;
      if (t && /^\/api\/[a-z]/.test(t) && !/nope\/nope$/.test(t)) urls.set(t.replace(/[?#].*$/, '').replace(/([a-z-])nope$/, '$1').replace(/\/$/, ''), path.relative(ROOT, p));
      ts.forEachChild(n, visit);
    })(sf);
  };
  for (const d of ['app', 'components', 'lib', 'contexts']) walk(path.join(ROOT, d));
  assert.ok(urls.size > 150, `${urls.size} addresses found`);
  const missing = [];
  for (const [url, file] of urls) {
    if (/\/auth\/|\/demo-data|\/retention\/run/.test(url)) continue; // these act on the whole database or the session
    let found = false;
    for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      const r = await call(m, url, null, m === 'GET' || m === 'DELETE' ? undefined : {}); // signed out: nothing can change
      if (!(r.status === 404 && r.body?.error === 'Route not found')) { found = true; break; }
    }
    if (!found) missing.push(`${url} (${file})`);
  }
  assert.deepEqual(missing, []);
});

test('dashboard, chart, leader board and analytics show the invoiced sales, less credit notes', async () => {
  const all = await db.prisma.invoice.findMany({ where: { deletedAt: null, status: { not: 'CANCELLED' } }, include: { order: true } });
  const notes = await db.prisma.creditNote.findMany({ where: { status: 'Approved' } });
  const net = round2(all.reduce((s, i) => s + Number(i.subtotal), 0) - notes.reduce((s, c) => s + Number(c.totalExVat), 0));
  assert.ok(net > 0);
  assert.equal((await get('/api/dashboard/stats')).totalRevenue, net);
  const trend = await get('/api/dashboard/revenue-trend'); const { start } = figures.uaeDay();
  assert.equal(trend.length, 7); assert.equal(trend[6].date, new Date(start.getTime() + 4 * 3600000).toISOString().slice(0, 10));
  const [m] = [figures.uaeMonth()]; const mine = round2(all.filter((i) => i.order.salesmanId === me.id && i.createdAt >= m.start && i.createdAt < m.end).reduce((s, i) => s + Number(i.subtotal), 0));
  await db.prisma.salesTarget.deleteMany({ where: { salesmanId: me.id } });
  const row = async (url) => (await get(url)).find((r) => r.id === me.id);
  assert.equal((await row('/api/dashboard/top-performers')).sales, mine); assert.equal((await row('/api/dashboard/top-performers')).target, null);
  const s = await row('/api/analytics/salesman-score'); assert.equal(s.sales, mine); assert.equal(s.targetPercent, null); assert.equal('score' in s, false);
  const [year, month] = m.key.split('-').map(Number);
  await db.prisma.salesTarget.create({ data: { salesmanId: me.id, targetPeriodMonth: month, targetPeriodYear: year, salesTargetAmount: mine * 4, collectionTargetAmount: 0 } });
  assert.equal((await row('/api/analytics/salesman-score')).targetPercent, 25); assert.equal((await row('/api/dashboard/top-performers')).progress, 25);
  assert.equal((await get('/api/analytics/my-score', field)).sales, mine, 'the phone shows the same figure');
});

test('trend: only finished months steer the line, real month names, and no line from too little data; ABC adds up', async () => {
  const none = await get('/api/analytics/forecast');
  assert.deepEqual(none.forecast, []); assert.ok(none.history[figures.uaeMonth().key] > 0);
  const kept = invoice.createdAt; const at = (back) => new Date(figures.uaeMonth(back).start.getTime() + 86400000);
  const others = await db.prisma.invoice.findMany({ where: { id: { not: invoice.id }, deletedAt: null }, take: 1 });
  await db.prisma.invoice.update({ where: { id: invoice.id }, data: { createdAt: at(2), subtotal: 100 } });
  await db.prisma.invoice.update({ where: { id: others[0].id }, data: { createdAt: at(1), subtotal: 300 } });
  const f = await get('/api/analytics/forecast');
  assert.deepEqual([f.history[figures.uaeMonth(2).key], f.history[figures.uaeMonth(1).key]], [100, 300]);
  assert.deepEqual(f.forecast, [{ month: figures.uaeMonth(-1).key, predicted: 700 }, { month: figures.uaeMonth(-2).key, predicted: 900 }, { month: figures.uaeMonth(-3).key, predicted: 1100 }]);
  await db.prisma.invoice.update({ where: { id: invoice.id }, data: { createdAt: kept, subtotal: invoice.subtotal } });
  await db.prisma.invoice.update({ where: { id: others[0].id }, data: { createdAt: others[0].createdAt, subtotal: others[0].subtotal } });
  const abc = await get('/api/analytics/abc'); const list = [...abc.details.A, ...abc.details.B, ...abc.details.C];
  assert.ok(abc.summary.A >= 1, 'the largest customer is an A customer'); assert.deepEqual(list.map((x) => x.revenue), [...list.map((x) => x.revenue)].sort((a, b) => b - a));
});

test('vans and tracking follow Day Start, the position the phone sends, and Day End', async () => {
  const live = async () => (await get('/api/tracking/live')).find((x) => x.id === me.id); const van = async () => (await get('/api/dashboard/fleet-status')).find((v) => v.salesmanEmail === me.email);
  const before = (await get('/api/dashboard/stats')).activeVans;
  assert.equal((await live()).status, 'OFFLINE');
  assert.equal((await call('POST', '/api/tracking/location', field, { latitude: 25.2, longitude: 55.3 })).body.stored, false, 'nothing is stored before the day starts');
  assert.equal((await call('POST', '/api/shifts/start', field, { startOdometer: 10 })).status, 201);
  assert.equal((await call('POST', '/api/tracking/location', field, { latitude: 25.21, longitude: 55.31, speed: 42.5, accuracy: 8, heading: null, timestamp: new Date().toISOString(), isOffline: false })).status, 200);
  assert.equal((await get('/api/dashboard/stats')).activeVans, before + 1);
  const l = await live(); assert.equal(l.status, 'ON_DUTY'); assert.equal(Number(l.lastLocation.latitude), 25.21); assert.equal(l.lastLocation.batteryLevel, null);
  const v = await van(); assert.deepEqual([v.status, v.latitude, v.speed], ['ON_DUTY', 25.21, 42.5]);
  assert.equal((await call('POST', '/api/shifts/end', field, { endOdometer: 20, cashCollected: 0 })).status, 200);
  assert.equal((await live()).status, 'OFF_DUTY'); assert.equal((await get('/api/dashboard/stats')).activeVans, before);
});

test('the phone sends its positions in order, keeps them without a connection, and only for the same person', async () => {
  const load = () => {
    const box = { v: null }; const sent = []; const state = { offline: false, account: 'a' }; const m = { exports: {} };
    new Function('exports', 'require', compiled('mobile-app/src/services/locationUpload.ts'))(m.exports, (id) => (id.startsWith('@react-native') ? { __esModule: true, default: { getItem: async () => box.v, setItem: async (_k, v) => { box.v = v; } } }
      : { apiClient: { getSessionAccountId: () => state.account, request: async (url, o) => { if (state.offline) throw new Error('Network error'); sent.push([url, JSON.parse(o.body)]); } } }));
    return { ...m.exports, sent, state, left: () => JSON.parse(box.v || '[]').length };
  };
  const p = load(); const loc = (n) => ({ coords: { latitude: n, longitude: 55, accuracy: 5, speed: 10, heading: -1 }, timestamp: Date.now() });
  await p.recordPositions([loc(1)]); assert.equal(p.sent[0][0], '/tracking/location'); assert.equal(p.sent[0][1].speed, 36); assert.equal(p.sent[0][1].heading, null); assert.equal('account' in p.sent[0][1], false); assert.equal(p.left(), 0);
  p.state.offline = true; await p.recordPositions([loc(2)]); await p.recordPositions([loc(3)]); assert.equal(p.left(), 2);
  p.state.account = null; p.state.offline = false; await p.sendPositions(); assert.equal(p.sent.length, 1, 'signed out: nothing leaves the phone');
  p.state.account = 'a'; await p.sendPositions(); assert.deepEqual(p.sent.map((x) => x[1].latitude), [1, 2, 3]); assert.equal(p.left(), 0);
  p.state.offline = true; await p.recordPositions([loc(4)]); p.state.offline = false; p.state.account = 'b'; await p.sendPositions(); assert.equal(p.sent.length, 3, "another person's positions are never sent");
  assert.match(read('mobile-app', 'src', 'services', 'device', 'adapters', 'ExpoLocationAdapter.ts'), /recordPositions\(data\.locations\)/);
  const plugin = JSON.parse(read('mobile-app', 'app.json')).expo.plugins.find((p) => p[0] === 'expo-location'); assert.equal(plugin[1].isAndroidForegroundServiceEnabled, true);
});

test('route order: never longer than the present one, same shops, same first shop', () => {
  const m = { exports: {} }; new Function('exports', 'require', compiled('lib/route-optimization.ts'))(m.exports, require); const { shortestOrder, routeKm, distanceKm } = m.exports;
  assert.ok(Math.abs(distanceKm({ latitude: 25, longitude: 55 }, { latitude: 26, longitude: 55 }) - 111.2) < 0.2);
  const line = [0, 3, 1, 4, 2].map((n) => ({ id: String(n), latitude: 25 + n / 100, longitude: 55 }));
  assert.deepEqual(shortestOrder(line).map((s) => s.id), ['0', '1', '2', '3', '4']);
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let n = 0; n < 20; n++) { const s = Array.from({ length: 25 }, (_, i) => ({ id: i, latitude: 25 + rnd() / 5, longitude: 55 + rnd() / 5 })); const r = shortestOrder(s); assert.equal(r[0].id, 0); assert.equal(new Set(r.map((x) => x.id)).size, 25); assert.ok(routeKm(r) <= routeKm(s)); }
});

test('no exchange rates, sample figures or invented scores in the office app', () => {
  assert.equal((read('lib', 'currency.ts').match(/rate:/g) || []).length, 0);
  const route = read('app', 'dashboard', 'route-optimization', 'page.tsx'); assert.doesNotMatch(route, /optimizationScore|estimatedFuelCost/); assert.doesNotMatch(read('lib', 'route-optimization.ts'), /mock|Math\.random|fuelCostPerKm/);
  assert.doesNotMatch(read('app', 'dashboard', 'analytics', 'page.tsx'), /\/100|Predictive AI/);
  assert.doesNotMatch(read('server', 'routes', 'loadBalancing.js'), /Math\.random/);
});
