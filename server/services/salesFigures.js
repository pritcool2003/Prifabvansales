/**
 * One definition of "sales" for the dashboard, the analytics page and the leader board (2026-12-26): invoiced amount excluding VAT, less
 * approved credit notes, by UAE date. It is the rule sales targets already use (targetService.achievementFor). Before, these screens
 * counted only orders marked DELIVERED, and van sales never get that status, so real sales showed as zero.
 */
const { Prisma } = require('@prisma/client');
const db = require('../database');

const UAE_OFFSET_MS = 4 * 3600 * 1000;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const local = (now) => new Date(now.getTime() + UAE_OFFSET_MS);
const uaeDay = (now = new Date()) => { const start = new Date(Date.parse(`${local(now).toISOString().slice(0, 10)}T00:00:00Z`) - UAE_OFFSET_MS); return { start, end: new Date(start.getTime() + 86400000) }; };
/** `back` months before the current UAE month: { key: '2026-12', start, end } */
const uaeMonth = (back = 0, now = new Date()) => {
  const l = local(now); const first = new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth() - back, 1));
  return { key: first.toISOString().slice(0, 7), start: new Date(first.getTime() - UAE_OFFSET_MS), end: new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1) - UAE_OFFSET_MS) };
};

const GROUPS = {
  day: [Prisma.sql`to_char(i.created_at + interval '4 hours', 'YYYY-MM-DD')`, Prisma.sql`to_char(cn.date + interval '4 hours', 'YYYY-MM-DD')`],
  month: [Prisma.sql`to_char(i.created_at + interval '4 hours', 'YYYY-MM')`, Prisma.sql`to_char(cn.date + interval '4 hours', 'YYYY-MM')`],
  salesman: [Prisma.sql`o.salesman_id`, Prisma.sql`o.salesman_id`],
  customer: [Prisma.sql`o.customer_id`, Prisma.sql`o.customer_id`],
  total: [Prisma.sql`'total'::text`, Prisma.sql`'total'::text`],
};

/** Map of group key to net sales. `by`: day | month | salesman | customer | total. */
async function netSales(by, { start, end, salesmanId } = {}) {
  const [inv, cr] = GROUPS[by];
  const own = salesmanId ? Prisma.sql`AND o.salesman_id = ${salesmanId}` : Prisma.empty;
  const range = (col) => (start ? Prisma.sql`AND ${col} >= ${start} AND ${col} < ${end}` : Prisma.empty);
  const rows = await db.prisma.$queryRaw`
    SELECT k, SUM(amount) AS amount FROM (
      SELECT ${inv} AS k, i.subtotal AS amount FROM invoices i JOIN orders o ON o.id = i.order_id
      WHERE i.deleted_at IS NULL AND i.status <> 'CANCELLED' ${range(Prisma.sql`i.created_at`)} ${own}
      UNION ALL
      SELECT ${cr} AS k, -cn.total_ex_vat AS amount FROM credit_notes cn JOIN invoices i ON i.id = cn.original_invoice_id JOIN orders o ON o.id = i.order_id
      WHERE cn.status = 'Approved' ${range(Prisma.sql`cn.date`)} ${own}
    ) x WHERE k IS NOT NULL GROUP BY k`;
  return new Map(rows.map((r) => [r.k, round2(r.amount)]));
}

/** This month per salesman: visits, orders, net sales, and the share of the target when the office has set one. */
async function salesmenThisMonth(now = new Date()) {
  const { key, start, end } = uaeMonth(0, now); const [year, month] = key.split('-').map(Number);
  const [users, sales, visits, orders, targets] = await Promise.all([
    db.prisma.user.findMany({ where: { role: 'SALESMAN', deletedAt: null }, select: { id: true, name: true } }),
    netSales('salesman', { start, end }),
    db.prisma.customerVisit.groupBy({ by: ['userId'], where: { checkInTime: { gte: start, lt: end } }, _count: { id: true } }),
    db.prisma.order.groupBy({ by: ['salesmanId'], where: { deletedAt: null, status: { not: 'CANCELLED' }, orderDate: { gte: start, lt: end } }, _count: { id: true } }),
    db.prisma.salesTarget.findMany({ where: { targetPeriodMonth: month, targetPeriodYear: year }, select: { salesmanId: true, salesTargetAmount: true } }),
  ]);
  const v = new Map(visits.map((x) => [x.userId, x._count.id])); const o = new Map(orders.map((x) => [x.salesmanId, x._count.id])); const t = new Map(targets.map((x) => [x.salesmanId, Number(x.salesTargetAmount)]));
  return users.map((u) => {
    const amount = sales.get(u.id) || 0; const target = t.get(u.id) || null;
    return { id: u.id, name: u.name, sales: amount, visits: v.get(u.id) || 0, orders: o.get(u.id) || 0, target, targetPercent: target ? Math.round((amount / target) * 1000) / 10 : null };
  }).sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name));
}

/** Who is working now, from Day Start / Day End on the phone: Map of salesman to { status: ON_DUTY | OFF_DUTY, since }. */
async function duty(now = new Date()) {
  const { start } = uaeDay(now);
  const shifts = await db.prisma.shift.findMany({ where: { OR: [{ status: 'ACTIVE' }, { startTime: { gte: start } }] }, orderBy: { startTime: 'asc' }, select: { salesmanId: true, status: true, startTime: true } });
  return new Map(shifts.map((s) => [s.salesmanId, { status: s.status === 'ACTIVE' ? 'ON_DUTY' : 'OFF_DUTY', since: s.startTime }]));
}

module.exports = { netSales, salesmenThisMonth, duty, uaeDay, uaeMonth };
