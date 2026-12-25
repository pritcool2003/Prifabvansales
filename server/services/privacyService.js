/**
 * UAE data rules (Federal Decree-Law 45 of 2021, PDPL; 2026-12-24). Product controls, not legal advice:
 *  - privacy notices per audience (STAFF, SALESMAN, PORTAL), English and Arabic, versioned; acceptance recorded per person
 *  - consent records (given / withdrawn, when, how, by whom)
 *  - people's data requests: export everything held about one person, correct, or remove personal details while keeping the
 *    records the tax rules require (invoices, credit notes, e-invoices: at least 5 years)
 *  - retention schedule for personal data that is not a tax record (GPS trail, messages, notification and AI logs, alerts)
 *  - breach register with an inventory of personal data held, to size a notification (PDPL Article 9)
 *  - data-location record (where data, backups and outside services are hosted), for transfers abroad (Articles 22/23)
 */
const crypto = require('crypto');
const db = require('../database');
const auditService = require('./auditService');
const settingsService = require('./settingsService');

class PrivacyError extends Error {
  constructor(message, statusCode = 400, code = 'PRIVACY_ERROR') { super(message); this.statusCode = statusCode; this.code = code; }
}
const userIdOf = (u) => u?.userId || u?.id || null;
const AUDIENCES = ['STAFF', 'SALESMAN', 'PORTAL'];
const SUBJECT_TYPES = ['CUSTOMER', 'CUSTOMER_CONTACT', 'USER', 'PORTAL_USER'];
const REQUEST_KINDS = ['ACCESS', 'CORRECTION', 'DELETION', 'OBJECTION'];
const CONSENT_METHODS = ['WEB_FORM', 'PHONE', 'IN_PERSON', 'WRITTEN', 'PORTAL', 'IMPORT'];

const audienceFor = (role) => (role === 'CUSTOMER_PORTAL' ? 'PORTAL' : role === 'SALESMAN' ? 'SALESMAN' : 'STAFF');

/* ------------------------------------------------------------- notices */

async function currentNotice(audience) {
  if (!AUDIENCES.includes(audience)) throw new PrivacyError(`audience must be one of ${AUDIENCES.join(', ')}`, 400, 'INVALID_AUDIENCE');
  const n = await settingsService.get('privacy.notices');
  const company = await db.prisma.settingsCompany.findUnique({ where: { id: 1 }, select: { companyName: true, companyNameAr: true } }).catch(() => null);
  // an Arabic name that lost its encoding (question marks) is not shown
  const nameAr = company?.companyNameAr && !/\?{2,}/.test(company.companyNameAr) ? company.companyNameAr : (company?.companyName || 'الشركة');
  const fill = (t, lang) => String(t || '').replace(/\{company\}/g, company?.companyName || 'the company').replace(/\{companyAr\}/g, nameAr)
    .replace(/\{contact\}/g, n.contactEmail || (lang === 'ar' ? 'مسؤول النظام' : 'your administrator'));
  return { audience, version: n.version, contactEmail: n.contactEmail || null, en: fill(n.texts?.[audience]?.en, 'en'), ar: fill(n.texts?.[audience]?.ar, 'ar') };
}

async function noticeStatus(subjectType, subjectId, audience) {
  const notice = await currentNotice(audience);
  const accepted = await db.prisma.privacyAcceptance.findFirst({ where: { subjectType, subjectId, audience, version: notice.version } });
  return { notice, accepted: Boolean(accepted), acceptedAt: accepted?.acceptedAt || null };
}

async function acceptNotice({ subjectType, subjectId, audience, version, language, channel, ip }) {
  const notice = await currentNotice(audience);
  if (Number(version) !== notice.version) throw new PrivacyError('The notice has changed; read the current version first', 409, 'NOTICE_VERSION_CHANGED');
  try {
    return await db.prisma.privacyAcceptance.create({ data: { subjectType, subjectId, audience, version: notice.version, language: language === 'ar' ? 'ar' : 'en', channel: channel || null, ip: ip ? String(ip).slice(0, 64) : null } });
  } catch (e) {
    if (e.code === 'P2002') return db.prisma.privacyAcceptance.findFirst({ where: { subjectType, subjectId, audience, version: notice.version } });
    throw e;
  }
}

/** Admin edits a notice text: the version goes up, so everyone accepts the new text at next sign-in. */
async function updateNotices(input, user) {
  const cur = await settingsService.get('privacy.notices');
  const texts = JSON.parse(JSON.stringify(cur.texts || {}));
  for (const a of AUDIENCES) {
    for (const lang of ['en', 'ar']) {
      const v = input?.texts?.[a]?.[lang];
      if (v === undefined) continue;
      if (typeof v !== 'string' || v.trim().length < 50 || v.length > 20000) throw new PrivacyError(`texts.${a}.${lang} must be 50 to 20000 characters`, 400, 'INVALID_NOTICE');
      texts[a] = { ...(texts[a] || {}), [lang]: v };
    }
  }
  const contactEmail = input?.contactEmail === undefined ? cur.contactEmail : (input.contactEmail ? String(input.contactEmail).trim().slice(0, 200) : null);
  if (contactEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contactEmail)) throw new PrivacyError('contactEmail is not a valid email address', 400, 'INVALID_NOTICE');
  return settingsService.set('privacy.notices', { version: Number(cur.version) + 1, texts, contactEmail }, user);
}

/* ------------------------------------------------------------- consent */

async function recordConsent({ subjectType, subjectId, purpose, granted, method, note }, user, tx = db.prisma) {
  if (!SUBJECT_TYPES.includes(subjectType)) throw new PrivacyError('Invalid subject type', 400, 'INVALID_SUBJECT');
  if (!/^[A-Z_]{3,40}$/.test(String(purpose || ''))) throw new PrivacyError('purpose must be an upper-case code', 400, 'INVALID_PURPOSE');
  if (!CONSENT_METHODS.includes(method)) throw new PrivacyError(`method must be one of ${CONSENT_METHODS.join(', ')}`, 400, 'INVALID_METHOD');
  return tx.consentRecord.create({ data: { subjectType, subjectId: String(subjectId), purpose, granted: Boolean(granted), method, note: note ? String(note).slice(0, 500) : null, recordedById: userIdOf(user) } });
}
const consentHistory = (subjectType, subjectId) => db.prisma.consentRecord.findMany({ where: { subjectType, subjectId }, orderBy: { recordedAt: 'asc' } });

/* -------------------------------------------------------- data requests */

const strip = (o, keys) => { if (!o) return o; const c = { ...o }; for (const k of keys) delete c[k]; return c; };

async function exportSubject(subjectType, subjectId) {
  const p = db.prisma;
  const acceptances = (type, id) => p.privacyAcceptance.findMany({ where: { subjectType: type, subjectId: id }, orderBy: { acceptedAt: 'asc' } });
  if (subjectType === 'CUSTOMER') {
    const customer = await p.customer.findUnique({ where: { id: subjectId } });
    if (!customer) throw new PrivacyError('Customer not found', 404, 'NOT_FOUND');
    const [contacts, portalUsers, orders, invoices, collections, visits, , consents] = await Promise.all([
      p.customerContact.findMany({ where: { customerId: subjectId } }),
      p.portalUser.findMany({ where: { customerId: subjectId } }),
      p.order.findMany({ where: { customerId: subjectId }, select: { id: true, orderNumber: true, createdAt: true, status: true, totalAmount: true } }),
      p.invoice.findMany({ where: { order: { customerId: subjectId } }, select: { id: true, invoiceNo: true, createdAt: true, grandTotal: true, status: true } }),
      p.collection.findMany({ where: { customerId: subjectId }, select: { id: true, receiptNo: true, method: true, amount: true, collectedAt: true } }),
      p.customerVisit.findMany({ where: { customerId: subjectId }, select: { id: true, checkInTime: true, checkOutTime: true } }),
      Promise.resolve([]),
      consentHistory('CUSTOMER', subjectId),
    ]);
    const addresses = [customer.email, customer.phone, ...contacts.flatMap((c) => [c.email, c.phone])].filter(Boolean);
    const notifications = addresses.length ? await p.notificationLog.findMany({ where: { recipient: { in: addresses } }, select: { id: true, channel: true, recipient: true, subject: true, status: true, createdAt: true, sentAt: true } }) : [];
    return { subjectType, subjectId, customer, contacts, portalUsers: portalUsers.map((u) => strip(u, ['passwordHash'])), orders, invoices, collections, visits, notifications, consents };
  }
  if (subjectType === 'CUSTOMER_CONTACT') {
    const contact = await p.customerContact.findUnique({ where: { id: subjectId } });
    if (!contact) throw new PrivacyError('Contact not found', 404, 'NOT_FOUND');
    return { subjectType, subjectId, contact, consents: await consentHistory('CUSTOMER_CONTACT', subjectId) };
  }
  if (subjectType === 'USER') {
    const user = await p.user.findUnique({ where: { id: subjectId }, select: { id: true, email: true, name: true, role: true, createdAt: true, updatedAt: true, deletedAt: true, territoryId: true } });
    if (!user) throw new PrivacyError('User not found', 404, 'NOT_FOUND');
    const [shifts, locations, visits, messagesSent, acc, consents, aiCalls] = await Promise.all([
      p.shift.findMany({ where: { salesmanId: subjectId }, select: { id: true, startTime: true, endTime: true, startOdometer: true, endOdometer: true } }),
      p.locationLog.findMany({ where: { userId: subjectId }, orderBy: { timestamp: 'asc' }, take: 50000, select: { latitude: true, longitude: true, timestamp: true, accuracy: true, batteryLevel: true } }),
      p.customerVisit.findMany({ where: { userId: subjectId }, select: { id: true, customerId: true, checkInTime: true, checkOutTime: true, checkInLat: true, checkInLng: true } }),
      p.message.findMany({ where: { senderId: subjectId }, select: { id: true, body: true, createdAt: true } }).catch(() => []),
      acceptances('USER', subjectId), consentHistory('USER', subjectId),
      p.aiCallLog.findMany({ where: { userId: subjectId }, select: { id: true, feature: true, createdAt: true, accepted: true } }),
    ]);
    return { subjectType, subjectId, user, shifts, locationPoints: locations, visits, messagesSent, noticeAcceptances: acc, consents, aiCalls };
  }
  if (subjectType === 'PORTAL_USER') {
    const pu = await p.portalUser.findUnique({ where: { id: subjectId } });
    if (!pu) throw new PrivacyError('Portal user not found', 404, 'NOT_FOUND');
    return { subjectType, subjectId, portalUser: strip(pu, ['passwordHash']), noticeAcceptances: await acceptances('PORTAL_USER', subjectId), consents: await consentHistory('PORTAL_USER', subjectId) };
  }
  throw new PrivacyError('Invalid subject type', 400, 'INVALID_SUBJECT');
}

const anonTag = (id) => crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 8).toUpperCase();

/**
 * Removes personal details. Tax records stay: invoices, credit notes, e-invoice files and the business name, TRN and address
 * printed on them are kept for the legal retention period (at least 5 years).
 */
async function anonymiseSubject(subjectType, subjectId, user) {
  const tag = anonTag(subjectId);
  return db.prisma.$transaction(async (tx) => {
    let summary;
    if (subjectType === 'CUSTOMER_CONTACT') {
      const c = await tx.customerContact.findUnique({ where: { id: subjectId } });
      if (!c) throw new PrivacyError('Contact not found', 404, 'NOT_FOUND');
      await tx.customerContact.delete({ where: { id: subjectId } });
      summary = { deleted: 'customer contact' };
    } else if (subjectType === 'CUSTOMER') {
      const c = await tx.customer.findUnique({ where: { id: subjectId } });
      if (!c) throw new PrivacyError('Customer not found', 404, 'NOT_FOUND');
      await tx.customer.update({ where: { id: subjectId }, data: { firstName: null, lastName: null, email: null, phone: null, profileImageUrl: null, homeAddress: null, notifyOptIn: false } });
      const contacts = await tx.customerContact.deleteMany({ where: { customerId: subjectId } });
      const portal = await tx.portalUser.updateMany({ where: { customerId: subjectId }, data: { isActive: false, name: `Removed ${tag}` } });
      summary = { cleared: ['firstName', 'lastName', 'email', 'phone', 'profileImageUrl', 'homeAddress'], contactsDeleted: contacts.count, portalUsersDeactivated: portal.count, kept: 'business name, TRN, office address and all tax records (needed on tax invoices for at least 5 years)' };
    } else if (subjectType === 'USER') {
      if (userIdOf(user) === subjectId) throw new PrivacyError('You cannot remove your own account', 409, 'SELF');
      const u = await tx.user.findUnique({ where: { id: subjectId } });
      if (!u) throw new PrivacyError('User not found', 404, 'NOT_FOUND');
      if (u.role === 'ADMIN' && (await tx.user.count({ where: { role: 'ADMIN', deletedAt: null, NOT: { id: subjectId } } })) === 0) throw new PrivacyError('The last administrator cannot be removed', 409, 'LAST_ADMIN');
      const logs = await tx.locationLog.deleteMany({ where: { userId: subjectId } });
      await tx.user.update({ where: { id: subjectId }, data: { name: `Former user ${tag}`, email: `removed-${tag.toLowerCase()}-${Date.now().toString(36)}@invalid.local`, pushToken: null, phone: null, deletedAt: u.deletedAt || new Date() } });
      await tx.refreshToken.deleteMany({ where: { userId: subjectId } }).catch(() => undefined);
      summary = { locationPointsDeleted: logs.count, accountClosed: true, kept: 'transactions the user made (orders, invoices, collections) under the anonymised name' };
    } else if (subjectType === 'PORTAL_USER') {
      const pu = await tx.portalUser.findUnique({ where: { id: subjectId } });
      if (!pu) throw new PrivacyError('Portal user not found', 404, 'NOT_FOUND');
      await tx.portalUser.update({ where: { id: subjectId }, data: { isActive: false, name: `Removed ${tag}`, email: `removed-${tag.toLowerCase()}-${Date.now().toString(36)}@invalid.local` } });
      summary = { accountClosed: true, kept: 'orders placed (business records)' };
    } else {
      throw new PrivacyError('Invalid subject type', 400, 'INVALID_SUBJECT');
    }
    await auditService.record({ prisma: tx, actor: user, entity: 'DataRequest', entityId: subjectId, action: 'PERSONAL_DATA_REMOVED', details: { subjectType, ...summary } });
    return summary;
  });
}

async function createRequest(input, user) {
  const kind = String(input.kind || '').toUpperCase();
  if (!REQUEST_KINDS.includes(kind)) throw new PrivacyError(`kind must be one of ${REQUEST_KINDS.join(', ')}`, 400, 'INVALID_KIND');
  if (!SUBJECT_TYPES.includes(input.subjectType)) throw new PrivacyError('Invalid subject type', 400, 'INVALID_SUBJECT');
  await exportSubject(input.subjectType, String(input.subjectId || '')); // exists?
  const receivedAt = new Date();
  return db.prisma.dataRequest.create({ data: { kind, subjectType: input.subjectType, subjectId: String(input.subjectId), requesterName: input.requesterName ? String(input.requesterName).slice(0, 200) : null, notes: input.notes ? String(input.notes).slice(0, 2000) : null, receivedAt, dueAt: new Date(receivedAt.getTime() + 30 * 86400000), createdById: userIdOf(user) } });
}

/** Completes a request: ACCESS -> export file; DELETION -> remove personal details; CORRECTION / OBJECTION -> note what was done. */
async function completeRequest(id, input, user) {
  const r = await db.prisma.dataRequest.findUnique({ where: { id } });
  if (!r) throw new PrivacyError('Request not found', 404, 'NOT_FOUND');
  if (r.status !== 'OPEN') throw new PrivacyError(`Request is already ${r.status}`, 409, 'NOT_OPEN');
  const reject = input?.reject === true;
  let result = null;
  if (!reject && r.kind === 'ACCESS') result = { exportedAt: new Date().toISOString(), data: await exportSubject(r.subjectType, r.subjectId) };
  if (!reject && r.kind === 'DELETION') result = await anonymiseSubject(r.subjectType, r.subjectId, user);
  if (!reject && ['CORRECTION', 'OBJECTION'].includes(r.kind)) {
    if (!input?.notes) throw new PrivacyError('Describe what was corrected or stopped', 400, 'NOTES_REQUIRED');
    result = { note: String(input.notes).slice(0, 2000) };
  }
  const updated = await db.prisma.dataRequest.update({ where: { id }, data: { status: reject ? 'REJECTED' : 'COMPLETED', completedAt: new Date(), completedById: userIdOf(user), result: reject ? { reason: String(input?.reason || '').slice(0, 1000) || null } : (r.kind === 'ACCESS' ? { exportedAt: result.exportedAt } : result), notes: input?.notes ? String(input.notes).slice(0, 2000) : r.notes } });
  await auditService.record({ actor: user, entity: 'DataRequest', entityId: id, action: `DATA_REQUEST_${updated.status}`, details: { kind: r.kind, subjectType: r.subjectType } }).catch(() => undefined);
  return { request: updated, export: r.kind === 'ACCESS' && !reject ? result : undefined };
}

/* ------------------------------------------------------------ retention */

/** Personal data that is NOT a tax record, deleted after the configured number of days. Tax records are never touched here. */
const RETENTION_TARGETS = [
  ['locationLogDays', 'locationLog', 'timestamp'],
  ['messageDays', 'message', 'createdAt'],
  ['notificationLogDays', 'notificationLog', 'createdAt'],
  ['aiLogDays', 'aiCallLog', 'createdAt'],
  ['fieldAlertDays', 'fieldAlert', 'occurredAt'],
  ['visitSkipDays', 'visitSkip', 'createdAt'],
];
async function runRetention({ now = new Date(), dryRun = false } = {}) {
  const cfg = await settingsService.get('privacy.retention');
  const out = {};
  for (const [key, model, field] of RETENTION_TARGETS) {
    const days = cfg[key];
    if (days === null || days === undefined || !db.prisma[model]) { out[key] = { kept: 'no limit' }; continue; }
    const before = new Date(now.getTime() - Number(days) * 86400000);
    const where = { [field]: { lt: before } };
    if (model === 'message') {
      // message reads point at messages; remove them first
      const ids = (await db.prisma.message.findMany({ where, select: { id: true }, take: 50000 })).map((m) => m.id);
      if (!dryRun && ids.length) await db.prisma.messageRead.deleteMany({ where: { messageId: { in: ids } } }).catch(() => undefined);
      out[key] = { before: before.toISOString(), deleted: dryRun ? ids.length : (await db.prisma.message.deleteMany({ where: { id: { in: ids } } })).count, dryRun };
      continue;
    }
    out[key] = { before: before.toISOString(), deleted: dryRun ? await db.prisma[model].count({ where }) : (await db.prisma[model].deleteMany({ where })).count, dryRun };
  }
  if (!dryRun) await auditService.record({ actor: { userId: null, role: 'SYSTEM' }, entity: 'Retention', entityId: 'privacy.retention', action: 'RETENTION_RUN', details: out }).catch(() => undefined);
  return out;
}

/* --------------------------------------------------------------- breach */

async function personalDataInventory() {
  const p = db.prisma;
  const [customers, contacts, users, portalUsers, locationPoints, photos, visits, messages] = await Promise.all([
    p.customer.count({ where: { deletedAt: null } }), p.customerContact.count(), p.user.count({ where: { deletedAt: null } }), p.portalUser.count(),
    p.locationLog.count(), p.storedFile.count().catch(() => null), p.customerVisit.count(), p.message.count().catch(() => null),
  ]);
  return { customers, customerContacts: contacts, staffUsers: users, portalUsers, locationPoints, storedFiles: photos, visits, messages };
}

const BREACH_FIELDS = ['title', 'description', 'detectedAt', 'dataCategories', 'affectedCount', 'riskLevel', 'status', 'actionsTaken', 'officeNotifiedAt', 'subjectsNotifiedAt'];
function breachData(input, { partial }) {
  const d = {};
  const bad = (m) => { throw new PrivacyError(m, 400, 'INVALID_BREACH'); };
  for (const k of BREACH_FIELDS) {
    if (input[k] === undefined) continue;
    const v = input[k];
    if (['detectedAt', 'officeNotifiedAt', 'subjectsNotifiedAt'].includes(k)) { if (v === null) { d[k] = null; continue; } const t = new Date(v); if (Number.isNaN(t.getTime())) bad(`${k} is not a valid date`); d[k] = t; }
    else if (k === 'dataCategories') { if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) bad('dataCategories must be a list'); d[k] = v.map((x) => x.slice(0, 60)).slice(0, 30); }
    else if (k === 'affectedCount') { if (v === null) { d[k] = null; continue; } if (!Number.isInteger(v) || v < 0) bad('affectedCount must be a whole number'); d[k] = v; }
    else if (k === 'riskLevel') { if (!['LOW', 'MEDIUM', 'HIGH', 'UNKNOWN'].includes(v)) bad('riskLevel must be LOW, MEDIUM, HIGH or UNKNOWN'); d[k] = v; }
    else if (k === 'status') { if (!['OPEN', 'CONTAINED', 'CLOSED'].includes(v)) bad('status must be OPEN, CONTAINED or CLOSED'); d[k] = v; if (v === 'CLOSED') d.closedAt = new Date(); }
    else d[k] = String(v).slice(0, k === 'title' ? 200 : 5000);
  }
  if (!partial && (!d.title || !d.description || !d.detectedAt)) bad('title, description and detectedAt are required');
  return d;
}
async function createBreach(input, user) {
  const row = await db.prisma.breachIncident.create({ data: { ...breachData(input || {}, { partial: false }), createdById: userIdOf(user) } });
  await auditService.record({ actor: user, entity: 'BreachIncident', entityId: row.id, action: 'BREACH_RECORDED', details: { title: row.title, riskLevel: row.riskLevel } }).catch(() => undefined);
  return row;
}
async function updateBreach(id, input, user) {
  if (!(await db.prisma.breachIncident.findUnique({ where: { id }, select: { id: true } }))) throw new PrivacyError('Incident not found', 404, 'NOT_FOUND');
  const row = await db.prisma.breachIncident.update({ where: { id }, data: { ...breachData(input || {}, { partial: true }), updatedAt: new Date() } });
  await auditService.record({ actor: user, entity: 'BreachIncident', entityId: id, action: 'BREACH_UPDATED', details: { status: row.status } }).catch(() => undefined);
  return row;
}

/* ------------------------------------------------------- data location */

async function complianceOverview() {
  const [location, retention, notices, ai, openRequests, overdueRequests, openBreaches, inventory] = await Promise.all([
    settingsService.get('privacy.dataLocation'), settingsService.get('privacy.retention'), settingsService.get('privacy.notices'),
    db.prisma.aISettings.findFirst(), db.prisma.dataRequest.count({ where: { status: 'OPEN' } }),
    db.prisma.dataRequest.count({ where: { status: 'OPEN', dueAt: { lt: new Date() } } }), db.prisma.breachIncident.count({ where: { status: { not: 'CLOSED' } } }), personalDataInventory(),
  ]);
  const warnings = [];
  if (!location.hostingCountry) warnings.push('Hosting location is not recorded.');
  else if (location.hostingCountry !== 'AE') warnings.push('Data is hosted outside the UAE: record the legal basis for the transfer (PDPL Articles 22 and 23).');
  if (location.backupCountry && location.backupCountry !== 'AE') warnings.push('Backups are stored outside the UAE.');
  if (!notices.contactEmail) warnings.push('No privacy contact email is set in the notices.');
  if (overdueRequests) warnings.push(`${overdueRequests} data request(s) are past their 30-day target.`);
  if (ai && ai.provider && ai.provider !== 'MOCK' && ai.provider !== 'NONE' && ai.dataLocation !== 'UAE' && !ai.transferBasis) warnings.push('AI provider processes data outside the UAE without a recorded legal basis.');
  return { location, retention, notices: { version: notices.version, contactEmail: notices.contactEmail }, openRequests, overdueRequests, openBreaches, inventory, warnings };
}

module.exports = {
  PrivacyError, AUDIENCES, SUBJECT_TYPES, REQUEST_KINDS, CONSENT_METHODS, audienceFor,
  currentNotice, noticeStatus, acceptNotice, updateNotices, recordConsent, consentHistory,
  exportSubject, anonymiseSubject, createRequest, completeRequest, runRetention, RETENTION_TARGETS,
  personalDataInventory, createBreach, updateBreach, complianceOverview,
};
