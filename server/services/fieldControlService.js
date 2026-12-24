/**
 * Field control (competitor coverage, 2026-12-24)
 *  - Exception approval codes: WINIT "geo-fencing and OTP-based approval for exceptions". A supervisor issues a 6-digit code
 *    for one salesman, one customer, one exception type (CREDIT_LIMIT with a maximum excess amount, or GEOFENCE) and one UAE
 *    calendar day. The code is an HMAC of those values under the salesman's approval key, so the phone can check a code offline
 *    (it holds only its own key). The server is the authority: work that relies on a code is accepted only if the matching
 *    issued record exists and is redeemed atomically (single use; a sync retry with the same reference is accepted again).
 *    A salesman who extracted his key could make codes his phone accepts, but the server rejects them and raises an alert.
 *  - Field alerts: fake GPS, check-in outside the geofence, geofence overrides and rejected codes, for supervisors (SalesWorx
 *    "mocked GPS detection, tamper-proof audit trails").
 *  - Messaging: supervisor <-> salesman threads and broadcasts (SalesWorx "Alerts & Messaging").
 */
const crypto = require('crypto');
const db = require('../database');
const auditService = require('./auditService');

class FieldControlError extends Error {
  constructor(message, statusCode = 400, code = 'FIELD_CONTROL_ERROR', details) { super(message); this.statusCode = statusCode; this.code = code; this.details = details; }
}

const MANAGERS = ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR'];
const APPROVAL_TYPES = ['CREDIT_LIMIT', 'GEOFENCE'];
const ALERT_TYPES = ['MOCK_LOCATION', 'OUTSIDE_GEOFENCE', 'GEOFENCE_OVERRIDE', 'APPROVAL_CODE_REJECTED', 'UNVISITED_OUTLET', 'TARGET_LAG', 'LOW_VAN_STOCK'];
const UAE_OFFSET_MS = 4 * 3600 * 1000;
const userIdOf = (u) => u?.userId || u?.id;

/* ------------------------------------------------------- approval codes */

function masterSecret() {
  const s = process.env.APPROVAL_CODE_SECRET || process.env.JWT_SECRET;
  if (!s) throw new FieldControlError('Approval codes are not configured', 503, 'APPROVALS_NOT_CONFIGURED');
  return s;
}
function approvalKey(salesmanId) {
  return crypto.createHmac('sha256', masterSecret()).update(`vansales-approval-key:${salesmanId}`).digest('hex');
}
const amountText = (v) => (v === null || v === undefined || v === '' ? '' : Number(v).toFixed(2));
/** Same algorithm as mobile-app/src/services/approvalCodes.ts. */
function computeCode(key, { type, customerId, maxAmount, validDate }) {
  const mac = crypto.createHmac('sha256', key).update(`${type}|${customerId}|${amountText(maxAmount)}|${validDate}`).digest();
  return String(mac.readUInt32BE(0) % 1000000).padStart(6, '0');
}
function uaeDate(d = new Date()) {
  return new Date(new Date(d).getTime() + UAE_OFFSET_MS).toISOString().slice(0, 10);
}

async function issueApproval(input, user) {
  const type = String(input.type || '').toUpperCase();
  if (!APPROVAL_TYPES.includes(type)) throw new FieldControlError(`type must be one of ${APPROVAL_TYPES.join(', ')}`, 400, 'INVALID_TYPE');
  const salesman = await db.prisma.user.findFirst({ where: { id: String(input.salesmanId || ''), role: 'SALESMAN', deletedAt: null } });
  if (!salesman) throw new FieldControlError('Salesman not found', 404, 'SALESMAN_NOT_FOUND');
  const customer = await db.prisma.customer.findFirst({ where: { id: String(input.customerId || ''), deletedAt: null }, select: { id: true, name: true } });
  if (!customer) throw new FieldControlError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  let maxAmount = null;
  if (type === 'CREDIT_LIMIT') {
    maxAmount = Number(input.maxAmount);
    if (!Number.isFinite(maxAmount) || maxAmount <= 0 || maxAmount > 10000000) throw new FieldControlError('maxAmount (the allowed excess over the credit limit) must be positive', 400, 'INVALID_AMOUNT');
    maxAmount = Math.round(maxAmount * 100) / 100;
  }
  const today = uaeDate();
  const validDate = input.validDate ? String(input.validDate) : today;
  const maxDate = uaeDate(Date.now() + 7 * 86400000);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validDate) || validDate < today || validDate > maxDate) throw new FieldControlError('validDate must be today or within the next 7 days (UAE date)', 400, 'INVALID_DATE');
  const code = computeCode(approvalKey(salesman.id), { type, customerId: customer.id, maxAmount, validDate });
  // identical details give an identical code; an unused approval with the same details is returned instead of a second one,
  // so every code stays single-use
  const existing = await db.prisma.exceptionApproval.findFirst({ where: { type, salesmanId: salesman.id, customerId: customer.id, validDate, code, status: 'ISSUED' } });
  if (existing) return { ...existing, existing: true, customerName: customer.name, salesmanName: salesman.name };
  return db.prisma.$transaction(async (tx) => {
    const approval = await tx.exceptionApproval.create({ data: { type, code, salesmanId: salesman.id, customerId: customer.id, maxAmount, validDate, reason: String(input.reason || '').trim().slice(0, 500) || null, issuedById: userIdOf(user) } });
    await auditService.record({ prisma: tx, actor: user, entity: 'ExceptionApproval', entityId: approval.id, action: 'EXCEPTION_APPROVAL_ISSUED', details: { type, salesmanId: salesman.id, customerId: customer.id, maxAmount, validDate } });
    return { ...approval, customerName: customer.name, salesmanName: salesman.name };
  });
}

async function revokeApproval(id, user) {
  const r = await db.prisma.exceptionApproval.updateMany({ where: { id, status: 'ISSUED' }, data: { status: 'REVOKED' } });
  if (!r.count) throw new FieldControlError('Only an unused approval can be revoked', 409, 'NOT_REVOCABLE');
  await auditService.record({ actor: user, entity: 'ExceptionApproval', entityId: id, action: 'EXCEPTION_APPROVAL_REVOKED' });
  return db.prisma.exceptionApproval.findUnique({ where: { id } });
}

/**
 * Redeems a code for one piece of work. Returns the approval, or throws APPROVAL_INVALID (and records an alert).
 * `ref` identifies the work (clientRequestId); the same ref may redeem the same approval again (sync retries).
 */
async function redeemApproval({ type, salesmanId, customerId, code, amountNeeded = 0, onDate, ref }, tx = db.prisma) {
  const clean = String(code || '').replace(/\D/g, '');
  const date = uaeDate(onDate || new Date());
  const reject = async (why) => {
    await recordAlert({ type: 'APPROVAL_CODE_REJECTED', userId: salesmanId, customerId, detail: `${type}: ${why}`, occurredAt: onDate || new Date() }).catch(() => undefined);
    throw new FieldControlError(`Approval code not accepted: ${why}`, 409, 'APPROVAL_INVALID', { type, reason: why });
  };
  if (!/^\d{6}$/.test(clean)) return reject('the code must have 6 digits');
  const candidates = await tx.exceptionApproval.findMany({ where: { type, salesmanId, customerId, code: clean }, orderBy: { createdAt: 'desc' } });
  const replay = candidates.find((a) => a.status === 'REDEEMED' && ref && a.redeemedRef === ref);
  if (replay) return replay;
  const usable = candidates.find((a) => a.status === 'ISSUED');
  if (!usable) return reject(candidates.length ? 'the code was already used or revoked' : 'no such approval was issued');
  if (usable.validDate !== date) return reject(`the code is valid on ${usable.validDate}, not ${date}`);
  if (type === 'CREDIT_LIMIT' && Number(amountNeeded) > Number(usable.maxAmount) + 0.004) return reject(`the excess ${Number(amountNeeded).toFixed(2)} is above the approved ${Number(usable.maxAmount).toFixed(2)}`);
  const claimed = await tx.exceptionApproval.updateMany({ where: { id: usable.id, status: 'ISSUED' }, data: { status: 'REDEEMED', redeemedAt: new Date(), redeemedRef: ref || null } });
  if (!claimed.count) return reject('the code was just used by another request');
  await auditService.record({ prisma: tx, actor: { userId: salesmanId, role: 'SALESMAN' }, entity: 'ExceptionApproval', entityId: usable.id, action: 'EXCEPTION_APPROVAL_REDEEMED', details: { type, ref, amountNeeded } });
  return { ...usable, status: 'REDEEMED' };
}

/* ---------------------------------------------------------- field alerts */

async function recordAlert(a) {
  if (!ALERT_TYPES.includes(a.type)) throw new FieldControlError('Invalid alert type', 400, 'INVALID_ALERT_TYPE');
  const data = {
    clientRequestId: a.clientRequestId || null, type: a.type, userId: a.userId, customerId: a.customerId || null,
    latitude: Number.isFinite(Number(a.latitude)) && a.latitude !== null && a.latitude !== undefined ? Number(a.latitude) : null,
    longitude: Number.isFinite(Number(a.longitude)) && a.longitude !== null && a.longitude !== undefined ? Number(a.longitude) : null,
    distanceMeters: Number.isFinite(Number(a.distanceMeters)) && a.distanceMeters !== null && a.distanceMeters !== undefined ? Math.round(Number(a.distanceMeters)) : null,
    detail: a.detail ? String(a.detail).slice(0, 500) : null,
    occurredAt: a.occurredAt ? new Date(a.occurredAt) : new Date(),
  };
  if (Number.isNaN(data.occurredAt.getTime()) || data.occurredAt.getTime() > Date.now() + 600000) data.occurredAt = new Date();
  try {
    return await db.prisma.fieldAlert.create({ data });
  } catch (e) {
    if (e.code === 'P2002' && data.clientRequestId) return db.prisma.fieldAlert.findUnique({ where: { clientRequestId: data.clientRequestId } });
    throw e;
  }
}

/** Device-reported alert (blocked check-in because of fake GPS or distance). Only the salesman's own, for his customers. */
async function reportAlert(payload, user) {
  const type = String(payload.type || '').toUpperCase();
  if (!['MOCK_LOCATION', 'OUTSIDE_GEOFENCE'].includes(type)) throw new FieldControlError('type must be MOCK_LOCATION or OUTSIDE_GEOFENCE', 400, 'INVALID_ALERT_TYPE');
  let customerId = payload.customerId || null;
  if (customerId) {
    const exists = await db.prisma.customer.findFirst({ where: { id: customerId, deletedAt: null }, select: { id: true } });
    if (!exists) customerId = null;
  }
  return recordAlert({ ...payload, type, customerId, userId: userIdOf(user) });
}

function distanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000; const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1); const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Geofence and fake-GPS evaluation for a visit (online check-in and synced offline visits use the same rules).
 * Returns { isGeofenceVerified, distanceFromStore, approval } or throws (online only) with code MOCK_LOCATION / OUTSIDE_GEOFENCE.
 * Offline visits are records of the past: they are stored, unverified, with an alert instead of being rejected.
 */
async function evaluateVisitLocation({ user, customerId, latitude, longitude, isMocked, approvalCode, occurredAt, ref, mode }) {
  const salesmanId = userIdOf(user);
  if (isMocked) {
    await recordAlert({ type: 'MOCK_LOCATION', userId: salesmanId, customerId, latitude, longitude, occurredAt, detail: mode === 'online' ? 'Check-in refused' : 'Offline visit flagged' });
    if (mode === 'online') throw new FieldControlError('Fake GPS location detected; check-in refused and reported to your supervisor', 400, 'MOCK_LOCATION');
  }
  const customer = await db.prisma.customer.findFirst({ where: { id: customerId, deletedAt: null }, select: { latitude: true, longitude: true, geofenceRadius: true } });
  if (!customer) throw new FieldControlError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  if (customer.latitude === null || customer.longitude === null || !Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude))) {
    return { isGeofenceVerified: false, distanceFromStore: null, approval: null };
  }
  const distance = distanceMeters(Number(latitude), Number(longitude), Number(customer.latitude), Number(customer.longitude));
  const radius = customer.geofenceRadius || 100;
  if (distance <= radius && !isMocked) return { isGeofenceVerified: true, distanceFromStore: distance, approval: null };
  if (distance <= radius) return { isGeofenceVerified: false, distanceFromStore: distance, approval: null };
  if (approvalCode && user?.role === 'SALESMAN') {
    const approval = await redeemApproval({ type: 'GEOFENCE', salesmanId, customerId, code: approvalCode, onDate: occurredAt, ref });
    await recordAlert({ type: 'GEOFENCE_OVERRIDE', userId: salesmanId, customerId, latitude, longitude, distanceMeters: distance, occurredAt, detail: `Approved by code (${Math.round(distance)}m from store, radius ${radius}m)` });
    return { isGeofenceVerified: false, distanceFromStore: distance, approval };
  }
  await recordAlert({ type: 'OUTSIDE_GEOFENCE', userId: salesmanId, customerId, latitude, longitude, distanceMeters: distance, occurredAt, detail: mode === 'online' ? `Check-in refused (${Math.round(distance)}m, radius ${radius}m)` : `Offline visit outside the geofence (${Math.round(distance)}m, radius ${radius}m)` });
  if (mode === 'online') {
    throw new FieldControlError(`Outside geofence. Distance ${Math.round(distance)}m exceeds ${radius}m radius`, 400, 'OUTSIDE_GEOFENCE', { distanceFromStore: distance, geofenceRadius: radius, isGeofenceVerified: false });
  }
  return { isGeofenceVerified: false, distanceFromStore: distance, approval: null };
}

/* -------------------------------------------------------------- messages */

const MAX_BODY = 2000;

async function sendMessage(input, user) {
  const me = userIdOf(user);
  const body = String(input.body || '').trim();
  if (!body || body.length > MAX_BODY) throw new FieldControlError(`Message text is required (max ${MAX_BODY} characters)`, 400, 'INVALID_BODY');
  const priority = String(input.priority || 'NORMAL').toUpperCase();
  if (!['NORMAL', 'URGENT'].includes(priority)) throw new FieldControlError('priority must be NORMAL or URGENT', 400, 'INVALID_PRIORITY');
  const clientRequestId = input.clientRequestId ? String(input.clientRequestId) : null;
  if (clientRequestId) {
    const existing = await db.prisma.message.findUnique({ where: { clientRequestId } });
    if (existing) return { ...existing, replayed: true };
  }
  let recipientId = input.recipientId ? String(input.recipientId) : null;
  let broadcastRole = input.broadcastRole ? String(input.broadcastRole).toUpperCase() : null;
  let threadId = input.threadId ? String(input.threadId) : null;
  const isManager = MANAGERS.includes(user?.role);

  if (threadId) {
    const root = await db.prisma.message.findUnique({ where: { id: threadId } });
    if (!root || root.threadId) throw new FieldControlError('Conversation not found', 404, 'THREAD_NOT_FOUND');
    const inAudience = root.senderId === me || root.recipientId === me || (root.recipientId === null && (root.broadcastRole === 'ALL' || root.broadcastRole === user?.role));
    if (!inAudience && !isManager) throw new FieldControlError('Conversation not found', 404, 'THREAD_NOT_FOUND');
    // a reply goes to the other party of the conversation; a reply to a broadcast goes back to its sender
    recipientId = root.senderId === me ? (root.recipientId || null) : root.senderId;
    broadcastRole = recipientId ? null : root.broadcastRole;
    if (!isManager && !recipientId) throw new FieldControlError('Only supervisors can post to a broadcast', 403, 'BROADCAST_NOT_ALLOWED');
  } else if (broadcastRole) {
    if (!isManager) throw new FieldControlError('Only supervisors can broadcast', 403, 'BROADCAST_NOT_ALLOWED');
    if (!['SALESMAN', 'ALL'].includes(broadcastRole)) throw new FieldControlError('broadcastRole must be SALESMAN or ALL', 400, 'INVALID_AUDIENCE');
    recipientId = null;
  } else {
    if (!recipientId) throw new FieldControlError('Choose a recipient or a broadcast audience', 400, 'RECIPIENT_REQUIRED');
    const recipient = await db.prisma.user.findFirst({ where: { id: recipientId, deletedAt: null }, select: { id: true, role: true } });
    if (!recipient || recipient.id === me) throw new FieldControlError('Recipient not found', 404, 'RECIPIENT_NOT_FOUND');
    if (!isManager && !MANAGERS.includes(recipient.role)) throw new FieldControlError('Salesmen can message supervisors and the office only', 403, 'RECIPIENT_NOT_ALLOWED');
  }

  let message;
  try {
    message = await db.prisma.message.create({ data: { clientRequestId, senderId: me, recipientId, broadcastRole: recipientId ? null : broadcastRole, threadId, body, priority } });
  } catch (e) {
    if (e.code === 'P2002' && clientRequestId) return { ...(await db.prisma.message.findUnique({ where: { clientRequestId } })), replayed: true };
    throw e;
  }
  notify(message, user).catch(() => undefined);
  return message;
}

async function notify(message, user) {
  const push = require('./pushNotifications');
  const where = message.recipientId ? { id: message.recipientId } : { deletedAt: null, ...(message.broadcastRole === 'ALL' ? {} : { role: message.broadcastRole }), NOT: { id: message.senderId } };
  const tokens = (await db.prisma.user.findMany({ where: { ...where, pushToken: { not: null } }, select: { pushToken: true } })).map((u) => u.pushToken);
  if (!tokens.length) return;
  const title = `${message.priority === 'URGENT' ? 'URGENT: ' : ''}Message${user?.email ? ` from ${user.email}` : ''}`;
  await push.sendBulkPushNotifications(tokens, title, message.body.slice(0, 120), { type: 'message', messageId: message.id, threadId: message.threadId || message.id });
}

function audienceWhere(user) {
  const me = userIdOf(user);
  return { OR: [{ recipientId: me }, { senderId: me }, { recipientId: null, broadcastRole: 'ALL' }, { recipientId: null, broadcastRole: user?.role || '__none__' }] };
}

async function inbox(user, { limit = 200 } = {}) {
  const me = userIdOf(user);
  const rows = await db.prisma.message.findMany({
    where: audienceWhere(user), orderBy: { createdAt: 'desc' }, take: Math.min(Number(limit) || 200, 500),
    include: { sender: { select: { id: true, name: true, role: true } }, recipient: { select: { id: true, name: true, role: true } }, reads: { where: { userId: me }, select: { readAt: true } } },
  });
  return rows.map(({ reads, ...m }) => ({ ...m, read: m.senderId === me || reads.length > 0 }));
}

async function markRead(ids, user) {
  const me = userIdOf(user);
  const list = (Array.isArray(ids) ? ids : []).map(String).slice(0, 500);
  if (!list.length) return { marked: 0 };
  const visible = await db.prisma.message.findMany({ where: { AND: [{ id: { in: list } }, audienceWhere(user), { NOT: { senderId: me } }] }, select: { id: true } });
  if (!visible.length) return { marked: 0 };
  await db.prisma.messageRead.createMany({ data: visible.map((m) => ({ messageId: m.id, userId: me })), skipDuplicates: true });
  return { marked: visible.length };
}

async function unreadCount(user) {
  const me = userIdOf(user);
  return db.prisma.message.count({ where: { AND: [audienceWhere(user), { NOT: { senderId: me } }, { reads: { none: { userId: me } } }] } });
}

module.exports = {
  FieldControlError, APPROVAL_TYPES, ALERT_TYPES,
  approvalKey, computeCode, uaeDate, issueApproval, revokeApproval, redeemApproval,
  recordAlert, reportAlert, evaluateVisitLocation, distanceMeters,
  sendMessage, inbox, markRead, unreadCount,
};
