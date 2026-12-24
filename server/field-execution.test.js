/**
 * Competitor coverage (2026-12-24): surveys/audits and customer assets. Real API process on an isolated scratch database.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const db = require('./database');
const { startApi, caller, login } = require('./test-api');

const run = `fe${Date.now().toString(36)}`;
let seq = 0; const uniq = (p) => `${run}-${p}${++seq}`;
let srv; let call; const tok = {}; const ctx = {}; const c = {};
const ROLES = ['ADMIN', 'SUPERVISOR', 'SALESMAN', 'WAREHOUSE', 'AUDITOR'];

test.before(async () => {
  await db.initializeData();
  const mine = await db.prisma.territory.create({ data: { name: uniq('T-mine') } });
  const other = await db.prisma.territory.create({ data: { name: uniq('T-other') } });
  c.retail = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Retail shop', territoryId: mine.id, customerGroup: 'RETAIL' } });
  c.horeca = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Cafe', territoryId: mine.id, customerGroup: 'HORECA' } });
  c.foreign = await db.prisma.customer.create({ data: { customerCode: uniq('C'), name: 'Other territory', territoryId: other.id, customerGroup: 'RETAIL' } });
  for (const role of ROLES) {
    const email = `${uniq(role)}@example.com`; const password = `Pw-${run}-${role}-Aa1!`;
    const u = await db.prisma.user.create({ data: { email, password: await bcrypt.hash(password, 4), name: `FE ${role}`, role, ...(role === 'SALESMAN' ? { territoryId: mine.id } : {}) } });
    ctx[role] = { id: u.id, email, password };
  }
  srv = await startApi(); call = caller(srv);
  for (const role of ROLES) tok[role] = await login(call, ctx[role].email, ctx[role].password);
});
test.after(async () => { if (srv) await srv.stop(); await db.prisma.$disconnect(); });

const QUESTIONS = [
  { kind: 'YES_NO', prompt: 'Is the chiller clean?', required: true },
  { kind: 'NUMBER', prompt: 'Facings of our brand', minValue: 0, maxValue: 200, required: true },
  { kind: 'SINGLE_CHOICE', prompt: 'Shelf position', options: ['Eye level', 'Top', 'Bottom'] },
  { kind: 'MULTI_CHOICE', prompt: 'Competitors seen', options: ['A', 'B', 'C'] },
  { kind: 'RATING', prompt: 'Store hygiene' },
  { kind: 'TEXT', prompt: 'Comments' },
  { kind: 'PHOTO', prompt: 'Shelf photo' },
];
let survey; let horecaSurvey;

test('survey definition: validated on create; only managers create', async () => {
  const bad = await Promise.all([
    call('POST', '/api/surveys', tok.SUPERVISOR, { title: 'x', questions: [] }),
    call('POST', '/api/surveys', tok.SUPERVISOR, { title: 'x', questions: [{ kind: 'DATE', prompt: 'when' }] }),
    call('POST', '/api/surveys', tok.SUPERVISOR, { title: 'x', questions: [{ kind: 'SINGLE_CHOICE', prompt: 'pick', options: ['only'] }] }),
    call('POST', '/api/surveys', tok.SUPERVISOR, { title: 'x', questions: [{ kind: 'NUMBER', prompt: 'n', minValue: 5, maxValue: 1 }] }),
    call('POST', '/api/surveys', tok.SALESMAN, { title: 'x', questions: QUESTIONS }),
  ]);
  assert.deepEqual(bad.map((r) => `${r.status}:${r.body?.code || ''}`), ['400:QUESTIONS_REQUIRED', '400:INVALID_QUESTION_KIND', '400:INVALID_OPTIONS', '400:INVALID_RANGE', '403:']);
  const r = await call('POST', '/api/surveys', tok.SUPERVISOR, { title: 'Retail audit', questions: QUESTIONS });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  survey = r.body;
  assert.deepEqual(survey.questions.map((q) => q.position), [1, 2, 3, 4, 5, 6, 7]);
  horecaSurvey = (await call('POST', '/api/surveys', tok.ADMIN, { title: 'HORECA only', customerGroup: 'WHOLESALE', questions: [{ kind: 'TEXT', prompt: 'x' }] })).body;
  await call('POST', '/api/surveys', tok.ADMIN, { title: 'Switched off', isActive: false, questions: [{ kind: 'TEXT', prompt: 'x' }] });
});

test('salesman sees only active surveys that apply to his customers', async () => {
  const r = await call('GET', '/api/surveys', tok.SALESMAN);
  const titles = r.body.map((s) => s.title);
  assert.ok(titles.includes('Retail audit'));
  assert.ok(!titles.includes('HORECA only'), 'no customer of his is in WHOLESALE');
  assert.ok(!titles.includes('Switched off'));
});

test('responses: validated against the definition, scoped, idempotent, also through sync push', async () => {
  const q = Object.fromEntries(survey.questions.map((x) => [x.position, x.id]));
  const good = { [q[1]]: true, [q[2]]: 12, [q[3]]: 'Eye level', [q[4]]: ['A', 'C'], [q[5]]: 4, [q[6]]: ' clean ' };
  const crid = uniq('crid');
  const a = await call('POST', `/api/surveys/${survey.id}/responses`, tok.SALESMAN, { clientRequestId: crid, customerId: c.retail.id, answers: good, latitude: 25.2, longitude: 55.3 });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  assert.equal(a.body.answers[q[6]], 'clean');
  const replay = await call('POST', `/api/surveys/${survey.id}/responses`, tok.SALESMAN, { clientRequestId: crid, customerId: c.retail.id, answers: good });
  assert.deepEqual([replay.status, replay.body.id], [200, a.body.id]);

  const errs = await Promise.all([
    call('POST', `/api/surveys/${survey.id}/responses`, tok.SALESMAN, { customerId: c.retail.id, answers: { [q[2]]: 12 } }),
    call('POST', `/api/surveys/${survey.id}/responses`, tok.SALESMAN, { customerId: c.retail.id, answers: { ...good, [q[2]]: 500 } }),
    call('POST', `/api/surveys/${survey.id}/responses`, tok.SALESMAN, { customerId: c.retail.id, answers: { ...good, [q[3]]: 'Floor' } }),
    call('POST', `/api/surveys/${survey.id}/responses`, tok.SALESMAN, { customerId: c.retail.id, answers: { ...good, [q[7]]: 'http://evil.example/x.png' } }),
    call('POST', `/api/surveys/${survey.id}/responses`, tok.SALESMAN, { customerId: c.retail.id, answers: { ...good, 'not-a-question': 1 } }),
    call('POST', `/api/surveys/${survey.id}/responses`, tok.SALESMAN, { customerId: c.foreign.id, answers: good }),
    call('POST', `/api/surveys/${horecaSurvey.id}/responses`, tok.ADMIN, { customerId: c.retail.id, answers: { [horecaSurvey.questions[0].id]: 'x' } }),
  ]);
  assert.deepEqual(errs.map((r) => `${r.status}:${r.body?.code}`), ['400:INVALID_ANSWERS', '400:INVALID_ANSWERS', '400:INVALID_ANSWERS', '400:INVALID_ANSWERS', '400:UNKNOWN_QUESTION', '404:CUSTOMER_NOT_FOUND', '400:SURVEY_NOT_APPLICABLE']);
  assert.deepEqual(errs[0].body.details.errors.map((e) => e.error), ['required']);

  const pushCrid = uniq('push');
  const op = { entity: 'surveyResponses', action: 'create', clientRequestId: pushCrid, payload: { clientRequestId: pushCrid, surveyId: survey.id, customerId: c.horeca.id, answers: { [q[1]]: false, [q[2]]: 3 } } };
  const p1 = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [op] });
  const p2 = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [op] });
  assert.equal(p1.body.results[0].status, 'synced', JSON.stringify(p1.body));
  assert.equal(p2.body.results[0].status, 'synced');
  assert.equal(await db.prisma.surveyResponse.count({ where: { clientRequestId: pushCrid } }), 1);
  const badPush = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [{ ...op, clientRequestId: uniq('bp'), payload: { ...op.payload, clientRequestId: undefined, customerId: c.foreign.id } }] });
  assert.equal(badPush.body.results[0].status, 'failed');
  assert.equal(badPush.body.results[0].code, 'CUSTOMER_NOT_FOUND');
});

test('results aggregate per question; questions are frozen once responses exist', async () => {
  const r = await call('GET', `/api/surveys/${survey.id}/results`, tok.AUDITOR);
  assert.equal(r.status, 200);
  assert.equal(r.body.totalResponses, 2);
  const byPos = Object.fromEntries(r.body.questions.map((x, i) => [i + 1, x]));
  assert.deepEqual([byPos[1].yes, byPos[1].no], [1, 1]);
  assert.equal(byPos[2].average, 7.5);
  assert.equal(byPos[4].counts.A, 1);
  assert.equal((await call('GET', `/api/surveys/${survey.id}/results`, tok.SALESMAN)).status, 403);
  const frozen = await call('PUT', `/api/surveys/${survey.id}`, tok.SUPERVISOR, { questions: [{ kind: 'TEXT', prompt: 'new' }] });
  assert.deepEqual([frozen.status, frozen.body.code], [409, 'SURVEY_HAS_RESPONSES']);
  const renamed = await call('PUT', `/api/surveys/${survey.id}`, tok.SUPERVISOR, { title: 'Retail audit v1' });
  assert.equal(renamed.body.title, 'Retail audit v1');
});

let cooler;
test('assets: register (warehouse/managers), unique code, placement state machine with history', async () => {
  assert.equal((await call('POST', '/api/assets', tok.SALESMAN, { assetCode: 'X', name: 'x', type: 'COOLER' })).status, 403);
  const r = await call('POST', '/api/assets', tok.WAREHOUSE, { assetCode: `${run}-cool-1`, name: 'Visi cooler 400L', type: 'cooler', serialNumber: 'SN1' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  cooler = r.body;
  assert.equal(cooler.assetCode, `${run}-COOL-1`.toUpperCase());
  assert.equal((await call('POST', '/api/assets', tok.WAREHOUSE, { assetCode: `${run}-cool-1`, name: 'dup', type: 'COOLER' })).status, 409);
  assert.equal((await call('POST', '/api/assets', tok.ADMIN, { assetCode: 'Y', name: 'y', type: 'TRUCK' })).body.code, 'INVALID_ASSET_TYPE');
  assert.equal((await call('POST', `/api/assets/${cooler.id}/move`, tok.SUPERVISOR, { action: 'WITHDRAW' })).status, 409);
  assert.equal((await call('POST', `/api/assets/${cooler.id}/move`, tok.SUPERVISOR, { action: 'PLACE' })).body.code, 'CUSTOMER_REQUIRED');
  const placed = await call('POST', `/api/assets/${cooler.id}/move`, tok.SUPERVISOR, { action: 'PLACE', customerId: c.retail.id });
  assert.deepEqual([placed.status, placed.body.status, placed.body.customerId], [200, 'PLACED', c.retail.id]);
});

test('asset checks: salesman verifies only where the asset is placed; purity and condition validated; field kit lists it', async () => {
  const crid = uniq('av');
  const v = await call('POST', `/api/assets/${cooler.id}/verifications`, tok.SALESMAN, { clientRequestId: crid, customerId: c.retail.id, condition: 'good', purityPercent: 85 });
  assert.equal(v.status, 201, JSON.stringify(v.body));
  assert.deepEqual([v.body.present, v.body.condition, v.body.purityPercent], [true, 'GOOD', 85]);
  assert.equal((await call('POST', `/api/assets/${cooler.id}/verifications`, tok.SALESMAN, { clientRequestId: crid, customerId: c.retail.id, condition: 'GOOD' })).status, 200);
  const errs = await Promise.all([
    call('POST', `/api/assets/${cooler.id}/verifications`, tok.SALESMAN, { customerId: c.horeca.id, condition: 'GOOD' }),
    call('POST', `/api/assets/${cooler.id}/verifications`, tok.SALESMAN, { customerId: c.foreign.id, condition: 'GOOD' }),
    call('POST', `/api/assets/${cooler.id}/verifications`, tok.SALESMAN, { customerId: c.retail.id, condition: 'GOOD', purityPercent: 140 }),
    call('POST', `/api/assets/${cooler.id}/verifications`, tok.SALESMAN, { customerId: c.retail.id, condition: 'BROKEN' }),
  ]);
  assert.deepEqual(errs.map((r) => `${r.status}:${r.body.code}`), ['404:ASSET_NOT_FOUND', '404:CUSTOMER_NOT_FOUND', '400:INVALID_PURITY', '400:INVALID_CONDITION']);
  const missing = await call('POST', `/api/assets/${cooler.id}/verifications`, tok.SALESMAN, { customerId: c.retail.id, condition: 'MISSING', present: true });
  assert.equal(missing.body.present, false, 'MISSING always means not present');

  const kit = await call('GET', '/api/mobile/field-kit', tok.SALESMAN);
  assert.equal(kit.status, 200);
  assert.ok(kit.body.assets.some((a) => a.id === cooler.id));
  assert.ok(kit.body.surveys.some((s) => s.id === survey.id));
  assert.equal(kit.body.customerGroups[c.retail.id], 'RETAIL');
  assert.ok(!(c.foreign.id in kit.body.customerGroups));
  const list = await call('GET', '/api/assets', tok.SALESMAN);
  assert.deepEqual(list.body.map((a) => a.id), [cooler.id]);
});

test('service requests: raised from the field (also via sync), status workflow, resolution needs notes', async () => {
  const crid = uniq('sr');
  const p = await call('POST', '/api/sync/push', tok.SALESMAN, { operations: [{ entity: 'assetServiceRequests', action: 'create', clientRequestId: crid, payload: { clientRequestId: crid, assetId: cooler.id, issue: 'Not cooling', priority: 'HIGH' } }] });
  assert.equal(p.body.results[0].status, 'synced', JSON.stringify(p.body));
  const sr = await db.prisma.assetServiceRequest.findUnique({ where: { clientRequestId: crid } });
  assert.match(sr.requestNumber, /^ASR-\d{8}-[A-Z0-9]{6}$/);
  assert.equal(sr.customerId, c.retail.id);
  const steps = [];
  steps.push(await call('PATCH', `/api/assets/service-requests/${sr.id}`, tok.SALESMAN, { status: 'IN_PROGRESS' }));
  steps.push(await call('PATCH', `/api/assets/service-requests/${sr.id}`, tok.WAREHOUSE, { status: 'IN_PROGRESS' }));
  steps.push(await call('PATCH', `/api/assets/service-requests/${sr.id}`, tok.WAREHOUSE, { status: 'RESOLVED' }));
  steps.push(await call('PATCH', `/api/assets/service-requests/${sr.id}`, tok.WAREHOUSE, { status: 'RESOLVED', resolutionNotes: 'Gas refilled' }));
  steps.push(await call('PATCH', `/api/assets/service-requests/${sr.id}`, tok.WAREHOUSE, { status: 'IN_PROGRESS' }));
  assert.deepEqual(steps.map((r) => r.status), [403, 200, 400, 200, 409]);
  assert.ok(steps[3].body.resolvedAt);
  const withdraw = await call('POST', `/api/assets/${cooler.id}/move`, tok.SUPERVISOR, { action: 'SEND_TO_SERVICE', reason: 'compressor' });
  assert.deepEqual([withdraw.body.status, withdraw.body.customerId], ['UNDER_SERVICE', null]);
  const detail = await call('GET', `/api/assets/${cooler.id}`, tok.ADMIN);
  assert.deepEqual(detail.body.movements.map((m) => m.action), ['SEND_TO_SERVICE', 'PLACE']);
  assert.equal((await call('GET', `/api/assets/${cooler.id}`, tok.SALESMAN)).status, 404, 'no longer at one of his customers');
  assert.ok(await db.prisma.auditLog.count({ where: { entity: 'Asset', entityId: cooler.id } }) >= 3);
});
