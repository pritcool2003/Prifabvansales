const db = require('../database');
const integrationService = require('./integrationService');

const asNumber = (value) => Number(value?.toString ? value.toString() : value || 0);

const calculateTotals = (lines = []) => lines.reduce((totals, line) => ({
  totalExVat: totals.totalExVat + (line.lineTotalExVat || 0),
  totalVat: totals.totalVat + (line.vatAmount || 0),
  totalIncVat: totals.totalIncVat + (line.lineTotalIncVat || 0)
}), { totalExVat: 0, totalVat: 0, totalIncVat: 0 });

const calculateLineAmounts = (line) => {
  const qty = Number(line.qty || line.quantity || 1);
  const unitPrice = Number(line.unitPrice || line.unit_price || 0);
  const exVat = line.lineTotalExVat !== undefined
    ? Number(line.lineTotalExVat)
    : qty * unitPrice;
  const vatAmount = line.vatAmount !== undefined
    ? Number(line.vatAmount)
    : Number((exVat * 0.05).toFixed(2));
  return {
    qty,
    unitPrice,
    lineTotalExVat: Number(exVat.toFixed ? exVat.toFixed(2) : exVat),
    vatAmount,
    lineTotalIncVat: line.lineTotalIncVat !== undefined
      ? Number(line.lineTotalIncVat)
      : Number((exVat + vatAmount).toFixed(2))
  };
};

const toLineCreateInput = (line, fallbackDescription) => {
  const amounts = calculateLineAmounts(line);
  return ({
  productId: line.productId,
  description: line.description || fallbackDescription,
  qty: amounts.qty,
  unitPrice: amounts.unitPrice,
  vatClass: line.vatClass || 'STANDARD5',
  vatAmount: amounts.vatAmount,
  lineTotalExVat: amounts.lineTotalExVat,
  lineTotalIncVat: amounts.lineTotalIncVat
});
};

const toLineResponse = (line) => ({
  id: line.id,
  product_id: line.productId,
  product_name: line.product?.name,
  description: line.description,
  qty: line.qty,
  unit_price: asNumber(line.unitPrice),
  vat_amount: asNumber(line.vatAmount),
  line_total: asNumber(line.lineTotalIncVat)
});

const receivables = require('./receivables');

/**
 * M4.4.3 (S2): credit-note financial position, computed on the server in integer fils with the same helpers and definition as
 * receivables.getCustomerBalance(): applied = active (not reversed) allocations; unapplied = total - applied, and only an
 * APPROVED note is customer credit (Pending Approval / Rejected / Cancelled count as 0). Also exposes the originating return.
 */
const creditNoteFinancials = (note) => {
  const total = receivables.toFils(note.totalIncVat);
  const applied = (note.allocations || []).filter((a) => !a.reversedAt).reduce((s, a) => s + receivables.toFils(a.amount), 0);
  const unapplied = note.status === 'Approved' ? Math.max(total - applied, 0) : 0;
  return {
    sales_return_id: note.salesReturnId || null,
    sales_return_number: note.salesReturn?.returnNumber || null,
    applied_amount: receivables.fromFils(applied),
    unapplied_amount: receivables.fromFils(unapplied),
    applied_amount_fils: applied,
    unapplied_amount_fils: unapplied
  };
};

const mapNoteForList = (note, options) => ({
  id: note.id,
  [options.numberField]: note.number,
  customer_id: note.customerId,
  customer_name: note.customer?.name || 'Unknown',
  amount: asNumber(note.totalIncVat),
  reason: options.getReason(note),
  date_issued: note.date.toISOString(),
  original_invoice_id: note.originalInvoiceId,
  original_invoice_no: note.originalInvoice?.invoiceNo,
  approved_by: note.approvedBy?.name,
  approved_at: note.approvedAt?.toISOString(),
  status: note.status,
  lines: note.lines.map(toLineResponse),
  ...(options.withFinancials ? creditNoteFinancials(note) : {})
});

const mapNoteForDetail = (note, options) => ({
  id: note.id,
  [options.numberField]: note.number,
  customer_id: note.customerId,
  customer_name: note.customer?.name,
  amount: asNumber(note.totalIncVat),
  ...(options.includeReason ? { reason: note.reason } : {}),
  date_issued: note.date.toISOString(),
  original_invoice_id: note.originalInvoiceId,
  original_invoice_no: note.originalInvoice?.invoiceNo,
  approved_by: note.approvedBy?.name,
  approved_at: note.approvedAt?.toISOString(),
  status: note.status,
  lines: note.lines,
  ...(options.withFinancials ? creditNoteFinancials(note) : {})
});

const createNote = async ({ modelName, prefix, data, includeReason = false }) => {
  const { customerId, originalInvoiceId, reason, lines = [] } = data;
  if (!originalInvoiceId) {
    const error = new Error('Choose the original invoice (originalInvoiceId is required)');
    error.statusCode = 400;
    throw error;
  }
  if (!reason) {
    const error = new Error('reason is required');
    error.statusCode = 400;
    throw error;
  }

  const originalInvoice = await db.prisma.invoice.findUnique({
    where: { id: originalInvoiceId },
    include: { order: { include: { customer: true } } }
  });
  if (!originalInvoice) {
    const error = new Error('Original invoice not found');
    error.statusCode = 404;
    throw error;
  }
  if (originalInvoice.order?.customerId !== customerId) {
    const error = new Error('Original invoice does not belong to customer');
    error.statusCode = 400;
    throw error;
  }

  // M4.4.1: a note must carry at least one line with a positive quantity and non-negative amounts, and a positive total. Before this
  // check an empty, zero-value or NEGATIVE note was accepted (and a non-numeric price answered 500); approving a negative credit note
  // would have increased what the customer owes.
  const invalid = (message) => { const error = new Error(message); error.statusCode = 400; return error; };
  if (!Array.isArray(lines) || lines.length === 0) throw invalid('At least one line is required');
  const normalizedLines = lines.map((line) => toLineCreateInput(line, reason));
  const badLine = normalizedLines.findIndex((l) => ![l.qty, l.unitPrice, l.vatAmount, l.lineTotalExVat, l.lineTotalIncVat].every(Number.isFinite)
    || l.qty <= 0 || l.unitPrice < 0 || l.vatAmount < 0 || l.lineTotalExVat < 0 || l.lineTotalIncVat < 0);
  if (badLine >= 0) throw invalid(`Line ${badLine + 1} has an invalid quantity or amount`);
  const totals = calculateTotals(normalizedLines);
  if (!(totals.totalIncVat > 0)) throw invalid('The note total must be greater than zero');

  const createData = {
    number: await db.reserveDocumentNumber(prefix),
    customerId,
    originalInvoiceId,
    reason,
    currency: 'AED',
    placeOfSupplyEmirate: originalInvoice.placeOfSupplyEmirate || 'Dubai',
    ...totals,
    status: 'Pending Approval',
    lines: {
      create: normalizedLines
    }
  };

  const note = await db.prisma.$transaction(async (prisma) => {
    const created = await prisma[modelName].create({
      data: createData,
      include: {
        customer: { select: { id: true, name: true, customerCode: true, address: true, officeAddress: true, trn: true } },
        originalInvoice: { select: { id: true, invoiceNo: true, createdAt: true } },
        lines: true
      }
    });

    if (modelName === 'creditNote') {
      await integrationService.createOutboxEvent({
        eventType: integrationService.OUTBOX_EVENT_TYPES.CREDIT_NOTE_CREATED,
        aggregateType: 'CreditNote',
        aggregateId: created.id,
        payload: {
          creditNoteId: created.id,
          number: created.number,
          customerId: created.customerId,
          customerCode: created.customer?.customerCode,
          originalInvoiceId: created.originalInvoiceId,
          originalInvoiceNo: created.originalInvoice?.invoiceNo,
          totalExVat: created.totalExVat,
          totalVat: created.totalVat,
          totalIncVat: created.totalIncVat,
          status: created.status,
          date: created.date
        },
        prisma
      });
    }

    return created;
  });

  return { note, number: note.number };
};

const updateNoteStatus = (modelName, id, status, user) => require('./noteLifecycleService').updateNoteStatus(modelName, id, status, user);

/** Lines typed in the office (security review 2026-12-25): the sums must follow from quantity and price; the browser's totals are not trusted. */
const assertOfficeLines = (data) => {
  const bad = (m) => { throw Object.assign(new Error(m), { statusCode: 400 }); };
  const lines = data && (data.lines || data.items);
  if (!Array.isArray(lines) || !lines.length) return;
  lines.forEach((l, i) => {
    const qty = Number(l.qty ?? l.quantity); const price = Number(l.unitPrice ?? l.unit_price);
    if (!(qty > 0) || !(price >= 0)) bad(`Line ${i + 1}: enter a quantity above 0 and a price`);
    const near = (a, b) => Math.abs(Number(a) - b) <= 0.02;
    const ex = l.lineTotalExVat === undefined ? qty * price : Number(l.lineTotalExVat);
    const vat = l.vatAmount === undefined ? ex * 0.05 : Number(l.vatAmount);
    if (!near(ex, qty * price)) bad(`Line ${i + 1}: the total does not equal quantity × price`);
    if (!near(vat, ex * 0.05) && !near(vat, 0)) bad(`Line ${i + 1}: VAT must be 5% or zero`);
    if (l.lineTotalIncVat !== undefined && !near(l.lineTotalIncVat, ex + vat)) bad(`Line ${i + 1}: the total with VAT is wrong`);
  });
};

module.exports = {
  assertOfficeLines,
  createNote,
  mapNoteForDetail,
  mapNoteForList,
  updateNoteStatus
};
