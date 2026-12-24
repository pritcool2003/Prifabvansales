/**
 * AI gateway (2026-12-24). Every AI feature goes through here, so the legal controls apply to all of them:
 *  - licence: the AI_ASSIST module must be licensed (licenceService)
 *  - provider: ANTHROPIC (Claude API) or OPENAI_COMPATIBLE (for example Azure OpenAI in a UAE region, or a model hosted in the UAE).
 *    The API key comes from the AI_API_KEY environment variable, never from the browser. There is no mock: without a provider
 *    the features answer 503 AI_NOT_CONFIGURED instead of inventing results.
 *  - UAE PDPL: an administrator must record where the provider processes data (UAE / OUTSIDE_UAE), the legal basis for any
 *    processing outside the UAE (Articles 22/23), and that the provider contract excludes training on customer data.
 *  - each feature is switched on separately; text is stripped of phone numbers, emails, Emirates IDs and IBANs before it is sent
 *  - every call is logged (feature, provider, data location, a summary of the input - never the image itself - and the result);
 *    the user's accept / correct decision is recorded too. Results are suggestions: nothing is saved as fact until a person confirms.
 */
const db = require('../database');
const licence = require('./licenceService');

class AiError extends Error {
  constructor(message, statusCode = 400, code = 'AI_ERROR') { super(message); this.statusCode = statusCode; this.code = code; }
}

const FEATURES = Object.freeze({
  SHELF_RECOGNITION: 'Shelf photo recognition',
  ORDER_FROM_TEXT: 'Order from typed or dictated text',
  ORDER_FROM_DOCUMENT: 'Order from a photo or PDF (handwritten list, LPO)',
  CHEQUE_READING: 'Cheque reading',
});
const PROVIDERS = ['NONE', 'ANTHROPIC', 'OPENAI_COMPATIBLE'];
const TIMEOUT_MS = () => Math.max(5000, Number(process.env.AI_TIMEOUT_MS) || 45000);

async function settings() {
  const s = await db.prisma.aISettings.findFirst();
  const provider = s && PROVIDERS.includes(s.provider) ? s.provider : 'NONE';
  return { row: s, provider, model: s?.model || process.env.AI_MODEL || null, baseUrl: s?.modelUrl || null, apiKey: process.env.AI_API_KEY || null };
}

/** What blocks a feature right now (empty list = ready). */
async function readiness(feature) {
  const s = await settings();
  const problems = [];
  if (!(await licence.isEnabled('AI_ASSIST'))) problems.push({ code: 'MODULE_NOT_ENABLED', message: 'The AI assistant module is not in this installation\'s licence' });
  if (s.provider === 'NONE') problems.push({ code: 'AI_NOT_CONFIGURED', message: 'No AI provider is configured' });
  if (s.provider !== 'NONE' && !s.apiKey) problems.push({ code: 'AI_NOT_CONFIGURED', message: 'AI_API_KEY is not set on the server' });
  if (s.provider !== 'NONE' && !s.model) problems.push({ code: 'AI_NOT_CONFIGURED', message: 'No model name is configured' });
  if (s.provider === 'OPENAI_COMPATIBLE' && !s.baseUrl) problems.push({ code: 'AI_NOT_CONFIGURED', message: 'The provider URL is required for an OpenAI-compatible provider' });
  const r = s.row || {};
  if (!r.dataLocation) problems.push({ code: 'AI_COMPLIANCE_INCOMPLETE', message: 'Record where the AI provider processes data (UAE or outside the UAE)' });
  if (r.dataLocation === 'OUTSIDE_UAE' && !r.transferBasis) problems.push({ code: 'AI_COMPLIANCE_INCOMPLETE', message: 'Record the legal basis for processing outside the UAE (PDPL Articles 22 and 23)' });
  if (!r.noTrainingConfirmed) problems.push({ code: 'AI_COMPLIANCE_INCOMPLETE', message: 'Confirm that the provider contract excludes training on your data' });
  if (feature && !(r.enabledFeatures || []).includes(feature)) problems.push({ code: 'AI_FEATURE_OFF', message: `${FEATURES[feature] || feature} is switched off` });
  return problems;
}

async function assertReady(feature) {
  const problems = await readiness(feature);
  if (problems.length) {
    const p = problems[0];
    const status = p.code === 'MODULE_NOT_ENABLED' ? 403 : p.code === 'AI_FEATURE_OFF' ? 403 : p.code === 'AI_COMPLIANCE_INCOMPLETE' ? 409 : 503;
    const e = new AiError(p.message, status, p.code); e.problems = problems; throw e;
  }
  return settings();
}

/** Removes personal identifiers from text before it leaves the server. */
function redact(text) {
  return String(text || '')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\b784-?\d{4}-?\d{7}-?\d\b/g, '[emirates-id]')
    .replace(/\bAE\d{2}\s?(?:\d{4}\s?){4}\d{3}\b/gi, '[iban]')
    .replace(/(?:\+|00)971[\s-]?\d{1,2}[\s-]?\d{3}[\s-]?\d{4}\b/g, '[phone]')
    .replace(/\b0(?:5\d|[2-9])[\s-]?\d{3}[\s-]?\d{4}\b/g, '[phone]');
}

function extractJson(text) {
  const t = String(text || '');
  const start = t.indexOf('{'); const end = t.lastIndexOf('}');
  if (start < 0 || end <= start) throw new AiError('The AI answer was not in the expected format', 502, 'AI_BAD_RESPONSE');
  try { return JSON.parse(t.slice(start, end + 1)); } catch { throw new AiError('The AI answer was not valid JSON', 502, 'AI_BAD_RESPONSE'); }
}

async function postJson(url, headers, body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS());
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctrl.signal });
    const text = await r.text();
    if (!r.ok) throw new AiError(`AI provider error ${r.status}`, 502, 'AI_PROVIDER_ERROR');
    try { return JSON.parse(text); } catch { throw new AiError('AI provider sent an unreadable answer', 502, 'AI_PROVIDER_ERROR'); }
  } catch (e) {
    if (e.name === 'AbortError') throw new AiError('The AI provider did not answer in time', 504, 'AI_TIMEOUT');
    if (e instanceof AiError) throw e;
    throw new AiError('The AI provider could not be reached', 502, 'AI_PROVIDER_UNREACHABLE');
  } finally { clearTimeout(timer); }
}

/** One model call. parts: [{ text }] | [{ image: Buffer, mimeType }] | [{ pdf: Buffer }] */
async function callModel(s, { system, parts, maxTokens = 2000 }) {
  if (s.provider === 'ANTHROPIC') {
    const content = parts.map((p) => (p.text !== undefined ? { type: 'text', text: p.text }
      : p.pdf ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: p.pdf.toString('base64') } }
        : { type: 'image', source: { type: 'base64', media_type: p.mimeType, data: p.image.toString('base64') } }));
    const base = (s.baseUrl || 'https://api.anthropic.com').replace(/\/+$/, '');
    const r = await postJson(`${base}/v1/messages`, { 'x-api-key': s.apiKey, 'anthropic-version': '2023-06-01' }, { model: s.model, max_tokens: maxTokens, system, messages: [{ role: 'user', content }] });
    return (r.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  }
  if (s.provider === 'OPENAI_COMPATIBLE') {
    if (parts.some((p) => p.pdf)) throw new AiError('This provider cannot read PDF files; send a photo instead', 415, 'AI_PDF_UNSUPPORTED');
    const content = parts.map((p) => (p.text !== undefined ? { type: 'text', text: p.text } : { type: 'image_url', image_url: { url: `data:${p.mimeType};base64,${p.image.toString('base64')}` } }));
    const base = s.baseUrl.replace(/\/+$/, '');
    const r = await postJson(`${base}/chat/completions`, { authorization: `Bearer ${s.apiKey}`, 'api-key': s.apiKey }, { model: s.model, max_tokens: maxTokens, temperature: 0, messages: [{ role: 'system', content: system }, { role: 'user', content }] });
    return r.choices?.[0]?.message?.content || '';
  }
  throw new AiError('No AI provider is configured', 503, 'AI_NOT_CONFIGURED');
}

/** Runs a feature: checks, call, parse, log. Returns { logId, result }. */
async function run(feature, { user, system, parts, inputSummary, parse }) {
  let s;
  try { s = await assertReady(feature); } catch (e) {
    await db.prisma.aiCallLog.create({ data: { feature, userId: user?.userId || null, provider: 'NONE', status: 'BLOCKED', error: e.code, inputSummary } }).catch(() => undefined);
    throw e;
  }
  const started = Date.now();
  const base = { feature, userId: user?.userId || null, provider: s.provider, model: s.model, dataLocation: s.row?.dataLocation || null, inputSummary };
  try {
    const text = await callModel(s, { system, parts });
    const result = parse(extractJson(text));
    const log = await db.prisma.aiCallLog.create({ data: { ...base, status: 'OK', output: result, latencyMs: Date.now() - started } });
    return { logId: log.id, result, provider: s.provider, dataLocation: s.row?.dataLocation || null };
  } catch (e) {
    await db.prisma.aiCallLog.create({ data: { ...base, status: 'ERROR', error: String(e.code || e.message).slice(0, 200), latencyMs: Date.now() - started } }).catch(() => undefined);
    throw e;
  }
}

/** The user's decision on a suggestion (accepted as is, or corrected / rejected). */
async function decide(logId, accepted, user) {
  const log = await db.prisma.aiCallLog.findUnique({ where: { id: logId } });
  if (!log || (log.userId && user?.userId !== log.userId && !['ADMIN', 'SUPERVISOR', 'ACCOUNTANT'].includes(user?.role))) throw new AiError('AI result not found', 404, 'NOT_FOUND');
  return db.prisma.aiCallLog.update({ where: { id: logId }, data: { accepted: Boolean(accepted), decidedAt: new Date() }, select: { id: true, accepted: true, decidedAt: true } });
}

/* --------------------------------------------------------- catalogue */

const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const tokens = (s) => new Set(norm(s).split(' ').filter((t) => t.length > 1));

async function catalogue(limit = 400) {
  const rows = await db.prisma.product.findMany({ where: { deletedAt: null, status: 'active' }, select: { id: true, name: true, itemCode: true, barcode: true, price: true }, orderBy: { name: 'asc' }, take: limit });
  return rows;
}
const catalogueText = (rows) => rows.map((p) => `${p.itemCode || p.id} | ${p.name}${p.barcode ? ` | ${p.barcode}` : ''}`).join('\n');

/** Matches a model line (code and/or name) to a product. Code or barcode match = 1.0; otherwise word overlap. */
function matchProduct(line, rows) {
  const code = String(line.itemCode || line.code || '').trim().toLowerCase();
  if (code) {
    const hit = rows.find((p) => (p.itemCode && p.itemCode.toLowerCase() === code) || (p.barcode && p.barcode.toLowerCase() === code));
    if (hit) return { product: hit, confidence: 1 };
  }
  const want = tokens(line.name || line.description || line.text);
  if (!want.size) return { product: null, confidence: 0 };
  let best = null; let score = 0;
  for (const p of rows) {
    const have = tokens(p.name);
    const inter = [...want].filter((t) => have.has(t)).length;
    const j = inter / (want.size + have.size - inter);
    if (j > score) { score = j; best = p; }
  }
  return score >= 0.34 ? { product: best, confidence: Math.round(score * 100) / 100 } : { product: null, confidence: Math.round(score * 100) / 100 };
}

module.exports = { AiError, FEATURES, PROVIDERS, settings, readiness, assertReady, redact, extractJson, callModel, run, decide, catalogue, catalogueText, matchProduct };
