/**
 * Route compliance and automatic field warnings (essential gaps from the competitor comparison, 2026-12-24).
 *  - Skip with reason: a salesman marks a planned outlet as not visited and says why (SalesWorx "unvisited outlet alert triggers").
 *  - Planned vs actual route for one salesman and one UAE day: the journey-plan stops in plan order, the visits in the order
 *    they happened, skips with reasons, unplanned visits, and the GPS trail (RoutePro "shows the actual journey").
 *  - Automatic warnings, raised as field alerts for supervisors (SalesWorx "credit hold warnings, target progress"):
 *      UNVISITED_OUTLET  planned outlet neither visited nor skipped (for today after the cut-off hour, and for earlier days)
 *      TARGET_LAG        monthly sales achievement behind the share of the month that has passed by more than the set margin
 *      LOW_VAN_STOCK     a product on the van at or below the set number of units (also pushed to the salesman's phone)
 *    Every warning has a fixed key (client_request_id), so a run can repeat without duplicates.
 */
const db = require('../database');
const auditService = require('./auditService');
const settingsService = require('./settingsService');
const fieldControl = require('./fieldControlService');

class FieldWarningsError extends Error {
  constructor(message, statusCode = 400, code = 'FIELD_WARNINGS_ERROR') { super(message); this.statusCode = statusCode; this.code = code; }
}

const UAE_OFFSET_MS = 4 * 3600 * 1000;
const DAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const SKIP_REASONS = Object.freeze({
  SHOP_CLOSED: 'Shop closed',
  NO_STOCK_NEEDED: 'No stock needed',
  OWNER_ABSENT: 'Buyer / owner not available',
  NO_TIME: 'Not enough time today',
  ROUTE_CHANGED: 'Route changed by supervisor',
  CUSTOMER_REFUSED: 'Customer refused visit',
  ACCESS_PROBLEM: 'Could not reach / park',
  OTHER: 'Other (note required)',
});

const uaeDate = (d = new Date()) => new Date(new Date(d).getTime() + UAE_OFFSET_MS).toISOString().slice(0, 10);
const uaeHour = (d = new Date()) => new Date(new Date(d).getTime() + UAE_OFFSET_MS).getUTCHours();
function dayRange(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw new FieldWarningsError('date must be YYYY-MM-DD', 400, 'INVALID_DATE');
  const start = new Date(`${date}T00:00:00+04:00`);
  if (Number.isNaN(start.getTime())) throw new FieldWarningsError('date must be YYYY-MM-DD', 400, 'INVALID_DATE');
  return { start, end: new Date(start.getTime() + 86400000), dayOfWeek: DAYS[new Date(`${date}T12:00:00Z`).getUTCDay()] };
}
const userIdOf = (u) => u?.userId || u?.id;

/** Journey-plan stops for one salesman on one UAE date, in plan order (one stop per customer, lowest sequence wins). */
async function plannedStops(salesmanId, date, prisma = db.prisma) {
  const { start, end, dayOfWeek } = dayRange(date);
  const plans = await prisma.beatPlan.findMany({
    where: { salesmanId, isActive: true, startDate: { lt: end }, OR: [{ endDate: null }, { endDate: { gte: start } }] },
    include: { items: { where: { dayOfWeek }, include: { customer: { select: { id: true, name: true, customerCode: true, latitude: true, longitude: true } } } } },
  });
  const byCustomer = new Map();
  for (const p of plans) {
    for (const it of p.items) {
      const prev = byCustomer.get(it.customerId);
      if (!prev || it.sequence < prev.sequence) byCustomer.set(it.customerId, { customerId: it.customerId, sequence: it.sequence, beatPlanId: p.id, beatPlanName: p.name, customer: it.customer });
    }
  }
  return [...byCustomer.values()].sort((a, b) => a.sequence - b.sequence || String(a.customer?.name).localeCompare(String(b.customer?.name)));
}

/* --------------------------------------------------------------- skips */

async function recordSkip(payload, user) {
  const salesmanId = userIdOf(user);
  if (user?.role !== 'SALESMAN') throw new FieldWarningsError('Only the salesman can skip his own planned outlets', 403, 'FORBIDDEN');
  const reasonCode = String(payload.reasonCode || payload.reason_code || '').toUpperCase();
  if (!SKIP_REASONS[reasonCode]) throw new FieldWarningsError(`reasonCode must be one of ${Object.keys(SKIP_REASONS).join(', ')}`, 400, 'INVALID_REASON');
  const note = String(payload.note || '').trim().slice(0, 500) || null;
  if (reasonCode === 'OTHER' && !note) throw new FieldWarningsError('A note is required when the reason is OTHER', 400, 'NOTE_REQUIRED');
  const customerId = String(payload.customerId || payload.customer_id || '');
  const visitDate = String(payload.visitDate || payload.visit_date || uaeDate());
  dayRange(visitDate);
  const today = uaeDate();
  if (visitDate > today || visitDate < uaeDate(Date.now() - 3 * 86400000)) throw new FieldWarningsError('visitDate must be today or one of the last 3 days', 400, 'INVALID_DATE');
  const clientRequestId = payload.clientRequestId || payload.client_request_id || null;
  if (clientRequestId) {
    const replay = await db.prisma.visitSkip.findUnique({ where: { clientRequestId } });
    if (replay) return { ...replay, replayed: true };
  }
  const stops = await plannedStops(salesmanId, visitDate);
  if (!stops.some((s) => s.customerId === customerId)) throw new FieldWarningsError('This customer is not on your journey plan for that day', 409, 'NOT_PLANNED');
  const { start, end } = dayRange(visitDate);
  const visited = await db.prisma.customerVisit.count({ where: { userId: salesmanId, customerId, checkInTime: { gte: start, lt: end } } });
  if (visited) throw new FieldWarningsError('This customer was already visited that day', 409, 'ALREADY_VISITED');
  const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const data = { clientRequestId, salesmanId, customerId, visitDate, reasonCode, note, latitude: num(payload.latitude), longitude: num(payload.longitude) };
  try {
    const row = await db.prisma.visitSkip.create({ data });
    await auditService.record({ actor: user, entity: 'VisitSkip', entityId: row.id, action: 'VISIT_SKIPPED', details: { customerId, visitDate, reasonCode } }).catch(() => undefined);
    return row;
  } catch (e) {
    if (e.code === 'P2002') {
      // one skip per salesman, customer and day: a second one updates the reason
      const existing = await db.prisma.visitSkip.findFirst({ where: { salesmanId, customerId, visitDate } });
      if (existing) return db.prisma.visitSkip.update({ where: { id: existing.id }, data: { reasonCode, note } });
      if (clientRequestId) return { ...(await db.prisma.visitSkip.findUnique({ where: { clientRequestId } })), replayed: true };
    }
    throw e;
  }
}

/* ------------------------------------------------------- planned vs actual */

const haversine = (a, b) => {
  const R = 6371000; const toR = (x) => (x * Math.PI) / 180;
  const dLat = toR(b.lat - a.lat); const dLng = toR(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
};
/** Length of the longest run of visits that keeps plan order (longest increasing subsequence of plan positions). */
function inOrderCount(positions) {
  const tails = [];
  for (const p of positions) {
    let lo = 0; let hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < p) lo = mid + 1; else hi = mid; }
    tails[lo] = p;
  }
  return tails.length;
}

async function routeCompliance(salesmanId, date) {
  const salesman = await db.prisma.user.findFirst({ where: { id: String(salesmanId || ''), role: 'SALESMAN' }, select: { id: true, name: true } });
  if (!salesman) throw new FieldWarningsError('Salesman not found', 404, 'SALESMAN_NOT_FOUND');
  const { start, end, dayOfWeek } = dayRange(date);
  const [stops, visits, skips, logs] = await Promise.all([
    plannedStops(salesman.id, date),
    db.prisma.customerVisit.findMany({ where: { userId: salesman.id, checkInTime: { gte: start, lt: end } }, orderBy: { checkInTime: 'asc' }, include: { customer: { select: { id: true, name: true, customerCode: true } } } }),
    db.prisma.visitSkip.findMany({ where: { salesmanId: salesman.id, visitDate: date } }),
    db.prisma.locationLog.findMany({ where: { userId: salesman.id, timestamp: { gte: start, lt: end } }, orderBy: { timestamp: 'asc' }, select: { latitude: true, longitude: true, timestamp: true } }),
  ]);
  const firstVisit = new Map();
  visits.forEach((v) => { if (!firstVisit.has(v.customerId)) firstVisit.set(v.customerId, v); });
  const actualOrder = [...firstVisit.values()].map((v) => v.customerId);
  const skipBy = new Map(skips.map((s) => [s.customerId, s]));
  const planPos = new Map(stops.map((s, i) => [s.customerId, i]));
  const isPast = date < uaeDate();
  const rows = stops.map((s, i) => {
    const v = firstVisit.get(s.customerId);
    const sk = skipBy.get(s.customerId);
    const status = v ? 'VISITED' : sk ? 'SKIPPED' : isPast ? 'MISSED' : 'PENDING';
    return {
      plannedPosition: i + 1, sequence: s.sequence, customerId: s.customerId, customerName: s.customer?.name || null, customerCode: s.customer?.customerCode || null,
      beatPlanName: s.beatPlanName, status,
      actualPosition: v ? actualOrder.indexOf(s.customerId) + 1 : null,
      checkInTime: v?.checkInTime || null, checkOutTime: v?.checkOutTime || null, durationMinutes: v?.duration ?? null,
      geofenceVerified: v ? Boolean(v.isGeofenceVerified) : null, mockedLocation: v ? Boolean(v.isMockedLocation) : null,
      skipReason: sk ? sk.reasonCode : null, skipReasonLabel: sk ? SKIP_REASONS[sk.reasonCode] || sk.reasonCode : null, skipNote: sk?.note || null,
      latitude: s.customer?.latitude === null || s.customer?.latitude === undefined ? null : Number(s.customer.latitude),
      longitude: s.customer?.longitude === null || s.customer?.longitude === undefined ? null : Number(s.customer.longitude),
    };
  });
  const unplanned = [...firstVisit.values()].filter((v) => !planPos.has(v.customerId)).map((v) => ({
    customerId: v.customerId, customerName: v.customer?.name || null, customerCode: v.customer?.customerCode || null,
    actualPosition: actualOrder.indexOf(v.customerId) + 1, checkInTime: v.checkInTime, geofenceVerified: Boolean(v.isGeofenceVerified),
  }));
  const visitedPlanned = actualOrder.filter((c) => planPos.has(c));
  const points = logs.map((l) => ({ lat: Number(l.latitude), lng: Number(l.longitude), at: l.timestamp }));
  let distance = 0;
  for (let i = 1; i < points.length; i += 1) distance += haversine(points[i - 1], points[i]);
  const step = Math.max(1, Math.ceil(points.length / 300));
  const planned = rows.length;
  const visited = rows.filter((r) => r.status === 'VISITED').length;
  return {
    date, dayOfWeek, salesman,
    summary: {
      planned, visited, skipped: rows.filter((r) => r.status === 'SKIPPED').length, missed: rows.filter((r) => r.status === 'MISSED').length,
      pending: rows.filter((r) => r.status === 'PENDING').length, unplannedVisits: unplanned.length,
      coveragePercent: planned ? Math.round((visited / planned) * 1000) / 10 : null,
      sequencePercent: visitedPlanned.length ? Math.round((inOrderCount(visitedPlanned.map((c) => planPos.get(c))) / visitedPlanned.length) * 1000) / 10 : null,
      gpsPoints: points.length, distanceKm: Math.round(distance / 100) / 10,
      firstGpsAt: points[0]?.at || null, lastGpsAt: points[points.length - 1]?.at || null,
    },
    stops: rows, unplanned,
    track: points.filter((_, i) => i % step === 0 || i === points.length - 1),
  };
}

/* ----------------------------------------------------- automatic warnings */

async function raiseUnvisited(date) {
  const salesmen = await db.prisma.user.findMany({ where: { role: 'SALESMAN', deletedAt: null }, select: { id: true } });
  let raised = 0;
  for (const s of salesmen) {
    const r = await routeCompliance(s.id, date).catch(() => null);
    if (!r) continue;
    for (const stop of r.stops.filter((x) => x.status === 'MISSED' || x.status === 'PENDING')) {
      await fieldControl.recordAlert({
        clientRequestId: `UNVISITED_OUTLET:${s.id}:${stop.customerId}:${date}`, type: 'UNVISITED_OUTLET', userId: s.id, customerId: stop.customerId,
        detail: `Planned on ${date} (${r.dayOfWeek}), stop ${stop.plannedPosition} of ${r.summary.planned}: not visited and no reason given`,
        occurredAt: new Date(Math.min(Date.now(), new Date(`${date}T23:59:59+04:00`).getTime())),
      });
      raised += 1;
    }
  }
  return raised;
}

async function raiseTargetLag(now, lagPercent) {
  const today = uaeDate(now);
  const [y, m, d] = today.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const expected = Math.round(((d - 1) / daysInMonth) * 1000) / 10; // share of the month fully passed
  if (expected < 20) return 0; // too early in the month to judge
  const targetService = require('./targetService');
  const targets = await db.prisma.salesTarget.findMany({ where: { targetPeriodMonth: m, targetPeriodYear: y }, include: targetService.targetInclude });
  const weekStart = uaeDate(new Date(`${today}T12:00:00Z`).getTime() - ((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7) * 86400000);
  let raised = 0;
  for (const t of targets) {
    if (!(Number(t.salesTargetAmount) > 0)) continue;
    const a = await targetService.achievementFor(t);
    const achieved = a.salesAchievementPercentage ?? 0;
    if (achieved + lagPercent >= expected) continue;
    await fieldControl.recordAlert({
      clientRequestId: `TARGET_LAG:${t.id}:${weekStart}`, type: 'TARGET_LAG', userId: t.salesmanId,
      detail: `Sales ${achieved}% of the ${m}/${y} target after ${expected}% of the month (${a.actualSales} of ${Number(t.salesTargetAmount)} AED excl. VAT)`,
      occurredAt: now,
    });
    raised += 1;
  }
  return raised;
}

async function raiseLowStock(now, lowStockUnits) {
  const date = uaeDate(now);
  const rows = await db.prisma.vanStock.groupBy({ by: ['salesmanId', 'productId'], _sum: { quantity: true } });
  const low = rows.filter((r) => Number(r._sum.quantity || 0) <= lowStockUnits);
  if (!low.length) return 0;
  const products = new Map((await db.prisma.product.findMany({ where: { id: { in: [...new Set(low.map((r) => r.productId))] } }, select: { id: true, name: true, status: true } })).map((p) => [p.id, p]));
  const users = new Map((await db.prisma.user.findMany({ where: { id: { in: [...new Set(low.map((r) => r.salesmanId))] }, role: 'SALESMAN', deletedAt: null }, select: { id: true, pushToken: true } })).map((u) => [u.id, u]));
  let raised = 0;
  const perSalesman = new Map();
  for (const r of low) {
    const p = products.get(r.productId); const u = users.get(r.salesmanId);
    if (!p || !u || (p.status && p.status !== 'active')) continue;
    const n = perSalesman.get(u.id) || 0;
    if (n >= 50) continue;
    perSalesman.set(u.id, n + 1);
    const qty = Number(r._sum.quantity || 0);
    const key = `LOW_VAN_STOCK:${u.id}:${p.id}:${date}`;
    const fresh = !(await db.prisma.fieldAlert.findUnique({ where: { clientRequestId: key }, select: { id: true } }));
    await fieldControl.recordAlert({ clientRequestId: key, type: 'LOW_VAN_STOCK', userId: u.id, detail: `${p.name}: ${qty} unit(s) left on the van (warning at ${lowStockUnits} or fewer)`, occurredAt: now });
    if (fresh) {
      raised += 1;
      if (u.pushToken) await require('./pushNotifications').notifyLowStock(u.pushToken, p.name, qty).catch(() => undefined);
    }
  }
  return raised;
}

/** One pass of all automatic warnings. Safe to repeat: each warning has a fixed key. */
async function runFieldWarnings({ now = new Date() } = {}) {
  const cfg = await settingsService.get('alerts.fieldWarnings');
  if (cfg.enabled === false) return { skipped: true };
  const today = uaeDate(now);
  const result = { unvisited: 0, targetLag: 0, lowStock: 0 };
  // earlier days are always complete; today only after the cut-off hour
  result.unvisited += await raiseUnvisited(uaeDate(now.getTime() - 86400000));
  if (uaeHour(now) >= Number(cfg.unvisitedAlertHour)) result.unvisited += await raiseUnvisited(today);
  result.targetLag = await raiseTargetLag(now, Number(cfg.targetLagPercent));
  result.lowStock = await raiseLowStock(now, Number(cfg.lowStockUnits));
  return result;
}

module.exports = { FieldWarningsError, SKIP_REASONS, uaeDate, plannedStops, recordSkip, routeCompliance, runFieldWarnings, inOrderCount };
