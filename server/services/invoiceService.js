const db = require('../database');
const { calculateInvoice, roundCurrency } = require('./vatService');
const integrationService = require('./integrationService');

/**
 * Builds the tax invoice for an order (or for the delivered part of it).
 *  - item discount per unit is derived from the order item (qty * unitPrice - totalPrice)
 *  - the order's invoice-level discount is shared across lines pro rata BEFORE VAT
 *  - VAT per line on the taxable amount, rounded half-up to the fils
 * Creating an invoice never touches stock; stock leaves at delivery (or at van-sale confirmation).
 * One invoice per order: a second call returns the existing invoice.
 */
async function createInvoiceForOrder(orderId, { quantities, prisma } = {}) {
  const run = async (tx) => {
    const existing = await tx.invoice.findFirst({ where: { orderId, deletedAt: null, status: { not: 'CANCELLED' } }, include: { invoiceItems: true } });
    if (existing) return existing;

    const order = await tx.order.findUnique({ where: { id: orderId }, include: { orderItems: { include: { product: true } } } });
    if (!order) throw Object.assign(new Error('Order not found'), { statusCode: 404, code: 'ORDER_NOT_FOUND' });

    const orderedNet = order.orderItems.reduce((s, i) => s + Number(i.totalPrice), 0);
    const lines = [];
    const sourceItems = [];
    for (const item of order.orderItems) {
      const qty = quantities ? Number(quantities.get(item.productId) ?? 0) : item.quantity;
      if (!(qty > 0)) continue;
      const unitPrice = Number(item.unitPrice);
      const itemDiscountPerUnit = Math.max(item.quantity * unitPrice - Number(item.totalPrice), 0) / item.quantity;
      lines.push({ quantity: qty, unitPrice, discount: roundCurrency(itemDiscountPerUnit * qty), vatClass: item.product?.vatClass, vatPercentage: item.product?.vatPercentage });
      sourceItems.push(item);
    }
    if (!lines.length) throw Object.assign(new Error('Nothing to invoice'), { statusCode: 409, code: 'NOTHING_TO_INVOICE' });

    const deliveredNet = lines.reduce((s, l) => s + (l.quantity * l.unitPrice - l.discount), 0);
    const invoiceDiscount = orderedNet > 0 ? roundCurrency(Number(order.invoiceDiscount) * (deliveredNet / orderedNet)) : 0;
    const totals = calculateInvoice(lines, { invoiceDiscount });

    const invoiceNo = await db.reserveDocumentNumber('SI', 'MAIN', tx);
    const invoice = await tx.invoice.create({
      data: {
        orderId, invoiceNo, taxTotal: totals.taxTotal, subtotal: totals.subtotal, grandTotal: totals.grandTotal, status: 'OPEN',
        invoiceItems: {
          create: sourceItems.map((item, i) => ({
            productId: item.productId, qty: lines[i].quantity, price: item.unitPrice,
            discount: roundCurrency(totals.lines[i].itemDiscount + totals.lines[i].invoiceDiscountShare),
            tax: totals.lines[i].vatAmount, total: totals.lines[i].totalIncVat
          }))
        }
      },
      include: { invoiceItems: { include: { product: true } }, order: { include: { customer: true } } }
    });

    await integrationService.createOutboxEvent({
      eventType: integrationService.OUTBOX_EVENT_TYPES.INVOICE_CREATED,
      aggregateType: 'Invoice',
      aggregateId: invoice.id,
      payload: {
        invoiceId: invoice.id, invoiceNo: invoice.invoiceNo, orderId, customerId: invoice.order?.customerId, customerCode: invoice.order?.customer?.customerCode,
        subtotal: invoice.subtotal, taxTotal: invoice.taxTotal, grandTotal: invoice.grandTotal, invoiceDiscount: totals.invoiceDiscount, vatBreakdown: totals.vatBreakdown
      },
      prisma: tx
    });
    return invoice;
  };
  return prisma ? run(prisma) : db.prisma.$transaction(run);
}

module.exports = { createInvoiceForOrder };
