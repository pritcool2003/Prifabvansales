// Prints DB state for the browser workflow runs: node scripts/m4-verify.js <run>   (scratch DB only)
const db = require('../database');
const r = require('../services/receivables');
const L = require('../services/stockLedgerService');
(async () => {
  const run = process.argv[2];
  const p = await db.prisma.product.findMany({ where: { itemCode: { startsWith: run } }, orderBy: { itemCode: 'asc' } });
  const whs = await db.prisma.warehouse.findMany({ where: { name: { startsWith: run } } });
  const out = { products: {}, grns: [], audit: {} };
  for (const prod of p) {
    const ws = await db.prisma.warehouseStock.findMany({ where: { productId: prod.id } });
    const vs = await db.prisma.vanStock.findMany({ where: { productId: prod.id } });
    out.products[prod.itemCode.slice(-1)] = { master: prod.stockQuantity, wh: ws.map((w) => `${whs.find((x) => x.id === w.warehouseId)?.name.slice(run.length + 1) || w.warehouseId.slice(0, 4)}:${w.stockStatus}:${w.quantity}/r${w.reservedQty}`), van: vs.map((v) => v.quantity) };
  }
  const grns = await db.prisma.grn.findMany({ where: { warehouseId: { in: whs.map((w) => w.id) } }, include: { items: true }, orderBy: { createdAt: 'asc' } });
  out.grns = grns.map((g) => `${g.grnNumber || g.number || g.id.slice(0, 6)}:${g.items.map((i) => i.quantity).join('+')}`);
  const integ = await L.verifyInventoryIntegrity(db.prisma, {});
  out.integrity = { ok: integ.ok, driftTotal: integ.driftTotal };
  const audit = await db.prisma.auditLog.groupBy({ by: ['action'], _count: { action: true }, where: { ts: { gt: new Date(Date.now() - 3600000) } } });
  out.audit = Object.fromEntries(audit.map((a) => [a.action, a._count.action]));
  console.log(JSON.stringify(out));
  process.exit(0);
})();
