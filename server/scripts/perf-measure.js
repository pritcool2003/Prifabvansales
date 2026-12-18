// M4.8 latency probe. Usage: node scripts/perf-measure.js [label]   (API on :3001, scratch perf DB only)
// Logs in as the seeded admin and salesman, then times each endpoint N times (sequential) and prints min / p50 / max in ms.
const BASE = process.env.BASE || 'http://localhost:3001';
const N = Number(process.env.N || 5);

async function login(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const cookie = (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  if (!res.ok) throw new Error(`login ${email} ${res.status}`);
  return cookie;
}

async function time(cookie, path) {
  const ms = [];
  let status = 0; let bytes = 0;
  for (let i = 0; i < N; i++) {
    const t = process.hrtime.bigint();
    const res = await fetch(`${BASE}${path}`, { headers: { cookie } });
    const body = await res.text();
    ms.push(Number(process.hrtime.bigint() - t) / 1e6);
    status = res.status; bytes = body.length;
  }
  ms.sort((a, b) => a - b);
  return { path, status, kb: Math.round(bytes / 1024), min: Math.round(ms[0]), p50: Math.round(ms[Math.floor(N / 2)]), max: Math.round(ms[N - 1]) };
}

(async () => {
  const admin = await login('ui.admin@example.com', 'Admin#12345pw');
  const sales = await login('ui.sales@example.com', 'Test1234pw');
  const adminPaths = [
    '/api/dashboard/stats', '/api/dashboard/revenue-trend', '/api/dashboard/activity', '/api/dashboard/top-performers', '/api/dashboard/fleet-status',
    '/api/products?limit=50', '/api/products?search=Cola%20Perf&limit=50', '/api/products?search=PERF-P09999',
    '/api/customers?limit=50', '/api/customers?search=Perf%20Customer%204999', '/api/customers?search=PERF-C04999',
    '/api/orders?limit=50', '/api/invoices?limit=50', '/api/collections?limit=50',
    '/api/inventory/warehouse-stock', '/api/inventory/integrity', '/api/stock-ledger?limit=50',
    '/api/reports/summary', '/api/receivables/reconciliation',
  ];
  const salesPaths = ['/api/mobile/dashboard', '/api/mobile/customers', '/api/mobile/products', '/api/mobile/van-stock', '/api/mobile/orders', '/api/mobile/invoices', '/api/sync/bootstrap'];
  const rows = [];
  for (const p of adminPaths) rows.push(await time(admin, p));
  for (const p of salesPaths) rows.push(await time(sales, p));
  console.log(`label=${process.argv[2] || ''} N=${N}`);
  console.table(rows);
})().catch((e) => { console.error(e); process.exit(1); });
