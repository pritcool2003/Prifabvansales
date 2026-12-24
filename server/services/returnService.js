const db = require('../database');
const { calculateInvoice, calculateLine, proportionalCredit, roundCurrency } = require('./vatService');

class ReturnServiceError extends Error {
  constructor(message, statusCode = 400, code = 'RETURN_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
  Calculates returns and credit note financials by referencing original invoice items,
  reversing original selling prices, promotional discounts, and VAT classes.
  Uses vatService.js for 100% financial consistency.
 */
async function calculateReturnFinancials({ invoiceId, orderId, items = [] }, prisma = db.prisma) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new ReturnServiceError('Return items must be a non-empty array');
  }

  // 1. Fetch original invoice/order if referenced
  let originalInvoice = null;
  const targetInvoiceId = invoiceId || orderId;

  if (targetInvoiceId) {
    originalInvoice = await prisma.invoice.findFirst({
      where: {
        OR: [
          { id: targetInvoiceId },
          { invoiceNo: targetInvoiceId },
          { orderId: targetInvoiceId }
        ]
      },
      include: {
        order: {
          include: {
            orderItems: {
              include: { product: true }
            }
          }
        }
      }
    });
  }

  // 2. Fetch products details for items to resolve fallback VAT classes
  const productIds = items.map((i) => i.productId || i.product_id).filter(Boolean);
  const productsMap = new Map();
  if (productIds.length > 0) {
    const products = await prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, vatClass: true, price: true }
    });
    products.forEach((p) => productsMap.set(p.id, p));
  }

  // Quantities already credited on this invoice (non-rejected returns) for cumulative proportional VAT credit.
  const priorQty = new Map();
  if (originalInvoice) {
    const prior = await prisma.returnItem.findMany({
      where: { salesReturn: { invoiceId: originalInvoice.id, status: { not: 'REJECTED' } } },
      select: { productId: true, quantity: true }
    });
    for (const row of prior) priorQty.set(row.productId, (priorQty.get(row.productId) || 0) + row.quantity);
  }
  const originals = new Map(); // productId -> { exVat, vat, qty } of the original invoiced line

  // 3. Match items to original invoice items or product defaults
  const calcLines = items.map((item) => {
    const productId = item.productId || item.product_id;
    const qty = Number(item.quantity || 0);
    if (qty <= 0) throw new ReturnServiceError(`Invalid quantity for returned item ${productId}`);

    let unitPrice = Number(item.unitPrice ?? item.unit_price ?? item.price ?? 0);
    let vatClass = item.vatClass || item.vat_class || null;

    if (originalInvoice && originalInvoice.order && Array.isArray(originalInvoice.order.orderItems)) {
      const origItem = originalInvoice.order.orderItems.find((i) => i.productId === productId);
      if (origItem) {
        // Reverse exact net price per unit paid on original invoice
        const origQty = Number(origItem.quantity || 1);
        const origTotalPrice = Number(origItem.totalPrice || (origItem.unitPrice * origQty));
        unitPrice = roundCurrency(origTotalPrice / origQty);
        if (origQty > 0 && !originals.has(productId)) {
          const vc = (origItem.product && origItem.product.vatClass) || 'STANDARD5';
          originals.set(productId, { exVat: origTotalPrice, vat: calculateLine({ quantity: 1, unitPrice: origTotalPrice, vatClass: vc }).vatAmount, qty: origQty });
        }

        if (origItem.product && origItem.product.vatClass) {
          vatClass = origItem.product.vatClass;
        }
      }
    }

    if (!vatClass && productsMap.has(productId)) {
      vatClass = productsMap.get(productId).vatClass;
    }

    if (!vatClass) {
      vatClass = 'STANDARD5';
    }

    return {
      productId,
      quantity: qty,
      unitPrice,
      discount: 0,
      vatClass,
    };
  });

  // 4. Delegate to vatService for half-up rounded calculation
  const calculatedInvoice = calculateInvoice(calcLines);
  // Lines that trace back to the original invoice use cumulative proportional credit (see vatService.proportionalCredit)
  const runningPrior = new Map();
  calcLines.forEach((line, i) => {
    const orig = originals.get(line.productId);
    if (!orig) return;
    const already = (priorQty.get(line.productId) || 0) + (runningPrior.get(line.productId) || 0);
    Object.assign(calculatedInvoice.lines[i], proportionalCredit({ origExVat: orig.exVat, origVat: orig.vat, origQty: orig.qty, priorQty: already, qty: line.quantity }));
    runningPrior.set(line.productId, (runningPrior.get(line.productId) || 0) + line.quantity);
  });
  calculatedInvoice.subtotal = roundCurrency(calculatedInvoice.lines.reduce((s, l) => s + l.totalExVat, 0));
  calculatedInvoice.taxTotal = roundCurrency(calculatedInvoice.lines.reduce((s, l) => s + l.vatAmount, 0));
  calculatedInvoice.grandTotal = roundCurrency(calculatedInvoice.subtotal + calculatedInvoice.taxTotal);

  const normalizedItems = calcLines.map((line, index) => {
    const calcLine = calculatedInvoice.lines[index];
    const rawInput = items[index];
    return {
      productId: line.productId,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      totalPrice: calcLine.totalExVat,
      vatAmount: calcLine.vatAmount,
      totalIncVat: calcLine.totalIncVat,
      vatClass: line.vatClass,
      reason: rawInput.reason || 'RETURN',
      condition: rawInput.condition || 'GOOD'
    };
  });

  return {
    subtotal: calculatedInvoice.subtotal,
    totalVat: calculatedInvoice.taxTotal,
    totalAmount: calculatedInvoice.subtotal, // Taxable subtotal
    grandTotal: calculatedInvoice.grandTotal, // Total credit note value including VAT
    items: normalizedItems
  };
}

/**
 * Creates sales return & credit note with exact original invoice VAT calculation.
 */
async function createSalesReturn(payload, user, options = {}) {
  const prisma = options.prisma || db.prisma;
  const customerId = payload.customerId || payload.customer_id;
  const invoiceId = payload.invoiceId || payload.invoice_id || null;
  const orderId = payload.orderId || payload.order_id || null;
  const salesmanId = user?.userId || payload.salesmanId || payload.salesman_id;
  const items = payload.items || payload.return_items || [];

  if (!customerId) throw new ReturnServiceError('Customer ID is required');

  const targetRef = invoiceId || orderId;
  let resolvedInvoice = null;
  if (targetRef) {
    resolvedInvoice = await prisma.invoice.findFirst({
      where: { deletedAt: null, OR: [{ id: targetRef }, { invoiceNo: targetRef }, { orderId: targetRef }] },
      include: { order: { select: { customerId: true } }, invoiceItems: true }
    });
    if (!resolvedInvoice) throw new ReturnServiceError('Original invoice not found', 404, 'INVOICE_NOT_FOUND');
    if (resolvedInvoice.order?.customerId !== customerId) {
      throw new ReturnServiceError('Invoice does not belong to this customer', 409, 'INVOICE_CUSTOMER_MISMATCH');
    }

    // A product cannot be returned more often than it was invoiced (counting every non-rejected prior return).
    const prior = await prisma.returnItem.findMany({
      where: { salesReturn: { invoiceId: resolvedInvoice.id, status: { not: 'REJECTED' } } },
      select: { productId: true, quantity: true }
    });
    const invoiced = new Map();
    for (const line of resolvedInvoice.invoiceItems) invoiced.set(line.productId, (invoiced.get(line.productId) || 0) + line.qty);
    const returning = new Map();
    for (const row of prior) returning.set(row.productId, (returning.get(row.productId) || 0) + row.quantity);
    const requestedNow = new Map();
    for (const item of items) {
      const pid = item.productId || item.product_id;
      requestedNow.set(pid, (requestedNow.get(pid) || 0) + Number(item.quantity || 0));
    }
    for (const [pid, qty] of requestedNow) {
      const sold = invoiced.get(pid) || 0;
      const already = returning.get(pid) || 0;
      if (qty + already > sold) {
        throw new ReturnServiceError(`Return quantity exceeds invoiced quantity for product ${pid}: invoiced ${sold}, already returned ${already}, now ${qty}`, 409, 'OVER_RETURN');
      }
    }
  } else if (String(process.env.RETURN_REQUIRE_INVOICE || '').toLowerCase() === 'true') {
    throw new ReturnServiceError('Returns must reference the original invoice', 400, 'INVOICE_REQUIRED');
  }

  const financials = await calculateReturnFinancials({ invoiceId: resolvedInvoice?.id || null, orderId: null, items }, prisma);

  const returnNumber = payload.returnNumber || payload.return_number || await require('./inventoryService').nextNumber(prisma, 'RT', 'RET-');

  const evidenceUrl = payload.photo_url || payload.photoUrl || payload.evidenceUrl;
  const notes = [payload.notes, resolvedInvoice ? '' : 'NO INVOICE REFERENCE', evidenceUrl ? `Evidence photo: ${evidenceUrl}` : ''].filter(Boolean).join('\n');

  const salesReturn = await prisma.salesReturn.create({
    data: {
      returnNumber,
      clientRequestId: payload.clientRequestId || null,
      customerId,
      invoiceId: resolvedInvoice?.id || null,
      orderId: resolvedInvoice ? resolvedInvoice.orderId : orderId,
      salesmanId,
      status: 'PENDING',
      reason: payload.reason || 'Sales Return',
      notes,
      totalAmount: financials.grandTotal, // Total credit note value
      totalVat: financials.totalVat,
      items: {
        create: financials.items.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          totalPrice: item.totalPrice,
          reason: item.reason,
          condition: item.condition
        }))
      }
    },
    include: {
      items: true,
      customer: true
    }
  });

  // Return authorisation thresholds (2026-12-24): within the limits -> approved automatically; otherwise it waits for a supervisor.
  const authorization = await authorizeReturn(salesReturn, prisma);
  if (authorization.autoApproved) {
    const approved = await require('./inventoryService').approveSalesReturn(salesReturn.id, 'APPROVED', { userId: undefined, role: 'SYSTEM' });
    return { ...salesReturn, status: approved.status, approvedAt: approved.approvedAt, creditNote: approved.creditNote, authorization };
  }
  return { ...salesReturn, authorization };
}

/** Decides whether a new return is within the automatic-approval limits (settings key returns.authorization). */
async function authorizeReturn(salesReturn, prisma = db.prisma) {
  const policy = await require('./settingsService').get('returns.authorization', prisma);
  const maxValue = policy.autoApproveMaxValue === null || policy.autoApproveMaxValue === undefined ? null : Number(policy.autoApproveMaxValue);
  const maxUnits = policy.autoApproveMaxUnits === null || policy.autoApproveMaxUnits === undefined ? null : Number(policy.autoApproveMaxUnits);
  const value = Number(salesReturn.totalAmount || 0);
  const units = (salesReturn.items || []).reduce((s, i) => s + Number(i.quantity || 0), 0);
  const limits = { autoApproveMaxValue: maxValue, autoApproveMaxUnits: maxUnits };
  const out = (autoApproved, reason) => ({ autoApproved, reason, value, units, limits });
  if (maxValue === null && maxUnits === null) return out(false, 'No automatic approval limit is set; a supervisor approves every return');
  if (!salesReturn.invoiceId) return out(false, 'Return has no invoice reference');
  if (maxValue !== null && value > maxValue) return out(false, `Value ${value.toFixed(2)} AED is above the limit of ${maxValue.toFixed(2)} AED`);
  if (maxUnits !== null && units > maxUnits) return out(false, `${units} units is above the limit of ${maxUnits} units`);
  return out(true, 'Within the automatic approval limits');
}

module.exports = {
  ReturnServiceError,
  calculateReturnFinancials,
  createSalesReturn,
  authorizeReturn
};
