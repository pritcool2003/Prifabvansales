// Counts SQL statements per request by diffing the API log's prisma:query lines. Usage: node scripts/perf-qcount.js <api.log>
const fs = require('fs');
const log = process.argv[2];
(async () => {
  const jar = {};
  const take = (r) => (r.headers.getSetCookie?.() || []).forEach((c) => { const [kv] = c.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); });
  const ck = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
  take(await fetch('http://localhost:3001/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'ui.admin@example.com', password: 'Admin#12345pw' }) }));
  const count = () => (fs.readFileSync(log, 'utf8').match(/prisma:query/g) || []).length;
  for (const p of ['/api/orders?limit=50', '/api/invoices?limit=50', '/api/collections?limit=50', '/api/customers?limit=50', '/api/products?limit=50', '/api/dashboard/stats', '/api/dashboard/activity', '/api/dashboard/fleet-status', '/api/stock-ledger?limit=50']) {
    const before = count(); const r = await fetch(`http://localhost:3001${p}`, { headers: { cookie: ck() } }); await r.text(); await new Promise((x) => setTimeout(x, 300));
    console.log(String(count() - before).padStart(4), 'queries', p);
  }
})();
