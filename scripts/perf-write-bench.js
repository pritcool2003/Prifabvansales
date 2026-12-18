#!/usr/bin/env node
/**
 * Write-path benchmark (takeover). Scratch performance database ONLY (server/scripts/perf-seed.sql + the perf users).
 * Times offline order sync pushes (salesman, sequential and concurrent), incremental sync pulls and office collections.
 *   BASE=http://localhost:3091 node scripts/perf-write-bench.js
 */
const BASE = process.env.BASE || 'http://localhost:3001';
const H = { 'Content-Type': 'application/json', 'X-Mobile-Client': 'vansales-native' };
const login = async (email, password) => {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: H, body: JSON.stringify({ email, password }) });
  const b = await r.json(); if (!r.ok || !b.token) throw new Error(`login ${email} ${r.status}`); return b.token;
};
const call = async (token, method, path, body) => {
  const t = process.hrtime.bigint();
  const r = await fetch(`${BASE}${path}`, { method, headers: { ...H, Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { ms: Number(process.hrtime.bigint() - t) / 1e6, status: r.status, body: text ? JSON.parse(text) : null, bytes: text.length };
};
const stats = (label, xs, okCount) => {
  const s = xs.map((x) => x.ms).sort((a, b) => a - b); const q = (p) => Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]);
  return { label, n: xs.length, ok: okCount, p50: q(0.5), p95: q(0.95), max: Math.round(s[s.length - 1]) };
};
(async () => {
  const sales = await login('ui.sales@example.com', 'Test1234pw');
  const admin = await login('ui.admin@example.com', 'Admin#12345pw');
  const run = Date.now().toString(36);
  const customers = (await call(sales, 'GET', '/api/mobile/customers?limit=50')).body;
  const custList = (Array.isArray(customers) ? customers : customers.data || []).map((c) => c.id);
  const van = (await call(sales, 'GET', '/api/mobile/van-stock?limit=300')).body;
  const vanList = (Array.isArray(van) ? van : van.data || []).filter((v) => (v.quantity ?? v.qty ?? 0) >= 4);
  const priceOf = async (productId) => Number((await call(admin, 'GET', `/api/products/${productId}`)).body.price);
  const lines = [];
  for (const v of vanList.slice(0, 40)) lines.push({ product_id: v.productId || v.product_id || v.product?.id, price: await priceOf(v.productId || v.product_id || v.product?.id) });
  const order = (i) => {
    const l = lines[i % lines.length]; const id = `bench-${run}-${i}`;
    return { operations: [{ entity: 'orders', action: 'create', clientRequestId: id, payload: { customer_id: custList[i % custList.length], status: 'CONFIRMED', clientRequestId: id, total_amount: l.price, order_items: [{ product_id: l.product_id, quantity: 1, unit_price: l.price }] } }] };
  };
  const rows = [];
  const seq = []; for (let i = 0; i < 30; i++) seq.push(await call(sales, 'POST', '/api/sync/push', order(i)));
  rows.push(stats('sync push 1 order, sequential', seq, seq.filter((r) => r.body?.results?.[0]?.status === 'synced').length));
  const conc = await Promise.all(Array.from({ length: 10 }, (_, k) => call(sales, 'POST', '/api/sync/push', order(100 + k))));
  rows.push(stats('sync push 1 order, 10 concurrent', conc, conc.filter((r) => r.body?.results?.[0]?.status === 'synced').length));
  const replay = []; for (let i = 0; i < 10; i++) replay.push(await call(sales, 'POST', '/api/sync/push', order(i)));
  rows.push(stats('sync push replay (idempotent)', replay, replay.filter((r) => r.body?.results?.[0]?.replayed === true).length));
  const since = new Date(Date.now() - 60000).toISOString();
  const pulls = []; for (let i = 0; i < 7; i++) pulls.push(await call(sales, 'GET', `/api/sync/bootstrap?since=${encodeURIComponent(since)}`));
  const pr = stats('incremental sync pull (since 1 min)', pulls, pulls.filter((r) => r.status === 200).length); pr.kb = Math.round(pulls[0].bytes / 1024); rows.push(pr);
  let inv = []; for (let page = 1; page <= 5 && inv.filter((x) => ['OPEN', 'PARTIALLY_PAID'].includes(x.status)).length < 20; page++) { const b = (await call(admin, 'GET', `/api/invoices?limit=200&page=${page}`)).body; inv = inv.concat(Array.isArray(b) ? b : b.data || []); }
  const invList = (Array.isArray(inv) ? inv : inv.data || []).filter((x) => ['OPEN', 'PARTIALLY_PAID'].includes(x.status)).slice(0, 20);
  const cols = []; for (const x of invList) cols.push(await call(admin, 'POST', '/api/collections', { customer_id: x.order?.customerId || x.customerId || x.customer_id, invoice_id: x.id, method: 'CASH', amount: 1, clientRequestId: `bench-${run}-rc-${x.id}` }));
  rows.push(stats('office collection 1.00 against an open invoice', cols, cols.filter((r) => r.status === 201).length));
  console.table(rows);
})().catch((e) => { console.error(e); process.exit(1); });
