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

async function assertOrderCanSync(payload, user) {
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

  const productIds = orderItems.map((item) => item.product_id || item.productId).filter(Boolean);
  const products = await db.prisma.product.findMany({
    where: { id: { in: productIds }, deletedAt: null },
    select: { id: true, name: true, price: true }
  });
  const productById = new Map(products.map((product) => [product.id, product]));

  for (const item of orderItems) {
    const productId = item.product_id || item.productId;
    const submittedPrice = toNumber(item.unit_price ?? item.unitPrice);
    const product = productById.get(productId);
    const currentPrice = toNumber(product?.price);
    if (product && roundCurrency(submittedPrice) !== roundCurrency(currentPrice)) {
      throw new SyncConflictError('PRICE_CHANGED', 'Product price changed before sync', {
        productId,
        productName: product.name,
        submittedPrice,
        currentPrice
      });
    }
  }

  const totalAmount = roundCurrency(toNumber(payload.total_amount ?? payload.totalAmount));
  const creditLimit = toNumber(customer.creditLimit);
  const projectedBalance = roundCurrency(toNumber(customer.currentBalance) + totalAmount);
  if (creditLimit > 0 && projectedBalance > creditLimit) {
    throw new SyncConflictError('CREDIT_LIMIT_EXCEEDED', 'Customer credit limit exceeded', {
      customerId,
      creditLimit,
      currentBalance: toNumber(customer.currentBalance),
      projectedBalance
    });
  }

  return true;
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
  assertOrderCanSync,
  assertCollectionCanSync
};
