/**
 * Server-calculated order totals (launch readiness, group A).
 *
 * Definition, the same for every channel (office, salesman API, offline sync, back-orders, stock-conflict approvals):
 *   orders.total_amount          = VAT-inclusive total the order would invoice at if delivered in full
 *                                  = calculateInvoice(order lines, invoice discount).grandTotal
 *   orders.total_discount_amount = line discounts (incl. promotions) + invoice discount
 * Lines are taken from order_items (unit price, total price after line/promotion discount, product VAT class) and the order's
 * invoice_discount, i.e. exactly what invoiceService.createInvoiceForOrder uses, so a fully delivered order's total equals its
 * invoice's grand total. Client-sent totals are never stored. Free-good lines are 0 and add nothing.
 */
const { calculateInvoice, roundCurrency } = require('./vatService');

function computeOrderTotals(orderItems, invoiceDiscount = 0) {
  const lines = (orderItems || []).map((item) => {
    const quantity = Number(item.quantity) || 0;
    const unitPrice = Number(item.unitPrice ?? item.unit_price) || 0;
    const linePrice = Number(item.totalPrice ?? item.total_price ?? quantity * unitPrice);
    return {
      quantity,
      unitPrice,
      discount: roundCurrency(Math.max(quantity * unitPrice - linePrice, 0)),
      vatClass: item.product?.vatClass,
      vatPercentage: item.product?.vatPercentage,
    };
  }).filter((l) => l.quantity > 0);
  if (!lines.length) return { totalAmount: 0, totalDiscountAmount: 0, subtotal: 0, taxTotal: 0 };
  const totals = calculateInvoice(lines, { invoiceDiscount: Number(invoiceDiscount) || 0 });
  const lineDiscounts = lines.reduce((s, l) => s + l.discount, 0);
  return {
    totalAmount: totals.grandTotal,
    totalDiscountAmount: roundCurrency(lineDiscounts + totals.invoiceDiscount),
    subtotal: totals.subtotal,
    taxTotal: totals.taxTotal,
  };
}

/** Loads the order's lines (with product VAT data) inside `tx` and stores the calculated totals. Returns the totals. */
async function recalculateOrderTotals(orderId, tx) {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    select: { id: true, invoiceDiscount: true, orderItems: { select: { quantity: true, unitPrice: true, totalPrice: true, product: { select: { vatClass: true, vatPercentage: true } } } } },
  });
  if (!order) return null;
  const totals = computeOrderTotals(order.orderItems, order.invoiceDiscount);
  await tx.order.update({ where: { id: orderId }, data: { totalAmount: totals.totalAmount, totalDiscountAmount: totals.totalDiscountAmount } });
  return totals;
}

module.exports = { computeOrderTotals, recalculateOrderTotals };
