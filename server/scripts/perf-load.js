// M4 load probe (scratch perf DB only). N concurrent virtual users for D seconds; reports p50/p95/p99, throughput and error rate per scenario.
//   node scripts/perf-load.js <ids.json> [users=20] [seconds=20]       BASE=http://localhost:3002
const BASE = process.env.BASE || 'http://localhost:3002';
const ids = require(require('path').resolve(process.argv[2]));
const USERS = Number(process.argv[3] || 20);
const SECONDS = Number(process.argv[4] || 20);
const stamp = Date.now();

async function session() {
  const jar = {};
  const take = (r) => (r.headers.getSetCookie?.() || []).forEach((c) => { const [kv] = c.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); });
  const str = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
  const l = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'ui.admin@example.com', password: 'Admin#12345pw' }) });
  take(l); const c = await fetch(`${BASE}/api/auth/csrf`, { headers: { cookie: str() } }); take(c); const csrf = (await c.json()).csrfToken;
  return { cookie: str(), csrf };
}
const pct = (a, p) => a.length ? Math.round(a[Math.min(a.length - 1, Math.floor(a.length * p))]) : 0;

async function scenario(name, sessions, makeReq) {
  const lat = []; let errors = 0; let n = 0; const end = Date.now() + SECONDS * 1000; const errs = {};
  await Promise.all(sessions.map(async (s, u) => {
    let i = 0;
    while (Date.now() < end) {
      const { path, method = 'GET', body } = makeReq(u, i++);
      const t = process.hrtime.bigint();
      try {
        const r = await fetch(`${BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', cookie: s.cookie, 'X-CSRF-Token': s.csrf }, body: body ? JSON.stringify(body) : undefined });
        await r.text();
        const ms = Number(process.hrtime.bigint() - t) / 1e6;
        if (r.status >= 400) { errors++; errs[r.status] = (errs[r.status] || 0) + 1; } else lat.push(ms);
      } catch (e) { errors++; errs.net = (errs.net || 0) + 1; }
      n++;
    }
  }));
  lat.sort((a, b) => a - b);
  console.log(`${name.padEnd(34)} users=${sessions.length} req=${n} rps=${(n / SECONDS).toFixed(1)} p50=${pct(lat, 0.5)} p95=${pct(lat, 0.95)} p99=${pct(lat, 0.99)} max=${pct(lat, 1)} errors=${errors}${errors ? ' ' + JSON.stringify(errs) : ''}`);
}

(async () => {
  const one = await session(); const sessions = Array.from({ length: USERS }, () => one); // one login (the login limiter is 20/15 min/IP); virtual users share the session
  const pick = (arr, u, i) => arr[(u * 7 + i) % arr.length];
  await scenario('dashboard + reports mix', sessions, (u, i) => ({ path: ['/api/dashboard/stats', '/api/dashboard/activity', '/api/dashboard/fleet-status', '/api/reports/summary'][i % 4] }));
  await scenario('product / customer search', sessions, (u, i) => ({ path: i % 2 ? `/api/products?search=Perf%20Product%20${100 + ((u * 13 + i) % 9000)}` : `/api/customers?search=Perf%20Customer%20${100 + ((u * 17 + i) % 4000)}` }));
  await scenario('inventory search (stock by product)', sessions, (u, i) => ({ path: `/api/inventory/warehouse-stock?product_id=perf-p-${1 + ((u * 31 + i * 7) % 10000)}` }));
  await scenario('list pages (orders/invoices/colls)', sessions, (u, i) => ({ path: ['/api/orders?limit=50', '/api/invoices?limit=50', '/api/collections?limit=50'][i % 3] + `&page=${1 + (i % 20)}` }));
  await scenario('order submission (office orders)', sessions, (u, i) => {
    const p = pick(ids.products, u, i);
    return { path: '/api/orders', method: 'POST', body: { customer_id: pick(ids.customers, u, i), status: 'PENDING', order_type: 'OFFICE', clientRequestId: `load-${stamp}-${u}-${i}`, total_amount: p.price * 2, order_items: [{ product_id: p.id, quantity: 2, unit_price: p.price }] } };
  });
  await scenario('inventory integrity (diagnostic)', sessions.slice(0, 4), () => ({ path: '/api/inventory/integrity' }));
  await scenario('receivables reconcile (diagnostic)', sessions.slice(0, 4), () => ({ path: '/api/receivables/reconciliation' }));
})().catch((e) => { console.error(e); process.exit(1); });
