const db = require('../database');
const receivables = require('./receivables');
const { roundCurrency } = require('./vatService');

class SyncConflictError extends Error {
  constructor(code, message, details = {}, statusCode = 409) {
    super(message);
    this.code = code;
    this.details = details;
    this.statusCode = statusCode;
  }
}

const toNumber = (value) => Number(value || 0);

const pricing = require('./pricingService');

// Office roles may give line and order discounts (stored and invoiced as submitted). Every other caller (salesman, sync,
// back-order follow-up by a supervisor, stock-conflict approval posted as the salesman) is "non-office": discounts are refused.
const OFFICE_ROLES = new Set(['ADMIN', 'ACCOUNTANT']);
const isOfficeUser = (user) => OFFICE_ROLES.has(user?.role);
const money2 = (v) => Number(v).toFixed(2);
const isBlank = (v) => v === undefined || v === null;
// A discount value that means "no discount": absent, null or numeric zero.
const isNoDiscount = (v) => isBlank(v) || (typeof v === 'number' && v === 0) || (typeof v === 'string' && v.trim() !== '' && Number(v) === 0);
const finiteNumber = (v) => (typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN));

const lineError = (code, message, statusCode, details, evidence) => {
  const error = new SyncConflictError(code, message, details, statusCode);
  // Evidence for audit trails (stock-conflict approval); not part of the API response contract.
  Object.defineProperty(error, 'evidence', { value: evidence, enumerable: false });
  return error;
};

/**
 * Server-side order checks shared by all four order pathways (VS-PRICING-1).
 * Order: customer -> product identity (D-4) -> price (customer rules, 48 h grace) -> discounts (PD-2) -> credit limit.
 * `options.t` (server instant) exists for tests and approval evidence; client-supplied time fields are never read.
 * Returns the per-line outcome so callers store server-decided discounts.
 */
async function assertOrderCanSync(payload, user, options = {}) {
  const t = options.t ? new Date(options.t) : new Date();
  const customerId = payload.customer_id || payload.customerId;
  const orderItems = payload.order_items || payload.orderItems || [];

  const customer = await db.prisma.customer.findFirst({
    where: { id: customerId, deletedAt: null },
    select: {
      id: true,
      isBlocked: true,
      creditLimit: true,
      currentBalance: true
    }
  });

  if (!customer) {
    throw new SyncConflictError('CUSTOMER_NOT_FOUND', 'Customer not found', { customerId }, 404);
  }

  if (customer.isBlocked) {
    throw new SyncConflictError('CUSTOMER_BLOCKED', 'Customer is blocked', { customerId });
  }

  // D-4: every line names exactly one product. product_id and productId may both be sent only if they agree.
  const resolved = orderItems.map((item, index) => {
    const a = item ? item.product_id : undefined;
    const b = item ? item.productId : undefined;
    const submittedPrice = toNumber(item?.unit_price ?? item?.unitPrice);
    const bad = (why) => lineError('INVALID_ORDER_LINE', `Order line ${index + 1}: ${why}`, 400, { line: index + 1 }, { productId: null, submittedPrice, expectedPriceAtApproval: null });
    if (!isBlank(a) && typeof a !== 'string') throw bad('product_id must be a string');
    if (!isBlank(b) && typeof b !== 'string') throw bad('productId must be a string');
    if (!isBlank(a) && !isBlank(b) && a !== b) throw bad('product_id and productId name different products');
    const productId = !isBlank(a) ? a : b;
    if (isBlank(productId) || productId.trim() === '') throw bad('a product reference is required');
    return { item, index, productId, submittedPrice };
  });

  const productIds = [...new Set(resolved.map((l) => l.productId))];
  const products = productIds.length ? await db.prisma.product.findMany({
    where: { id: { in: productIds }, deletedAt: null },
    select: { id: true, name: true, price: true }
  }) : [];
  const productById = new Map(products.map((product) => [product.id, product]));
  for (const l of resolved) {
    if (!productById.has(l.productId)) {
      throw lineError('PRODUCT_NOT_FOUND', `Product not found: ${l.productId}`, 404, { productId: l.productId }, { productId: l.productId, submittedPrice: l.submittedPrice, expectedPriceAtApproval: null });
    }
  }

  // Price: the customer's special-price rules at the server instant (see pricingService for the rule set).
  const rulesByProduct = await pricing.loadRules(db.prisma, customerId, productIds, t);
  const lines = [];
  for (const l of resolved) {
    const product = productById.get(l.productId);
    const basePrice = toNumber(product.price);
    const verdict = pricing.evaluate({ rules: rulesByProduct.get(l.productId) || [], basePrice, submittedPrice: l.submittedPrice, t });
    if (!verdict.ok && verdict.code === 'PRICE_RULE_CONFLICT') {
      throw lineError('PRICE_RULE_CONFLICT', `More than one special price applies to ${product.name} for this customer; the price rules must be corrected before this order can be accepted`, 409,
        { productId: l.productId, productName: product.name, ruleIds: verdict.ruleIds }, { productId: l.productId, submittedPrice: l.submittedPrice, expectedPriceAtApproval: verdict.expectedPrice });
    }
    if (!verdict.ok) {
      throw lineError('PRICE_CHANGED', `Product price changed before sync: ${product.name} was submitted at ${money2(l.submittedPrice)} but the current price is ${money2(verdict.expectedPrice)}`, 409, {
        productId: l.productId,
        productName: product.name,
        submittedPrice: l.submittedPrice,
        currentPrice: verdict.expectedPrice
      }, { productId: l.productId, submittedPrice: l.submittedPrice, expectedPriceAtApproval: verdict.expectedPrice });
    }
    lines.push({ ...l, product, basePrice, basis: verdict.basis, expectedPrice: verdict.expectedPrice });
  }

  // PD-2 discounts. Office users: stored as submitted (unchanged behaviour). Non-office: no line or order discount, except the
  // exact legacy mobile form (list_price = base price and discount = (list_price - unit_price) x qty) which only restates the
  // special price already charged in unit_price; it is accepted and stored as discount 0 (it was double-counted before).
  const office = isOfficeUser(user);
  for (const l of lines) {
    const d = l.item.discount;
    if (office) { l.discount = isBlank(d) ? 0 : toNumber(d); continue; }
    l.discount = 0;
    if (isNoDiscount(d)) continue;
    const listRaw = l.item.list_price ?? l.item.listPrice;
    const list = finiteNumber(listRaw);
    const disc = finiteNumber(d);
    const qty = Number(l.item.quantity);
    const legacy = Number.isFinite(list) && Number.isFinite(disc) && Number.isFinite(qty)
      && pricing.round2(list) === pricing.round2(l.basePrice)
      && pricing.round2(disc) === pricing.round2((list - l.submittedPrice) * qty)
      && disc >= 0;
    if (!legacy) {
      throw lineError('DISCOUNT_NOT_PERMITTED', `Line discounts are not permitted on this order (${l.product.name})`, 409,
        { productId: l.productId, productName: l.product.name, discount: d }, { productId: l.productId, submittedPrice: l.submittedPrice, expectedPriceAtApproval: l.expectedPrice });
    }
  }
  if (!office) {
    for (const key of ['invoice_discount', 'invoiceDiscount', 'total_discount_amount', 'totalDiscountAmount']) {
      if (!isNoDiscount(payload[key])) {
        throw new SyncConflictError('DISCOUNT_NOT_PERMITTED', 'Order discounts are not permitted on this order', { field: key, value: payload[key] });
      }
    }
  }

  // Credit limit: never trust a client total below what the lines are worth (net of permitted discounts).
  const linesNet = roundCurrency(lines.reduce((sum, l) => sum + Number(l.item.quantity || 0) * l.submittedPrice - (l.discount || 0), 0));
  const totalAmount = Math.max(roundCurrency(toNumber(payload.total_amount ?? payload.totalAmount)), linesNet);
  const creditLimit = toNumber(customer.creditLimit);
  const projectedBalance = roundCurrency(toNumber(customer.currentBalance) + totalAmount);
  let creditApproval = null;
  if (creditLimit > 0 && projectedBalance > creditLimit) {
    // Competitor coverage (2026-12-24): a salesman may exceed the limit with a supervisor approval code issued for this
    // customer, today (UAE date of the order), up to the approved excess. The code is redeemed once (retries with the same
    // clientRequestId are accepted again). Without a valid code the order is refused as before.
    const approvalInput = payload.exceptionApproval || payload.exception_approval;
    if (approvalInput?.code && user?.role === 'SALESMAN') {
      const fieldControl = require('./fieldControlService');
      try {
        creditApproval = await fieldControl.redeemApproval({
          type: 'CREDIT_LIMIT', salesmanId: user.userId, customerId, code: approvalInput.code,
          amountNeeded: roundCurrency(projectedBalance - creditLimit), onDate: payload.deviceTimestamp || payload.createdAt || t,
          ref: payload.clientRequestId || payload.client_request_id || null,
        });
      } catch (e) {
        if (e instanceof fieldControl.FieldControlError) {
          throw new SyncConflictError('CREDIT_LIMIT_EXCEEDED', `Customer credit limit exceeded. ${e.message}`, {
            customerId, creditLimit, currentBalance: toNumber(customer.currentBalance), projectedBalance, approval: e.details
          });
        }
        throw e;
      }
    } else {
      throw new SyncConflictError('CREDIT_LIMIT_EXCEEDED', 'Customer credit limit exceeded', {
        customerId,
        creditLimit,
        currentBalance: toNumber(customer.currentBalance),
        projectedBalance
      });
    }
  }

  return {
    office,
    creditApproval: creditApproval ? { id: creditApproval.id, maxAmount: Number(creditApproval.maxAmount) } : null,
    lines: lines.map((l) => ({ index: l.index, productId: l.productId, submittedPrice: l.submittedPrice, expectedPriceAtApproval: l.expectedPrice, acceptanceBasis: l.basis, discount: l.discount }))
  };
}

async function assertCollectionCanSync(payload, user) {
  const invoiceId = payload.invoice_id || payload.invoiceId;
  const amount = roundCurrency(payload.amount);
  const refNo = payload.ref_no || payload.refNo || null;

  const invoice = await db.prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: receivables.PAID_INCLUDE
  });

  if (!invoice) {
    throw new SyncConflictError('INVOICE_NOT_FOUND', 'Invoice not found', { invoiceId }, 404);
  }

  if (invoice.status === 'PAID' || invoice.status === 'CANCELLED') {
    throw new SyncConflictError('INVOICE_ALREADY_SETTLED', 'Invoice is already settled', {
      invoiceId,
      status: invoice.status
    });
  }

  if (refNo) {
    const duplicate = invoice.collections.find((collection) => collection.refNo === refNo);
    if (duplicate) {
      throw new SyncConflictError('DUPLICATE_PAYMENT', 'Payment reference already exists for this invoice', {
        invoiceId,
        refNo
      });
    }
  }

  const outstanding = receivables.invoiceOutstanding(invoice);
  if (amount > outstanding) {
    throw new SyncConflictError('DUPLICATE_PAYMENT', 'Payment exceeds outstanding invoice balance', {
      invoiceId,
      amount,
      outstanding
    });
  }

  return true;
}

module.exports = {
  SyncConflictError,
  PRICE_EXPIRY_GRACE_MS: pricing.PRICE_EXPIRY_GRACE_MS,
  assertOrderCanSync,
  assertCollectionCanSync
};
