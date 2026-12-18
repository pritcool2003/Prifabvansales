// Cross-checks the SQL integrity check against an independent in-memory replay (the pre-M4 algorithm). Scratch DBs only.
const db = require('../database');
const ledger = require('../services/stockLedgerService');
(async () => {
  const t0 = Date.now();
  let sql = await ledger.verifyInventoryIntegrity(db.prisma, { limit: 5000 });
  for (let off = 5000; off < sql.driftTotal; off += 5000) sql.drift.push(...(await ledger.verifyInventoryIntegrity(db.prisma, { limit: 5000, offset: off })).drift);
  const tSql = Date.now() - t0;
  const t1 = Date.now();
  const entries = await db.prisma.stockLedger.findMany({ where: { OR: [{ fromLocation: { not: null } }, { toLocation: { not: null } }] }, select: { productId: true, batchKey: true, quantity: true, fromLocation: true, toLocation: true } });
  const replay = new Map();
  const add = (l, e, d) => { if (!l) return; const k = ledger.parseLocation(l).kind; if (k !== 'WH' && k !== 'VAN') return; const key = `${l}|${e.productId}|${e.batchKey}`; replay.set(key, (replay.get(key) || 0) + d); };
  for (const e of entries) { add(e.toLocation, e, e.quantity); add(e.fromLocation, e, -e.quantity); }
  const [wh, van] = await Promise.all([db.prisma.warehouseStock.findMany(), db.prisma.vanStock.findMany()]);
  const actual = new Map();
  for (const r of wh) actual.set(`${ledger.loc.wh(r.warehouseId, r.stockStatus)}|${r.productId}|${r.batchKey}`, r.quantity);
  for (const r of van) actual.set(`${ledger.loc.van(r.salesmanId)}|${r.productId}|${r.batchKey}`, r.quantity);
  let n = 0; const old = new Set();
  for (const key of new Set([...actual.keys(), ...replay.keys()])) if ((actual.get(key) || 0) !== (replay.get(key) || 0)) { n++; old.add(key); }
  const tOld = Date.now() - t1;
  const neu = new Set(sql.drift.map((d) => `${d.location}|${d.productId}|${d.batchKey}`));
  const same = n === sql.driftTotal && [...old].every((k) => neu.has(k)) && sql.drift.length === n;
  console.log(JSON.stringify({ oldDrift: n, sqlDrift: sql.driftTotal, identicalSets: same, checked: [entries.length, sql.checkedLedgerEntries], msSql: tSql, msOldInMemory: tOld, ok: sql.ok }));
  process.exit(0);
})();
