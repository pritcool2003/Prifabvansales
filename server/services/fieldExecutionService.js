/**
 * Field execution (competitor coverage, 2026-12-24): surveys/audits and customer assets (coolers, freezers, racks, POSM).
 *
 * Covers: SalesWorx "Surveys & Audits" (custom templates, photo capture, asset verification of coolers/POSM), WINIT van-sales
 * "surveys" and "asset management: requests, execution, asset purity, placement, service requests".
 *
 * Rules
 *  - A salesman may record responses / verifications / service requests only for customers in his mobile scope
 *    (customerScope.getMobileCustomerScope: beat plan, else territory). Anything else answers 404, never "forbidden", so ids cannot be probed.
 *  - Every field write carries a clientRequestId and is idempotent (unique index), so the offline queue may retry freely.
 *  - Answers are validated against the survey definition on the server; the device's validation is a convenience only.
 *  - A survey's questions are frozen once it has responses (results must stay comparable); title, dates and active flag stay editable.
 *  - Asset placement changes only through moveAsset, which writes an AssetMovement row (full placement history).
 */
const { Prisma } = require('@prisma/client');
const db = require('../database');
const auditService = require('./auditService');
const { getMobileCustomerScope } = require('./customerScope');

class FieldExecutionError extends Error {
  constructor(message, statusCode = 400, code = 'FIELD_EXECUTION_ERROR', details) {
    super(message); this.statusCode = statusCode; this.code = code; this.details = details;
  }
}

const QUESTION_KINDS = ['TEXT', 'NUMBER', 'YES_NO', 'SINGLE_CHOICE', 'MULTI_CHOICE', 'RATING', 'PHOTO'];
const ASSET_TYPES = ['COOLER', 'FREEZER', 'RACK', 'POSM', 'OTHER'];
const ASSET_CONDITIONS = ['GOOD', 'DAMAGED', 'NOT_WORKING', 'MISSING'];
const SERVICE_PRIORITIES = ['LOW', 'NORMAL', 'HIGH'];
const SERVICE_STATUSES = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CANCELLED'];
const PHOTO_URL_RE = /^\/api\/files\/[A-Za-z0-9._-]+$/;
const MAX_TEXT = 2000;

const userIdOf = (user) => user?.userId || user?.id;
const str = (v) => (typeof v === 'string' ? v.trim() : '');
const bad = (message, code, details) => new FieldExecutionError(message, 400, code, details);

/* ------------------------------------------------------------------ scope */

async function assertCustomerInScope(user, customerId, tx = db.prisma) {
  if (!customerId || typeof customerId !== 'string') throw bad('customerId is required', 'CUSTOMER_REQUIRED');
  const where = user?.role === 'SALESMAN' ? { AND: [(await getMobileCustomerScope(user)).where, { id: customerId }] } : { id: customerId, deletedAt: null };
  const customer = await tx.customer.findFirst({ where, select: { id: true, customerGroup: true, name: true } });
  if (!customer) throw new FieldExecutionError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  return customer;
}

function parseCoordinates(payload) {
  const lat = payload.latitude ?? payload.lat; const lng = payload.longitude ?? payload.lng;
  if (lat === undefined || lat === null || lng === undefined || lng === null) return { latitude: null, longitude: null };
  const la = Number(lat); const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) throw bad('Invalid coordinates', 'INVALID_COORDINATES');
  return { latitude: la, longitude: lo };
}

function capturedAt(value) {
  if (!value) return new Date();
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw bad('Invalid capture time', 'INVALID_DATE');
  // a device clock far in the future is not trusted
  return d.getTime() > Date.now() + 10 * 60 * 1000 ? new Date() : d;
}

/* ---------------------------------------------------------------- surveys */

function normalizeQuestions(questions) {
  if (!Array.isArray(questions) || questions.length === 0) throw bad('A survey needs at least one question', 'QUESTIONS_REQUIRED');
  if (questions.length > 100) throw bad('A survey may have at most 100 questions', 'TOO_MANY_QUESTIONS');
  return questions.map((q, index) => {
    const kind = str(q.kind).toUpperCase();
    const prompt = str(q.prompt);
    if (!QUESTION_KINDS.includes(kind)) throw bad(`Question ${index + 1}: kind must be one of ${QUESTION_KINDS.join(', ')}`, 'INVALID_QUESTION_KIND');
    if (!prompt || prompt.length > 500) throw bad(`Question ${index + 1}: prompt is required (max 500 characters)`, 'INVALID_QUESTION');
    let options = null;
    if (kind === 'SINGLE_CHOICE' || kind === 'MULTI_CHOICE') {
      options = Array.isArray(q.options) ? [...new Set(q.options.map(str).filter(Boolean))] : [];
      if (options.length < 2) throw bad(`Question ${index + 1}: a choice question needs at least two distinct options`, 'INVALID_OPTIONS');
    }
    const min = q.minValue === undefined || q.minValue === null || q.minValue === '' ? null : Number(q.minValue);
    const max = q.maxValue === undefined || q.maxValue === null || q.maxValue === '' ? null : Number(q.maxValue);
    if ((min !== null && !Number.isFinite(min)) || (max !== null && !Number.isFinite(max)) || (min !== null && max !== null && min > max)) {
      throw bad(`Question ${index + 1}: invalid range`, 'INVALID_RANGE');
    }
    return { position: index + 1, kind, prompt, options, required: q.required === true, minValue: kind === 'NUMBER' ? min : null, maxValue: kind === 'NUMBER' ? max : null };
  });
}

/** Validates answers against the definition; returns the normalised answer map. */
function validateAnswers(questions, answers) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) throw bad('answers must be an object keyed by question id', 'INVALID_ANSWERS');
  const known = new Map(questions.map((q) => [q.id, q]));
  const unknown = Object.keys(answers).filter((k) => !known.has(k));
  if (unknown.length) throw bad('Answers reference questions that are not in this survey', 'UNKNOWN_QUESTION', { questionIds: unknown });
  const out = {}; const errors = [];
  for (const q of questions) {
    const v = answers[q.id];
    const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
    if (empty) { if (q.required) errors.push({ questionId: q.id, error: 'required' }); continue; }
    switch (q.kind) {
      case 'TEXT': { const t = String(v).trim(); if (t.length > MAX_TEXT) errors.push({ questionId: q.id, error: 'too long' }); else out[q.id] = t; break; }
      case 'NUMBER': {
        const n = Number(v);
        const min = q.minValue === null || q.minValue === undefined ? null : Number(q.minValue);
        const max = q.maxValue === null || q.maxValue === undefined ? null : Number(q.maxValue);
        if (!Number.isFinite(n) || (min !== null && n < min) || (max !== null && n > max)) errors.push({ questionId: q.id, error: 'out of range' }); else out[q.id] = n;
        break;
      }
      case 'YES_NO': if (typeof v !== 'boolean') errors.push({ questionId: q.id, error: 'must be true or false' }); else out[q.id] = v; break;
      case 'RATING': { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 5) errors.push({ questionId: q.id, error: 'rating 1-5' }); else out[q.id] = n; break; }
      case 'SINGLE_CHOICE': if (!(q.options || []).includes(v)) errors.push({ questionId: q.id, error: 'not an option' }); else out[q.id] = v; break;
      case 'MULTI_CHOICE': {
        const list = Array.isArray(v) ? [...new Set(v)] : null;
        if (!list || list.some((x) => !(q.options || []).includes(x))) errors.push({ questionId: q.id, error: 'not an option' }); else out[q.id] = list;
        break;
      }
      case 'PHOTO': if (typeof v !== 'string' || !PHOTO_URL_RE.test(v)) errors.push({ questionId: q.id, error: 'must be an uploaded photo (/api/files/...)' }); else out[q.id] = v; break;
      default: errors.push({ questionId: q.id, error: 'unsupported' });
    }
  }
  if (errors.length) throw bad('Some answers are invalid', 'INVALID_ANSWERS', { errors });
  return out;
}

const surveyInclude = { questions: { orderBy: { position: 'asc' } } };

async function createSurvey(input, user) {
  const title = str(input.title);
  if (!title || title.length > 200) throw bad('title is required (max 200 characters)', 'TITLE_REQUIRED');
  const questions = normalizeQuestions(input.questions);
  const validFrom = input.validFrom ? new Date(input.validFrom) : null; const validTo = input.validTo ? new Date(input.validTo) : null;
  if ((validFrom && Number.isNaN(validFrom.getTime())) || (validTo && Number.isNaN(validTo.getTime())) || (validFrom && validTo && validFrom > validTo)) throw bad('Invalid validity dates', 'INVALID_DATE');
  return db.prisma.$transaction(async (tx) => {
    const survey = await tx.survey.create({
      data: {
        title, description: str(input.description) || null, isActive: input.isActive !== false, customerGroup: str(input.customerGroup) || null,
        validFrom, validTo, createdById: userIdOf(user) || null, questions: { create: questions }
      },
      include: surveyInclude
    });
    await auditService.record({ prisma: tx, actor: user, entity: 'Survey', entityId: survey.id, action: 'SURVEY_CREATED', details: { title, questions: questions.length } });
    return survey;
  });
}

async function updateSurvey(id, input, user) {
  return db.prisma.$transaction(async (tx) => {
    const survey = await tx.survey.findUnique({ where: { id }, include: { _count: { select: { responses: true } } } });
    if (!survey) throw new FieldExecutionError('Survey not found', 404, 'SURVEY_NOT_FOUND');
    const data = {};
    if (input.title !== undefined) { const t = str(input.title); if (!t) throw bad('title is required', 'TITLE_REQUIRED'); data.title = t; }
    if (input.description !== undefined) data.description = str(input.description) || null;
    if (input.isActive !== undefined) data.isActive = input.isActive === true;
    if (input.customerGroup !== undefined) data.customerGroup = str(input.customerGroup) || null;
    if (input.validFrom !== undefined) data.validFrom = input.validFrom ? new Date(input.validFrom) : null;
    if (input.validTo !== undefined) data.validTo = input.validTo ? new Date(input.validTo) : null;
    if (input.questions !== undefined) {
      if (survey._count.responses > 0) throw new FieldExecutionError('Questions cannot change after responses were collected; create a new survey version', 409, 'SURVEY_HAS_RESPONSES');
      const questions = normalizeQuestions(input.questions);
      await tx.surveyQuestion.deleteMany({ where: { surveyId: id } });
      await tx.surveyQuestion.createMany({ data: questions.map((q) => ({ ...q, surveyId: id, options: q.options ?? Prisma.DbNull })) });
    }
    const updated = await tx.survey.update({ where: { id }, data, include: surveyInclude });
    await auditService.record({ prisma: tx, actor: user, entity: 'Survey', entityId: id, action: 'SURVEY_UPDATED', details: { fields: Object.keys(data), questionsReplaced: input.questions !== undefined } });
    return updated;
  });
}

/** Active, in-date surveys that apply to at least one of the given customer groups (null group = every customer). */
async function activeSurveys(customerGroups, now = new Date()) {
  const groups = [...new Set((customerGroups || []).filter(Boolean))];
  return db.prisma.survey.findMany({
    where: {
      isActive: true,
      AND: [
        { OR: [{ validFrom: null }, { validFrom: { lte: now } }] },
        { OR: [{ validTo: null }, { validTo: { gte: now } }] },
        { OR: [{ customerGroup: null }, ...(groups.length ? [{ customerGroup: { in: groups } }] : [])] }
      ]
    },
    include: surveyInclude,
    orderBy: { createdAt: 'desc' }
  });
}

async function createSurveyResponse(payload, user) {
  const clientRequestId = str(payload.clientRequestId) || null;
  if (clientRequestId) {
    const existing = await db.prisma.surveyResponse.findUnique({ where: { clientRequestId } });
    if (existing) return { ...existing, replayed: true };
  }
  const customer = await assertCustomerInScope(user, payload.customerId);
  const survey = await db.prisma.survey.findUnique({ where: { id: String(payload.surveyId || '') }, include: surveyInclude });
  if (!survey) throw new FieldExecutionError('Survey not found', 404, 'SURVEY_NOT_FOUND');
  if (survey.customerGroup && survey.customerGroup !== customer.customerGroup) throw bad('This survey does not apply to this customer', 'SURVEY_NOT_APPLICABLE');
  const when = capturedAt(payload.capturedAt);
  // an inactive survey still accepts responses captured offline while it was active
  if (!survey.isActive && when > survey.updatedAt) throw bad('This survey is no longer active', 'SURVEY_INACTIVE');
  const answers = validateAnswers(survey.questions, payload.answers);
  const coords = parseCoordinates(payload);
  try {
    return await db.prisma.surveyResponse.create({
      data: { clientRequestId, surveyId: survey.id, customerId: customer.id, salesmanId: userIdOf(user), answers, ...coords, capturedAt: when }
    });
  } catch (e) {
    if (e.code === 'P2002' && clientRequestId) return { ...(await db.prisma.surveyResponse.findUnique({ where: { clientRequestId } })), replayed: true };
    throw e;
  }
}

/** Per-question aggregates for the office results screen. */
async function surveyResults(surveyId, { from, to } = {}) {
  const survey = await db.prisma.survey.findUnique({ where: { id: surveyId }, include: surveyInclude });
  if (!survey) throw new FieldExecutionError('Survey not found', 404, 'SURVEY_NOT_FOUND');
  const where = { surveyId, ...(from || to ? { capturedAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } } : {}) };
  const responses = await db.prisma.surveyResponse.findMany({
    where, orderBy: { capturedAt: 'desc' }, take: 5000,
    include: { customer: { select: { id: true, name: true, customerCode: true } }, salesman: { select: { id: true, name: true } } }
  });
  const questions = survey.questions.map((q) => {
    const values = responses.map((r) => r.answers?.[q.id]).filter((v) => v !== undefined && v !== null);
    const agg = { questionId: q.id, prompt: q.prompt, kind: q.kind, answered: values.length };
    if (q.kind === 'NUMBER' || q.kind === 'RATING') {
      const nums = values.map(Number).filter(Number.isFinite);
      agg.average = nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100 : null;
      agg.min = nums.length ? Math.min(...nums) : null; agg.max = nums.length ? Math.max(...nums) : null;
    } else if (q.kind === 'YES_NO') {
      agg.yes = values.filter((v) => v === true).length; agg.no = values.filter((v) => v === false).length;
    } else if (q.kind === 'SINGLE_CHOICE' || q.kind === 'MULTI_CHOICE') {
      agg.counts = Object.fromEntries((q.options || []).map((o) => [o, values.filter((v) => (Array.isArray(v) ? v.includes(o) : v === o)).length]));
    }
    return agg;
  });
  return { survey, totalResponses: responses.length, questions, responses };
}

/* ----------------------------------------------------------------- assets */

async function createAsset(input, user) {
  const assetCode = str(input.assetCode).toUpperCase(); const name = str(input.name); const type = str(input.type).toUpperCase();
  if (!assetCode || assetCode.length > 60) throw bad('assetCode is required', 'ASSET_CODE_REQUIRED');
  if (!name) throw bad('name is required', 'NAME_REQUIRED');
  if (!ASSET_TYPES.includes(type)) throw bad(`type must be one of ${ASSET_TYPES.join(', ')}`, 'INVALID_ASSET_TYPE');
  try {
    return await db.prisma.$transaction(async (tx) => {
      const asset = await tx.asset.create({ data: { assetCode, name, type, serialNumber: str(input.serialNumber) || null, brand: str(input.brand) || null, notes: str(input.notes) || null } });
      await auditService.record({ prisma: tx, actor: user, entity: 'Asset', entityId: asset.id, action: 'ASSET_CREATED', details: { assetCode, type } });
      return asset;
    });
  } catch (e) {
    if (e.code === 'P2002') throw new FieldExecutionError('An asset with this code already exists', 409, 'ASSET_CODE_EXISTS');
    throw e;
  }
}

const MOVES = {
  PLACE: { from: ['IN_STORE'], to: 'PLACED', needsCustomer: true },
  WITHDRAW: { from: ['PLACED'], to: 'IN_STORE' },
  SEND_TO_SERVICE: { from: ['IN_STORE', 'PLACED'], to: 'UNDER_SERVICE' },
  RETURN_FROM_SERVICE: { from: ['UNDER_SERVICE'], to: 'IN_STORE' },
  RETIRE: { from: ['IN_STORE', 'UNDER_SERVICE'], to: 'RETIRED' },
};

async function moveAsset(assetId, input, user) {
  const action = str(input.action).toUpperCase();
  const rule = MOVES[action];
  if (!rule) throw bad(`action must be one of ${Object.keys(MOVES).join(', ')}`, 'INVALID_ACTION');
  return db.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM assets WHERE id = ${assetId} FOR UPDATE`;
    const asset = await tx.asset.findUnique({ where: { id: assetId } });
    if (!asset) throw new FieldExecutionError('Asset not found', 404, 'ASSET_NOT_FOUND');
    if (!rule.from.includes(asset.status)) throw new FieldExecutionError(`Cannot ${action} an asset that is ${asset.status}`, 409, 'INVALID_ASSET_STATE');
    let toCustomerId = null;
    if (rule.needsCustomer) toCustomerId = (await assertCustomerInScope({ role: 'ADMIN' }, input.customerId, tx)).id;
    // only PLACE leaves the asset at a customer; every other move takes it back (service, store, retirement)
    const updated = await tx.asset.update({
      where: { id: assetId },
      data: { status: rule.to, customerId: toCustomerId, placedAt: rule.needsCustomer ? new Date() : null }
    });
    await tx.assetMovement.create({ data: { assetId, action, fromCustomerId: asset.customerId, toCustomerId, movedById: userIdOf(user) || null, reason: str(input.reason) || null } });
    await auditService.record({ prisma: tx, actor: user, entity: 'Asset', entityId: assetId, action: `ASSET_${action}`, details: { from: asset.status, to: rule.to, fromCustomerId: asset.customerId, toCustomerId } });
    return updated;
  });
}

async function createAssetVerification(payload, user) {
  const clientRequestId = str(payload.clientRequestId) || null;
  if (clientRequestId) {
    const existing = await db.prisma.assetVerification.findUnique({ where: { clientRequestId } });
    if (existing) return { ...existing, replayed: true };
  }
  const customer = await assertCustomerInScope(user, payload.customerId);
  const asset = await db.prisma.asset.findUnique({ where: { id: String(payload.assetId || '') } });
  // an asset is verified where it is placed; a salesman cannot see assets placed elsewhere
  if (!asset || asset.customerId !== customer.id) throw new FieldExecutionError('Asset not found at this customer', 404, 'ASSET_NOT_FOUND');
  const condition = str(payload.condition).toUpperCase();
  if (!ASSET_CONDITIONS.includes(condition)) throw bad(`condition must be one of ${ASSET_CONDITIONS.join(', ')}`, 'INVALID_CONDITION');
  const present = payload.present !== false && condition !== 'MISSING';
  let purityPercent = null;
  if (payload.purityPercent !== undefined && payload.purityPercent !== null && payload.purityPercent !== '') {
    purityPercent = Number(payload.purityPercent);
    if (!Number.isInteger(purityPercent) || purityPercent < 0 || purityPercent > 100) throw bad('purityPercent must be a whole number 0-100', 'INVALID_PURITY');
  }
  const photoUrl = str(payload.photoUrl) || null;
  if (photoUrl && !PHOTO_URL_RE.test(photoUrl)) throw bad('photoUrl must be an uploaded file', 'INVALID_PHOTO');
  const coords = parseCoordinates(payload);
  try {
    return await db.prisma.assetVerification.create({
      data: { clientRequestId, assetId: asset.id, customerId: customer.id, salesmanId: userIdOf(user), present, condition, purityPercent, photoUrl, notes: str(payload.notes).slice(0, MAX_TEXT) || null, ...coords, verifiedAt: capturedAt(payload.verifiedAt) }
    });
  } catch (e) {
    if (e.code === 'P2002' && clientRequestId) return { ...(await db.prisma.assetVerification.findUnique({ where: { clientRequestId } })), replayed: true };
    throw e;
  }
}

async function createServiceRequest(payload, user) {
  const clientRequestId = str(payload.clientRequestId) || null;
  if (clientRequestId) {
    const existing = await db.prisma.assetServiceRequest.findUnique({ where: { clientRequestId } });
    if (existing) return { ...existing, replayed: true };
  }
  const asset = await db.prisma.asset.findUnique({ where: { id: String(payload.assetId || '') } });
  if (!asset) throw new FieldExecutionError('Asset not found', 404, 'ASSET_NOT_FOUND');
  if (user?.role === 'SALESMAN') {
    if (!asset.customerId) throw new FieldExecutionError('Asset not found', 404, 'ASSET_NOT_FOUND');
    await assertCustomerInScope(user, asset.customerId);
  }
  const issue = str(payload.issue);
  if (!issue || issue.length > MAX_TEXT) throw bad('Describe the issue (max 2000 characters)', 'ISSUE_REQUIRED');
  const priority = str(payload.priority).toUpperCase() || 'NORMAL';
  if (!SERVICE_PRIORITIES.includes(priority)) throw bad(`priority must be one of ${SERVICE_PRIORITIES.join(', ')}`, 'INVALID_PRIORITY');
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const requestNumber = `ASR-${stamp}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    try {
      return await db.prisma.$transaction(async (tx) => {
        const created = await tx.assetServiceRequest.create({ data: { clientRequestId, requestNumber, assetId: asset.id, customerId: asset.customerId, raisedById: userIdOf(user), issue, priority } });
        await auditService.record({ prisma: tx, actor: user, entity: 'AssetServiceRequest', entityId: created.id, action: 'ASSET_SERVICE_REQUESTED', details: { assetCode: asset.assetCode, priority } });
        return created;
      });
    } catch (e) {
      if (e.code !== 'P2002') throw e;
      if (clientRequestId) {
        const existing = await db.prisma.assetServiceRequest.findUnique({ where: { clientRequestId } });
        if (existing) return { ...existing, replayed: true };
      }
    }
  }
  throw new FieldExecutionError('Could not allocate a request number, please retry', 503, 'NUMBER_ALLOCATION_FAILED');
}

const SERVICE_TRANSITIONS = { OPEN: ['IN_PROGRESS', 'RESOLVED', 'CANCELLED'], IN_PROGRESS: ['RESOLVED', 'CANCELLED'], RESOLVED: [], CANCELLED: [] };

async function updateServiceRequest(id, input, user) {
  const status = str(input.status).toUpperCase();
  if (!SERVICE_STATUSES.includes(status)) throw bad(`status must be one of ${SERVICE_STATUSES.join(', ')}`, 'INVALID_STATUS');
  return db.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM asset_service_requests WHERE id = ${id} FOR UPDATE`;
    const current = await tx.assetServiceRequest.findUnique({ where: { id } });
    if (!current) throw new FieldExecutionError('Service request not found', 404, 'SERVICE_REQUEST_NOT_FOUND');
    if (!SERVICE_TRANSITIONS[current.status].includes(status)) throw new FieldExecutionError(`Cannot move a ${current.status} request to ${status}`, 409, 'INVALID_TRANSITION');
    const closing = status === 'RESOLVED' || status === 'CANCELLED';
    if (status === 'RESOLVED' && !str(input.resolutionNotes)) throw bad('resolutionNotes are required to resolve a request', 'RESOLUTION_REQUIRED');
    const updated = await tx.assetServiceRequest.update({
      where: { id },
      data: { status, resolutionNotes: str(input.resolutionNotes) || current.resolutionNotes, ...(closing ? { resolvedById: userIdOf(user), resolvedAt: new Date() } : {}) }
    });
    await auditService.record({ prisma: tx, actor: user, entity: 'AssetServiceRequest', entityId: id, action: 'ASSET_SERVICE_STATUS', details: { from: current.status, to: status } });
    return updated;
  });
}

/** Offline reference data for the phone: applicable surveys and the assets placed at the salesman's customers. */
async function fieldKit(user) {
  const scope = await getMobileCustomerScope(user);
  const customers = await db.prisma.customer.findMany({ where: scope.where, select: { id: true, customerGroup: true } });
  const ids = customers.map((c) => c.id);
  const licence = require('./licenceService');
  const [surveysOn, modules] = await Promise.all([licence.isEnabled('SURVEYS_ASSETS'), licence.state().then((st) => st.modules)]);
  const [surveys, assets, contacts, windows] = await Promise.all([
    surveysOn ? activeSurveys(customers.map((c) => c.customerGroup)) : [],
    surveysOn && ids.length ? db.prisma.asset.findMany({ where: { customerId: { in: ids }, status: 'PLACED' }, select: { id: true, assetCode: true, type: true, name: true, serialNumber: true, brand: true, customerId: true, placedAt: true }, orderBy: { assetCode: 'asc' } }) : [],
    ids.length ? db.prisma.customerContact.findMany({ where: { customerId: { in: ids } }, orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }], select: { id: true, customerId: true, name: true, role: true, phone: true, email: true, isPrimary: true, isBuyer: true } }) : [],
    ids.length ? db.prisma.customer.findMany({ where: { id: { in: ids }, OR: [{ deliveryWindowFrom: { not: null } }, { deliveryDays: { not: null } }] }, select: { id: true, deliveryWindowFrom: true, deliveryWindowTo: true, deliveryDays: true } }) : []
  ]);
  // suggested order per customer from purchase history, so it is available offline in order entry
  const recommendations = await require('./targetService').recommendedOrders(ids);
  // the salesman's own approval key lets the phone check supervisor approval codes offline (fieldControlService)
  const approvalKey = user?.role === 'SALESMAN' ? require('./fieldControlService').approvalKey(user.userId) : null;
  return { generatedAt: new Date().toISOString(), scope: scope.source, modules, surveys, assets, recommendations, approvalKey, contacts, deliveryWindows: Object.fromEntries(windows.map((w) => [w.id, { from: w.deliveryWindowFrom, to: w.deliveryWindowTo, days: w.deliveryDays }])), customerGroups: Object.fromEntries(customers.map((c) => [c.id, c.customerGroup || null])) };
}

module.exports = {
  FieldExecutionError, QUESTION_KINDS, ASSET_TYPES, ASSET_CONDITIONS,
  assertCustomerInScope, normalizeQuestions, validateAnswers,
  createSurvey, updateSurvey, activeSurveys, createSurveyResponse, surveyResults,
  createAsset, moveAsset, createAssetVerification, createServiceRequest, updateServiceRequest, fieldKit,
};
