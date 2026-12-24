#!/usr/bin/env node
/**
 * Backfill orders.total_amount / total_discount_amount with the server definition (server/services/orderTotals.js).
 *
 * Before this change the stored total was whatever the client sent (the mobile app sent VAT-inclusive totals, the web office
 * screens pre-VAT ones), so dashboards that sum orders were approximate. Invoices, ledgers and receivables are unaffected:
 * they were always computed from the lines, and this script never touches them.
 *
 *   node scripts/recalculate-order-totals.js                       dry run: counts, sums, largest differences (no writes)
 *   node scripts/recalculate-order-totals.js --report out.json     dry run + every changed order written to out.json
 *   node scripts/recalculate-order-totals.js --apply --confirm-database=<name>   writes, in batches, one transaction per batch
 *
 * Safety: dry run is the default; --apply is refused unless --confirm-database names the database DATABASE_URL points at.
 * Take a verified backup first and rehearse on a restored copy (PRODUCTION_RELEASE_CHECKLIST.md, data gate). The run is
 * idempotent: a second run finds nothing to change. One audit-log entry summarises each applied run.
 */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name) => { const a = args.find((x) => x.startsWith(`--${name}=`)); if (a) return a.split('=').slice(1).join('='); const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : undefined; };

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const apply = flag('apply');
  const batchSize = Math.max(50, Math.min(Number(opt('batch')) || 500, 5000));
  const reportPath = opt('report');
  const dbName = new URL(process.env.DATABASE_URL).pathname.replace(/^\//, '');
  if (apply && opt('confirm-database') !== dbName) {
    throw new Error(`--apply needs --confirm-database=${dbName} (the database DATABASE_URL points at). Nothing was changed.`);
  }

  const { PrismaClient } = require('@prisma/client');
  const { computeOrderTotals } = require(path.join(__dirname, '..', 'server', 'services', 'orderTotals'));
  const prisma = new PrismaClient();
  const changed = [];
  let scanned = 0; let sumBefore = 0; let sumAfter = 0; let cursor;
  try {
    for (;;) {
      const orders = await prisma.order.findMany({
        take: batchSize, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}), orderBy: { id: 'asc' },
        select: { id: true, orderNumber: true, totalAmount: true, totalDiscountAmount: true, invoiceDiscount: true,
          orderItems: { select: { quantity: true, unitPrice: true, totalPrice: true, product: { select: { vatClass: true, vatPercentage: true } } } } },
      });
      if (!orders.length) break;
      cursor = orders[orders.length - 1].id;
      const updates = [];
      for (const o of orders) {
        scanned += 1;
        const t = computeOrderTotals(o.orderItems, o.invoiceDiscount);
        const before = Number(o.totalAmount); const beforeDisc = Number(o.totalDiscountAmount);
        sumBefore += before; sumAfter += t.totalAmount;
        if (Math.abs(before - t.totalAmount) >= 0.005 || Math.abs(beforeDisc - t.totalDiscountAmount) >= 0.005) {
          changed.push({ id: o.id, orderNumber: o.orderNumber, before, after: t.totalAmount, discountBefore: beforeDisc, discountAfter: t.totalDiscountAmount });
          updates.push({ id: o.id, totalAmount: t.totalAmount, totalDiscountAmount: t.totalDiscountAmount, before });
        }
      }
      if (apply && updates.length) {
        await prisma.$transaction(updates.map((u) => prisma.order.updateMany({
          // only if nobody changed the row since it was read
          where: { id: u.id, totalAmount: u.before },
          data: { totalAmount: u.totalAmount, totalDiscountAmount: u.totalDiscountAmount },
        })));
      }
    }
    const round = (n) => Math.round(n * 100) / 100;
    const summary = {
      database: dbName, mode: apply ? 'APPLY' : 'DRY_RUN', scanned, changed: changed.length,
      sumBefore: round(sumBefore), sumAfter: round(sumAfter),
      largestDifferences: [...changed].sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before)).slice(0, 10),
    };
    if (apply) {
      await prisma.auditLog.create({ data: { action: 'ORDER_TOTALS_RECALCULATED', entity: 'Order', entityId: 'backfill', diffJson: { scanned, changed: changed.length, sumBefore: summary.sumBefore, sumAfter: summary.sumAfter } } }).catch((e) => console.warn('audit entry not written:', e.message));
    }
    if (reportPath) fs.writeFileSync(reportPath, JSON.stringify({ ...summary, orders: changed }, null, 2));
    console.log(JSON.stringify(summary, null, 2));
    if (!apply) console.log('\nDry run only. Re-run with --apply --confirm-database=' + dbName + ' after a verified backup.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
