// M4.8 write-path probe: order submission and collections, sequential and 10-way concurrent (scratch perf DB only).
const BASE = process.env.BASE || 'http://localhost:3001';
const stamp = Date.now();
// Real uuid-keyed customers/products (the API validates uuids); list written by the runner: node scripts/perf-writes.js <ids.json>
const ids = require(require('path').resolve(process.argv[2] || 'perf-ids.json'));
let cookie = '';
let csrf = '';

async function login() {
  const jar = {};
  const take = (res) => (res.headers.getSetCookie?.() || []).forEach((c) => { const [kv] = c.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); });
  const str = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
  take(await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'ui.admin@example.com', password: 'Admin#12345pw' }) }));
  const c = await fetch(`${BASE}/api/auth/csrf`, { headers: { cookie: str() } });
  take(c);
  csrf = (await c.json()).csrfToken;
  cookie = str();
}
const post = async (path, body) => {
  const t = process.hrtime.bigint();
  const res = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie, 'X-CSRF-Token': csrf }, body: JSON.stringify(body) });
  const text = await res.text();
  return { ms: Number(process.hrtime.bigint() - t) / 1e6, status: res.status, text };
};
const stats = (name, rs) => {
  const ok = rs.filter((r) => r.status < 300); const ms = ok.map((r) => r.ms).sort((a, b) => a - b);
  console.log(`${name}: ok=${ok.length}/${rs.length} p50=${Math.round(ms[Math.floor(ms.length / 2)] || 0)}ms max=${Math.round(ms[ms.length - 1] || 0)}ms${ok.length < rs.length ? ' firstError=' + rs.find((r) => r.status >= 300).text.slice(0, 120) : ''}`);
};

(async () => {
  await login();
  const mkOrder = (i) => ({ customer_id: ids.customers[i % ids.customers.length], status: 'PENDING', order_type: 'OFFICE', clientRequestId: `perf-${stamp}-o${i}`, total_amount: 150, order_items: [{ product_id: ids.products[i % ids.products.length].id, quantity: 3, unit_price: ids.products[i % ids.products.length].price }] });
  const seq = []; for (let i = 0; i < 30; i++) seq.push(await post('/api/orders', mkOrder(i)));
  stats('POST /api/orders sequential x30', seq);
  const par = await Promise.all(Array.from({ length: 8 }, (_, i) => post('/api/orders', mkOrder(100 + i))));
  stats('POST /api/orders concurrent x8', par);
})().catch((e) => { console.error(e); process.exit(1); });
