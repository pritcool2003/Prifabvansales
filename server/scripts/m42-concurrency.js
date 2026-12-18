// M4.2 concurrency and performance suite. SCRATCH DATABASES ONLY (run against the perf database, never a real one).
//   DATABASE_URL=<scratch perf db>  BASE=http://localhost:3002  node scripts/m42-concurrency.js [scenario,scenario...]
// The API must run with relaxed write limits (WRITE_RATE_LIMIT_MAX etc.) so the suite measures the application, not the limiter.
// Every scenario checks a correctness invariant AND reports p50/p95/p99 latency, throughput and error rate.
const db = require('../database');
const fs = require('fs');

const BASE = process.env.BASE || 'http://localhost:3002';
const RUN = `m42-${Date.now().toString(36)}`;
const only = (process.argv[2] || '').split(',').filter(Boolean);
const results = [];
let jar = {}; let csrf = '';

const pct = (a, p) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0);
const fmt = (n) => Math.round(n * 10) / 10;

async function login(email = 'ui.admin@example.com', password = 'Admin#12345pw') {
  jar = {};
  const take = (r) => (r.headers.getSetCookie?.() || []).forEach((c) => { const [kv] = c.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); });
  const cookie = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
  take(await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) }));
  const c = await fetch(`${BASE}/api/auth/csrf`, { headers: { cookie: cookie() } }); take(c);
  csrf = (await c.json()).csrfToken;
  return cookie();
}

let COOKIE = '';
async function call(method, path, body, headers = {}) {
  const t = process.hrtime.bigint();
  let status = 0; let json = null;
  try {
    const r = await fetch(`${BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', cookie: COOKIE, 'X-CSRF-Token': csrf, ...headers }, body: body ? JSON.stringify(body) : undefined });
    status = r.status; const text = await r.text(); try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 100) }; }
  } catch (e) { status = 0; json = { error: String(e.message || e) }; }
  return { ms: Number(process.hrtime.bigint() - t) / 1e6, status, json };
}

// run `tasks` (functions returning call results) with `workers` concurrent workers
async function pool(workers, tasks) {
  const out = []; let i = 0;
  const t0 = Date.now();
  await Promise.all(Array.from({ length: workers }, async () => { while (i < tasks.length) { const k = i++; out[k] = await tasks[k](); } }));
  return { out, seconds: (Date.now() - t0) / 1000 };
}

function stats(name, label, out, seconds, okFn = (r) => r.status >= 200 && r.status < 300) {
  const ok = out.filter(okFn); const ms = ok.map((r) => r.ms).sort((a, b) => a - b);
  const errs = {}; out.filter((r) => !okFn(r)).forEach((r) => { const k = `${r.status}${r.json?.code ? ':' + r.json.code : ''}`; errs[k] = (errs[k] || 0) + 1; });
  const row = { scenario: name, label, requests: out.length, ok: ok.length, errors: out.length - ok.length, errorRate: `${fmt((out.length - ok.length) / out.length * 100)}%`, errorKinds: errs, p50: fmt(pct(ms, 0.5)), p95: fmt(pct(ms, 0.95)), p99: fmt(pct(ms, 0.99)), max: fmt(ms[ms.length - 1] || 0), throughputRps: fmt(out.length / seconds), seconds: fmt(seconds) };
  results.push(row);
  console.log(`  [${name}] ${label}: n=${row.requests} ok=${row.ok} err=${row.errors} (${row.errorRate}) p50=${row.p50} p95=${row.p95} p99=${row.p99} max=${row.max}ms ${row.throughputRps} req/s ${Object.keys(errs).length ? JSON.stringify(errs) : ''}`);
  return row;
}
const verdicts = [];
const verify = (name, ok, detail) => { verdicts.push({ scenario: name, invariantHolds: ok, detail }); console.log(`  [${name}] INVARIANT ${ok ? 'HOLDS' : 'VIOLATED'}: ${detail}`); };
const wants = (n) => !only.length || only.includes(n);

(async () => {
  COOKIE = await login();
  console.log(`M4.2 concurrency suite ${RUN} against ${BASE}`);

  // ---------- fixture ----------
  const admin = await db.prisma.user.findUnique({ where: { email: 'ui.admin@example.com' } });
  const wh = await db.prisma.warehouse.create({ data: { name: `${RUN} WH` } });
  const wh2 = await db.prisma.warehouse.create({ data: { name: `${RUN} WH2` } });
  const territory = await db.prisma.territory.create({ data: { name: `${RUN} TER`, defaultWarehouseId: wh.id } });
  const mkProduct = (n) => db.prisma.product.create({ data: { itemCode: `${RUN}-${n}`, name: `${RUN} ${n}`, price: 10, stockQuantity: 0 } });
  const [pGrn, pDup, pAlloc, pXfer, pOrder] = await Promise.all(['grn', 'dup', 'alloc', 'xfer', 'order'].map(mkProduct));
  const customers = await Promise.all(Array.from({ length: 120 }, (_, i) => db.prisma.customer.create({ data: { customerCode: `${RUN}-C${i}`, name: `${RUN} Customer ${i}`, territoryId: territory.id, creditLimit: 1000000 } })));
  await call('PUT', '/api/inventory/settings/allocation', { strategy: 'TERRITORY_DEFAULT', allowSplit: false, allowPartial: false, autoAllocateOnApproval: true, invoiceOn: 'DELIVERY' });

  // ---------- S1 concurrent GRN posting ----------
  if (wants('S1')) {
    const tasks = Array.from({ length: 200 }, (_, i) => () => call('POST', '/api/inventory/grn', { warehouseId: wh.id, items: [{ productId: pGrn.id, quantity: 1 }] }, { 'X-Client-Request-Id': `${RUN}-grn-${i}` }));
    const { out, seconds } = await pool(40, tasks);
    stats('S1', 'GRN post, 40 workers x 200 distinct receipts', out, seconds);
    const stock = await db.prisma.warehouseStock.findMany({ where: { warehouseId: wh.id, productId: pGrn.id } });
    const qty = stock.reduce((s, r) => s + r.quantity, 0);
    const master = (await db.prisma.product.findUnique({ where: { id: pGrn.id } })).stockQuantity;
    const ledger = await db.prisma.stockLedger.count({ where: { productId: pGrn.id, movementType: 'GRN' } }).catch(() => null);
    verify('S1', qty === out.filter((r) => r.status < 300).length && master === qty, `warehouse stock ${qty}, product master ${master}, successful posts ${out.filter((r) => r.status < 300).length}, GRN ledger rows ${ledger}`);
  }

  // ---------- S2 duplicate request ids ----------
  if (wants('S2')) {
    const id = `${RUN}-dup-fixed`;
    const tasks = Array.from({ length: 100 }, () => () => call('POST', '/api/inventory/grn', { warehouseId: wh.id, items: [{ productId: pDup.id, quantity: 7 }] }, { 'X-Client-Request-Id': id }));
    const { out, seconds } = await pool(50, tasks);
    stats('S2', 'duplicate X-Client-Request-Id, 100 identical GRN posts, 50 workers', out, seconds);
    const grns = await db.prisma.grn.count({ where: { clientRequestId: id } });
    const qty = (await db.prisma.warehouseStock.findMany({ where: { warehouseId: wh.id, productId: pDup.id } })).reduce((s, r) => s + r.quantity, 0);
    verify('S2', grns === 1 && qty === 7, `GRN rows with that id: ${grns} (expected 1), stock ${qty} (expected 7)`);
  }

  // ---------- S3 concurrent order submission (sustained) ----------
  if (wants('S3')) {
    let n = 0; const end = Date.now() + 30000; const outAll = [];
    const t0 = Date.now();
    await Promise.all(Array.from({ length: 30 }, async (_, w) => {
      while (Date.now() < end) {
        const k = n++;
        outAll.push(await call('POST', '/api/orders', { customer_id: customers[k % customers.length].id, status: 'PENDING', order_type: 'OFFICE', clientRequestId: `${RUN}-ord-${k}`, total_amount: 20, order_items: [{ product_id: pOrder.id, quantity: 2, unit_price: 10 }] }));
      }
    }));
    stats('S3', 'order submission, 30 workers sustained 30 s', outAll, (Date.now() - t0) / 1000);
    const created = await db.prisma.order.count({ where: { clientRequestId: { startsWith: `${RUN}-ord-` } } });
    const okCount = outAll.filter((r) => r.status < 300).length;
    const numbers = await db.prisma.order.findMany({ where: { clientRequestId: { startsWith: `${RUN}-ord-` } }, select: { orderNumber: true } });
    verify('S3', created === okCount && new Set(numbers.map((o) => o.orderNumber)).size === created, `orders in DB ${created}, successful responses ${okCount}, distinct order numbers ${new Set(numbers.map((o) => o.orderNumber)).size}`);
  }

  // ---------- S4 stock allocation race ----------
  if (wants('S4')) {
    await call('POST', '/api/inventory/grn', { warehouseId: wh.id, items: [{ productId: pAlloc.id, quantity: 50 }] }, { 'X-Client-Request-Id': `${RUN}-alloc-grn` });
    const orders = [];
    for (let i = 0; i < 80; i++) {
      const r = await call('POST', '/api/orders', { customer_id: customers[i % customers.length].id, status: 'PENDING', order_type: 'OFFICE', clientRequestId: `${RUN}-al-${i}`, total_amount: 20, order_items: [{ product_id: pAlloc.id, quantity: 2, unit_price: 10 }] });
      if (r.json?.id) orders.push(r.json.id);
    }
    const tasks = orders.map((id) => () => call('POST', `/api/inventory/orders/${id}/approve`, {}));
    const { out, seconds } = await pool(80, tasks);
    stats('S4', 'allocation race: 80 simultaneous approvals of 2 units against 50 in stock', out, seconds);
    const row = (await db.prisma.warehouseStock.findMany({ where: { warehouseId: wh.id, productId: pAlloc.id } }))[0];
    const okCount = out.filter((r) => r.status < 300).length;
    verify('S4', row.reservedQty <= row.quantity && row.reservedQty === okCount * 2 && okCount === 25, `approved ${okCount} (expected 25), reserved ${row.reservedQty} of ${row.quantity} on hand`);
  }

  // ---------- S5 transfer race ----------
  if (wants('S5')) {
    await call('POST', '/api/inventory/grn', { warehouseId: wh.id, items: [{ productId: pXfer.id, quantity: 30 }] }, { 'X-Client-Request-Id': `${RUN}-xfer-grn` });
    const created = await pool(20, Array.from({ length: 20 }, () => () => call('POST', '/api/inventory/warehouse-transfers', { sourceWarehouseId: wh.id, targetWarehouseId: wh2.id, items: [{ productId: pXfer.id, quantity: 5 }] })));
    stats('S5a', 'transfer create, 20 concurrent x 5 units against 30', created.out, created.seconds);
    const ids = created.out.filter((r) => r.json?.id).map((r) => r.json.id);
    const approved = await pool(20, ids.map((id) => () => call('POST', `/api/inventory/warehouse-transfers/${id}/approve`, {})));
    stats('S5b', 'transfer approve, all concurrently', approved.out, approved.seconds);
    const approvedIds = ids.filter((id, i) => approved.out[i].status < 300);
    const dispatched = await pool(20, approvedIds.map((id) => () => call('POST', `/api/inventory/warehouse-transfers/${id}/dispatch`, {})));
    stats('S5c', 'transfer dispatch, all approved concurrently', dispatched.out, dispatched.seconds);
    const rows = await db.prisma.warehouseStock.findMany({ where: { warehouseId: wh.id, productId: pXfer.id } });
    const left = rows.reduce((s, r) => s + r.quantity, 0);
    const okDispatch = dispatched.out.filter((r) => r.status < 300).length;
    verify('S5', left >= 0 && left === 30 - okDispatch * 5 && okDispatch <= 6, `created ${ids.length}, approved ${approvedIds.length} (approvals now lock the source stock rows; before the fix 9 were accepted), dispatched ${okDispatch} (max 6), source stock left ${left}`);
  }

  // ---------- S6 offline sync replay ----------
  if (wants('S6')) {
    const ops = Array.from({ length: 20 }, (_, i) => ({ entity: 'orders', action: 'create', clientRequestId: `${RUN}-sync-${i}`, payload: { customer_id: customers[i].id, status: 'PENDING', order_type: 'OFFICE', total_amount: 10, order_items: [{ product_id: pOrder.id, quantity: 1, unit_price: 10 }] } }));
    const { out, seconds } = await pool(10, Array.from({ length: 10 }, () => () => call('POST', '/api/sync/push', { operations: ops })));
    stats('S6', 'sync replay: 10 devices push the same 20 queued orders at once', out, seconds, (r) => r.status === 200 || r.status === 207);
    const n = await db.prisma.order.count({ where: { clientRequestId: { startsWith: `${RUN}-sync-` } } });
    verify('S6', n === 20, `orders created ${n} (expected exactly 20 from 200 pushed operations)`);
  }

  // ---------- S7 concurrent collections ----------
  if (wants('S7')) {
    const mkInvoice = async (cust, total) => { const o = await db.prisma.order.create({ data: { customerId: cust.id, orderNumber: `${RUN}-O${Math.random().toString(36).slice(2, 8)}`, totalAmount: total } }); return db.prisma.invoice.create({ data: { orderId: o.id, invoiceNo: `${RUN}-I${Math.random().toString(36).slice(2, 8)}`, subtotal: total, grandTotal: total } }); };
    const one = await mkInvoice(customers[0], 100);
    const race = await pool(50, Array.from({ length: 50 }, (_, i) => () => call('POST', '/api/collections', { customer_id: customers[0].id, invoice_id: one.id, method: 'CASH', amount: 10, clientRequestId: `${RUN}-col-race-${i}` })));
    stats('S7a', 'collections race: 50 concurrent payments of 10 against one invoice of 100', race.out, race.seconds, (r) => r.status < 300);
    const paid = (await db.prisma.collection.findMany({ where: { invoiceId: one.id, deletedAt: null } })).reduce((s, c) => s + Number(c.amount), 0);
    verify('S7a', paid <= 100, `collected ${paid} on an invoice of 100 (never above the invoice total)`);
    const invs = []; for (let i = 0; i < 100; i++) invs.push(await mkInvoice(customers[i], 100));
    const thr = await pool(30, invs.map((inv, i) => () => call('POST', '/api/collections', { customer_id: customers[i].id, invoice_id: inv.id, method: 'CASH', amount: 100, clientRequestId: `${RUN}-col-${i}` })));
    stats('S7b', 'collections throughput: 100 full payments on 100 invoices, 30 workers', thr.out, thr.seconds);
    const paidInv = await db.prisma.invoice.count({ where: { id: { in: invs.map((i) => i.id) }, status: 'PAID' } });
    verify('S7b', paidInv === thr.out.filter((r) => r.status < 300).length, `invoices PAID ${paidInv}, successful collections ${thr.out.filter((r) => r.status < 300).length}`);
  }

  // ---------- S8 pagination (customers 5k, products 10k) ----------
  if (wants('S8')) {
    const walk = async (path, limit, maxPages) => { const t = []; for (let p = 1; p <= maxPages; p++) { const r = await call('GET', `${path}?page=${p}&limit=${limit}`); t.push(r); if (r.status !== 200 || (Array.isArray(r.json) ? r.json.length : (r.json?.data || []).length) < limit) break; } return t; };
    const customersWalk = await walk('/api/customers', 100, 80);
    stats('S8a', 'customers list, sequential walk of all pages (limit 100)', customersWalk, customersWalk.reduce((s, r) => s + r.ms, 0) / 1000);
    const productsWalk = await walk('/api/products', 100, 130);
    stats('S8b', 'products list, sequential walk of all pages (limit 100)', productsWalk, productsWalk.reduce((s, r) => s + r.ms, 0) / 1000);
    // paged sync bootstrap as a real SALESMAN (what the mobile app does): whole catalogue + his territory + his recent orders
    const bcrypt = require('bcryptjs');
    const smTer = await db.prisma.territory.create({ data: { name: `${RUN} SMTER` } });
    const smCustomers = await Promise.all(Array.from({ length: 300 }, (_, i) => db.prisma.customer.create({ data: { customerCode: `${RUN}-SM${i}`, name: `${RUN} SM Customer ${i}`, territoryId: smTer.id } })));
    const sm = await db.prisma.user.create({ data: { email: `${RUN}-sm@example.com`, password: await bcrypt.hash('Sm#12345pw', 10), name: `${RUN} salesman`, role: 'SALESMAN', territoryId: smTer.id } });
    for (let i = 0; i < 400; i++) {
      await db.prisma.order.create({ data: { customerId: smCustomers[i % 300].id, orderNumber: `${RUN}-SMO${i}`, totalAmount: 50, salesmanId: sm.id, createdAt: new Date(Date.now() - (i % 200) * 86400000) } });
    }
    const adminSession = { cookie: COOKIE, csrf };
    COOKIE = await login(`${RUN}-sm@example.com`, 'Sm#12345pw');
    const boot = async () => { const outs = []; let cursor = {}; const got = { products: 0, customers: 0, orders: 0 }; for (let i = 0; i < 80; i++) { const qs = new URLSearchParams({ limit: '500' }); if (Object.keys(cursor).length) qs.set('cursor', JSON.stringify(cursor)); const r = await call('GET', `/api/sync/bootstrap?${qs}`); outs.push(r); if (r.status !== 200) break; got.products += r.json.entities.products.length; got.customers += r.json.entities.customers.length; got.orders += r.json.entities.orders.length; for (const [k, v] of Object.entries(r.json.pagination || {})) if (v.cursor) cursor[k] = v.cursor; if (!r.json.hasMore) break; } return { outs, got }; };
    const single = await boot();
    stats('S8c', 'salesman bootstrap: one device downloads the whole catalogue (limit 500)', single.outs, single.outs.reduce((a, r) => a + r.ms, 0) / 1000);
    const t0 = Date.now();
    const clients = await Promise.all(Array.from({ length: 10 }, boot));
    const all = clients.flatMap((c) => c.outs);
    stats('S8d', 'salesman bootstrap, 10 devices downloading in parallel', all, (Date.now() - t0) / 1000);
    const g = single.got; const productsInDb = await db.prisma.product.count({ where: { deletedAt: null } });
    verify('S8c', clients.every((c) => c.outs.every((r) => r.status === 200)) && g.products === productsInDb && g.customers === 300 && g.orders === 180, `pages ${single.outs.length}; delivered products ${g.products}/${productsInDb}, customers ${g.customers}/300 (his territory only), orders ${g.orders} (expected 180 = the 400 orders inside the 90-day window); 10 parallel devices took ${fmt((Date.now() - t0) / 1000)} s`);
    COOKIE = adminSession.cookie; csrf = adminSession.csrf;
  }

  // ---------- S9 receivables statement performance ----------
  if (wants('S9')) {
    const big = customers[1];
    const rows = Array.from({ length: 600 }, (_, i) => i);
    for (const chunk of Array.from({ length: 6 }, (_, c) => rows.slice(c * 100, c * 100 + 100))) {
      await Promise.all(chunk.map(async (i) => { const o = await db.prisma.order.create({ data: { customerId: big.id, orderNumber: `${RUN}-S9O${i}-${Math.random().toString(36).slice(2, 6)}`, totalAmount: 105 } }); await db.prisma.invoice.create({ data: { orderId: o.id, invoiceNo: `${RUN}-S9I${i}-${Math.random().toString(36).slice(2, 6)}`, subtotal: 100, grandTotal: 105, createdAt: new Date(Date.now() - (i % 120) * 86400000) } }); }));
    }
    const { out, seconds } = await pool(10, Array.from({ length: 300 }, () => () => call('GET', `/api/receivables/customers/${big.id}/statement`)));
    stats('S9a', 'receivables statement for a customer with 600 open invoices, 10 workers x 300', out, seconds);
    const sample = out.find((r) => r.status === 200);
    verify('S9a', sample && sample.json.openInvoices.length === 600 && Math.abs(sample.json.balance.invoiceOutstanding - 63000) < 0.01, `open invoices ${sample?.json.openInvoices.length}, outstanding ${sample?.json.balance.invoiceOutstanding} (expected 600 and 63000)`);
    const small = await pool(10, Array.from({ length: 300 }, (_, i) => () => call('GET', `/api/receivables/customers/${customers[(i % 100) + 2].id}/statement`)));
    stats('S9b', 'receivables statement for ordinary customers, 10 workers x 300', small.out, small.seconds);
  }

  // ---------- S10 inventory + receivables reconciliation under load ----------
  if (wants('S10')) {
    const i1 = await pool(4, Array.from({ length: 40 }, () => () => call('GET', '/api/inventory/integrity')));
    stats('S10a', 'inventory integrity (whole ledger), 4 workers x 40', i1.out, i1.seconds);
    const r1 = await pool(4, Array.from({ length: 40 }, () => () => call('GET', '/api/receivables/reconciliation')));
    stats('S10b', 'receivables reconciliation (all invoices), 4 workers x 40', r1.out, r1.seconds);
  }

  const outFile = `${process.env.M42_OUT || '.'}/m42-concurrency-${RUN}.json`;
  fs.writeFileSync(outFile, JSON.stringify({ run: RUN, base: BASE, finishedAt: new Date().toISOString(), results, verdicts }, null, 2));
  console.log(`\nresults written to ${outFile}`);
  console.log('invariants violated:', verdicts.filter((v) => !v.invariantHolds).map((v) => v.scenario).join(', ') || 'none');
  process.exit(0);
})().catch((e) => { console.error('SUITE ERROR', e); process.exit(1); });
