/**
 * AI features (2026-12-24), all through aiService (licence, provider, UAE PDPL checks, logging). Every result is a draft that a
 * person confirms: shelf counts, order lines and cheque fields are never saved as fact by the AI.
 */
const db = require('../database');
const ai = require('./aiService');

const int = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 && n < 100000 ? n : null; };
const money = (v) => { const n = Number(String(v ?? '').replace(/[^0-9.]/g, '')); return Number.isFinite(n) && n > 0 && n < 1e9 ? Math.round(n * 100) / 100 : null; };
const text = (v, max = 200) => (v === null || v === undefined || v === '' ? null : String(v).slice(0, max));

/** Order lines from the model -> matched draft lines (unmatched lines are kept, for the user to pick a product). */
function draftLines(raw, rows) {
  const lines = (Array.isArray(raw) ? raw : []).slice(0, 100).map((l) => {
    const qty = int(l.quantity ?? l.qty);
    const m = ai.matchProduct(l, rows);
    return { asWritten: text(l.name || l.description || l.text, 200), itemCode: text(l.itemCode || l.code, 64), unit: text(l.unit, 30), quantity: qty,
      productId: m.product?.id || null, productName: m.product?.name || null, productItemCode: m.product?.itemCode || null, unitPrice: m.product ? Number(m.product.price) : null, matchConfidence: m.confidence };
  }).filter((l) => l.quantity && (l.asWritten || l.itemCode));
  return { lines, unmatched: lines.filter((l) => !l.productId).length };
}

const ORDER_RULES = 'Return only JSON: {"lines":[{"itemCode":string|null,"name":string,"quantity":number,"unit":string|null}],"customerName":string|null,"reference":string|null,"notes":string|null}. '
  + 'Use the item code from the catalogue when you are sure which product is meant; otherwise give the name as written. Never invent products or quantities. '
  + 'Units such as carton, box, case, pack or piece go in "unit"; quantity is the number written. Text may be English, Arabic, Hindi or Urdu.';

async function orderFromText(input, user) {
  const raw = String(input.text || '').trim();
  if (raw.length < 3 || raw.length > 4000) throw new ai.AiError('Enter the order as text (3 to 4000 characters)', 400, 'INVALID_TEXT');
  const rows = await ai.catalogue();
  const clean = ai.redact(raw);
  const out = await ai.run('ORDER_FROM_TEXT', {
    user, inputSummary: `text ${clean.length} chars; catalogue ${rows.length} products`,
    system: `You turn a salesman's spoken or typed order into order lines for a UAE FMCG distributor. ${ORDER_RULES}`,
    parts: [{ text: `Catalogue (item code | name | barcode):\n${ai.catalogueText(rows)}\n\nOrder:\n${clean}` }],
    parse: (j) => ({ ...draftLines(j.lines, rows), notes: text(j.notes, 500) }),
  });
  return { aiCallId: out.logId, provider: out.provider, dataLocation: out.dataLocation, requiresConfirmation: true, ...out.result };
}

async function orderFromDocument(file, user) {
  if (!file?.buffer) throw new ai.AiError('Attach a photo or PDF', 400, 'FILE_REQUIRED');
  const rows = await ai.catalogue();
  const isPdf = file.mimetype === 'application/pdf';
  const out = await ai.run('ORDER_FROM_DOCUMENT', {
    user, inputSummary: `${isPdf ? 'pdf' : 'image'} ${Math.round(file.buffer.length / 1024)} KB; catalogue ${rows.length} products`,
    system: `You read purchase orders, LPOs and handwritten order lists for a UAE FMCG distributor. ${ORDER_RULES} Do not copy personal phone numbers or emails into the answer.`,
    parts: [isPdf ? { pdf: file.buffer } : { image: file.buffer, mimeType: file.mimetype }, { text: `Catalogue (item code | name | barcode):\n${ai.catalogueText(rows)}\n\nRead the order in this document.` }],
    parse: (j) => ({ ...draftLines(j.lines, rows), customerName: text(j.customerName), reference: text(j.reference, 100), notes: text(j.notes, 500) }),
  });
  return { aiCallId: out.logId, provider: out.provider, dataLocation: out.dataLocation, requiresConfirmation: true, ...out.result };
}

async function readCheque(file, user) {
  if (!file?.buffer || !String(file.mimetype).startsWith('image/')) throw new ai.AiError('Attach a photo of the cheque', 400, 'FILE_REQUIRED');
  const out = await ai.run('CHEQUE_READING', {
    user, inputSummary: `cheque image ${Math.round(file.buffer.length / 1024)} KB`,
    system: 'You read UAE bank cheques. Return only JSON: {"bankName":string|null,"chequeNumber":string|null,"chequeDate":"YYYY-MM-DD"|null,"amountFigures":number|null,"amountWords":string|null,"payee":string|null,"drawer":string|null}. '
      + 'Copy what is written; use null for anything you cannot read. Do not return the account number or IBAN.',
    parts: [{ image: file.buffer, mimeType: file.mimetype }, { text: 'Read this cheque.' }],
    parse: (j) => {
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(j.chequeDate || '')) ? j.chequeDate : null;
      const r = { bankName: text(j.bankName, 100), chequeNumber: text(String(j.chequeNumber ?? '').replace(/[^0-9]/g, '') || null, 20), chequeDate: date, amount: money(j.amountFigures), amountWords: text(j.amountWords, 300), payee: text(j.payee, 200), drawer: text(j.drawer, 200) };
      const warnings = [];
      if (!r.amount) warnings.push('Amount could not be read');
      if (r.amount && !r.amountWords) warnings.push('Amount in words could not be read: check the figures against the cheque');
      if (date && new Date(`${date}T00:00:00+04:00`) > new Date(Date.now() + 86400000)) warnings.push('Post-dated cheque');
      return { ...r, warnings };
    },
  });
  return { aiCallId: out.logId, provider: out.provider, dataLocation: out.dataLocation, requiresConfirmation: true, ...out.result };
}

async function recognizeShelf(file, { visitId, photoUrl }, user) {
  if (!file?.buffer || !String(file.mimetype).startsWith('image/')) throw new ai.AiError('Attach a shelf photo', 400, 'FILE_REQUIRED');
  const rows = await ai.catalogue();
  const out = await ai.run('SHELF_RECOGNITION', {
    user, inputSummary: `shelf image ${Math.round(file.buffer.length / 1024)} KB; catalogue ${rows.length} products`,
    system: 'You audit retail shelves for a UAE FMCG distributor. Count the facings (front-row units) of our products from the catalogue that are visible. '
      + 'Return only JSON: {"products":[{"itemCode":string|null,"name":string,"facings":number,"priceSeen":number|null}],"competitorFacings":number|null,"emptySlots":number|null,"notes":string|null}. '
      + 'Count only what you can see; do not guess hidden products. Ignore people in the photo.',
    parts: [{ image: file.buffer, mimeType: file.mimetype }, { text: `Our catalogue (item code | name | barcode):\n${ai.catalogueText(rows)}` }],
    parse: (j) => {
      const products = (Array.isArray(j.products) ? j.products : []).slice(0, 100).map((p) => {
        const m = ai.matchProduct(p, rows);
        return { asSeen: text(p.name, 200), productId: m.product?.id || null, productName: m.product?.name || null, facings: int(p.facings) ?? 0, priceSeen: money(p.priceSeen), matchConfidence: m.confidence };
      });
      const ours = products.filter((p) => p.productId).reduce((s, p) => s + p.facings, 0);
      const comp = int(j.competitorFacings);
      return { products, ownFacings: ours, competitorFacings: comp, shareOfShelfPercent: comp !== null && ours + comp > 0 ? Math.round((ours / (ours + comp)) * 1000) / 10 : null, emptySlots: int(j.emptySlots), notes: text(j.notes, 500) };
    },
  });
  // kept as an unconfirmed analysis; the merchandiser confirms or corrects before it counts in shelf reports
  const analysis = await db.prisma.shelfAnalysis.create({ data: { visitId: visitId || undefined, imageUrl: photoUrl || 'not-stored', status: 'AI_SUGGESTED', results: JSON.stringify({ aiCallId: out.logId, ...out.result }) } });
  return { aiCallId: out.logId, analysisId: analysis.id, provider: out.provider, dataLocation: out.dataLocation, requiresConfirmation: true, ...out.result };
}

/** Merchandiser confirms (optionally corrected) shelf counts. */
async function confirmShelf(analysisId, input, user) {
  const a = await db.prisma.shelfAnalysis.findUnique({ where: { id: analysisId } });
  if (!a) throw new ai.AiError('Analysis not found', 404, 'NOT_FOUND');
  const prev = JSON.parse(a.results || '{}');
  const products = Array.isArray(input.products) ? input.products.slice(0, 100).map((p) => ({ productId: text(p.productId, 64), facings: int(p.facings) ?? 0 })).filter((p) => p.productId) : null;
  const confirmed = { ...prev, confirmed: { by: user?.userId || null, at: new Date().toISOString(), products: products || prev.products, competitorFacings: input.competitorFacings === undefined ? prev.competitorFacings : int(input.competitorFacings), corrected: Boolean(products) } };
  await db.prisma.shelfAnalysis.update({ where: { id: analysisId }, data: { status: 'CONFIRMED', results: JSON.stringify(confirmed) } });
  if (prev.aiCallId) await ai.decide(prev.aiCallId, !products, user).catch(() => undefined);
  return { id: analysisId, status: 'CONFIRMED', corrected: Boolean(products) };
}

module.exports = { orderFromText, orderFromDocument, readCheque, recognizeShelf, confirmShelf, draftLines };
