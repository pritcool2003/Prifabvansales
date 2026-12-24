const { computeOrderTotals } = require('./orderTotals');
const db = require('../database');
const stockLedgerService = require('./stockLedgerService');
const { assertOrderCanSync, SyncConflictError } = require('./syncConflictService');
const fulfillmentService = require('./fulfillmentService');
const settingsService = require('./settingsService');
const promotionEngine = require('./promotionEngine');

const elevatedRoles = new Set(['ADMIN', 'ACCOUNTANT']);

class OrderServiceError extends Error {
  constructor(message, statusCode = 400, code = 'ORDER_ERROR', details = undefined) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const currentUserId = (user) => user?.userId;

const getSalesmanCustomerScope = async (user) => {
  if (elevatedRoles.has(user?.role)) return {};
  // Competitor coverage (2026-12-24): a B2B portal account orders only for its own customer.
  if (user?.role === 'CUSTOMER_PORTAL') return user.customerId ? { id: user.customerId } : { id: '__no_access__' };
  if (user?.role !== 'SALESMAN') return { id: '__no_access__' };

  const record = await db.prisma.user.findUnique({
    where: { id: currentUserId(user) },
    select: { territoryId: true }
  });

  if (!record?.territoryId) return { id: '__no_access__' };
  return { territoryId: record.territoryId };
};

const aggregateRequestedQuantities = (orderItems) => {
  const requestedQuantityByProductId = new Map();

  for (const item of orderItems) {
    const productId = item.product_id || item.productId;
    requestedQuantityByProductId.set(
      productId,
      (requestedQuantityByProductId.get(productId) || 0) + item.quantity
    );
  }

  return requestedQuantityByProductId;
};

const getEffectiveSalesmanId = (data, user) => {
  if (user?.role === 'SALESMAN') return currentUserId(user);
  if (user?.role === 'CUSTOMER_PORTAL') return null; // the office assigns portal orders
  return data.salesman_id || data.salesmanId || currentUserId(user);
};

const assertCustomerIsAccessible = async (customerId, user, options = {}) => {
  // Back-order follow-ups are raised by approvers (route-guarded) for the parent order's customer: existence is enough.
  const customerScope = options.followUpOfOrderId ? {} : await getSalesmanCustomerScope(user);
  const customer = await db.prisma.customer.findFirst({
    where: { id: customerId, deletedAt: null, ...customerScope },
    select: { id: true }
  });

  if (!customer) {
    throw new OrderServiceError('Customer not found', 404, 'CUSTOMER_NOT_FOUND');
  }
};

const assertStockIsAvailable = async (requestedQuantityByProductId, user) => {
  const productIds = [...requestedQuantityByProductId.keys()];

  if (user.role === 'SALESMAN') {
    const vanStocks = await db.prisma.vanStock.findMany({
      where: {
        salesmanId: currentUserId(user),
        productId: { in: productIds }
      },
      select: { productId: true, quantity: true }
    });
    const stockByProductId = new Map();
    for (const stock of vanStocks) {
      stockByProductId.set(stock.productId, (stockByProductId.get(stock.productId) || 0) + stock.quantity);
    }

    for (const [productId, quantity] of requestedQuantityByProductId) {
      const available = stockByProductId.get(productId) || 0;
      if (available < quantity) {
        throw new OrderServiceError(
          `Insufficient van stock for product ${productId}. Available: ${available}`,
          409,
          'STOCK_CONFLICT',
          { productId, available, requested: quantity }
        );
      }
    }
    return;
  }

  const products = await db.prisma.product.findMany({
    where: { id: { in: productIds }, deletedAt: null },
    select: { id: true, name: true, stockQuantity: true }
  });
  const productById = new Map(products.map((product) => [product.id, product]));

  for (const [productId, quantity] of requestedQuantityByProductId) {
    const product = productById.get(productId);
    if (!product || product.stockQuantity < quantity) {
      throw new OrderServiceError(
        `Insufficient warehouse stock for product ${product ? product.name : productId}. Available: ${product ? product.stockQuantity : 0}`,
        409,
        'STOCK_CONFLICT',
        { productId, available: product ? product.stockQuantity : 0, requested: quantity }
      );
    }
  }
};

/**
 * P2028: the order transaction reserves its number from the one SO series row, locked until commit. With Prisma's default 2 s maxWait, a
 * request still waiting for a pool connection after 2 s was refused ("Unable to start a transaction in the given time").
 */
const NUMBERING_TX = { maxWait: 15000, timeout: 30000 };

const createOrder = async (data, user, options = {}) => {
  const {
    customer_id,
    order_items,
    notes,
    delivery_date_planned,
    status
  } = data;

  if (!customer_id || !order_items || order_items.length === 0) {
    throw new OrderServiceError('Customer and at least one order item are required', 400);
  }

  await assertCustomerIsAccessible(customer_id, user, options);
  // VS-PRICING-1: identity, price, discount and credit checks; the result says which discount each line may keep.
  const checked = await assertOrderCanSync(data, user);
  const lineDiscount = (index) => (checked && checked.lines[index] ? checked.lines[index].discount : 0);
  const invoiceDiscount = checked && checked.office ? (data.invoice_discount ?? data.invoiceDiscount ?? 0) : 0;

  // Takeover: promotions are applied by the SERVER to field orders (salesman, offline sync, stock-conflict approval posted as the
  // salesman), with the same rules the device used offline (promotionEngine). Office orders keep manual discounts; back-order
  // follow-ups re-order already-promoted lines and get none. Client-sent discounts never add to this.
  const promo = { lineDiscounts: new Map(), freeGoods: [], applied: [] };
  if (user?.role === 'SALESMAN' && !options.followUpOfOrderId && options.applyPromotions !== false && checked && checked.lines.length) {
    const rules = await promotionEngine.loadActive(db.prisma);
    if (rules.length) {
      const cats = await db.prisma.product.findMany({ where: { id: { in: checked.lines.map((l) => l.productId) } }, select: { id: true, categoryId: true } });
      const catOf = new Map(cats.map((c) => [c.id, c.categoryId]));
      const r = promotionEngine.evaluate({
        customerId: customer_id,
        rules,
        lines: checked.lines.map((l) => ({ index: l.index, productId: l.productId, categoryId: catOf.get(l.productId) || null, quantity: Number(order_items[l.index].quantity), unitPrice: l.submittedPrice }))
      });
      if (r.freeGoods.length) {
        // A free product that was deleted since the promotion was set up is not given (and not reported as given).
        const live = new Set((await db.prisma.product.findMany({ where: { id: { in: [...new Set(r.freeGoods.map((f) => f.productId))] }, deletedAt: null }, select: { id: true } })).map((p) => p.id));
        r.freeGoods = r.freeGoods.filter((f) => live.has(f.productId));
        r.applied = r.applied.map((a) => (a.freeItems ? { ...a, freeItems: a.freeItems.filter((f) => live.has(f.productId)) } : a))
          .filter((a) => a.discount > 0 || (a.freeItems && a.freeItems.length));
      }
      Object.assign(promo, r);
    }
  }
  const promoDiscount = (index) => promo.lineDiscounts.get(index) || 0;
  const freeItems = promo.freeGoods.map((f) => ({ product_id: f.productId, quantity: f.quantity, unit_price: 0, promotionId: f.promotionId }));

  const requestedStatus = status || 'PENDING';
  const salesmanId = getEffectiveSalesmanId(data, user);
  if (requestedStatus === 'CONFIRMED' && !salesmanId) {
    throw new OrderServiceError('A salesman is required to confirm a van sale', 400);
  }
  const requestedTypeRaw = String(data.order_type || data.orderType || '').toUpperCase();
  const orderType = user?.role === 'CUSTOMER_PORTAL' ? 'PORTAL' : ['VAN_SALE', 'PRE_SALE', 'OFFICE'].includes(requestedTypeRaw)
    ? requestedTypeRaw
    : (user?.role === 'SALESMAN' || (requestedStatus === 'CONFIRMED' && salesmanId) ? 'VAN_SALE' : 'OFFICE');
  if (orderType === 'PRE_SALE') {
    // Licensed modules (2026-12-24): pre-sales orders need the PRESALES module
    if (!(await require('./licenceService').isEnabled('PRESALES'))) throw new OrderServiceError('Pre-sales orders are not included in this installation\'s licence', 403, 'MODULE_NOT_ENABLED');
  }
  const requestedQuantityByProductId = aggregateRequestedQuantities([...order_items, ...freeItems]);
  const stockScopeUser = requestedStatus === 'CONFIRMED' && salesmanId
    ? { role: 'SALESMAN', userId: salesmanId }
    : user;
  // Warehouse-fulfilled orders are validated against free (unreserved) stock when they are allocated.
  if (!options?.isOfflineSync && orderType === 'VAN_SALE') {
    await assertStockIsAvailable(requestedQuantityByProductId, stockScopeUser);
  }

  // Launch readiness (group A): the server calculates the stored totals from the lines it will store, with the invoice's VAT rules
  // (orderTotals.js). total_amount / total_discount_amount sent by a client are ignored.
  const itemRows = order_items.map((item, index) => ({
    productId: item.product_id || item.productId,
    quantity: item.quantity,
    unitPrice: item.unit_price ?? item.unitPrice,
    totalPrice: (item.quantity * (item.unit_price ?? item.unitPrice)) - lineDiscount(index) - promoDiscount(index)
  })).concat(freeItems.map((f) => ({
    productId: f.product_id, quantity: f.quantity, unitPrice: 0, totalPrice: 0, isFreeGood: true, promotionId: f.promotionId
  })));
  const vatOf = new Map((await db.prisma.product.findMany({ where: { id: { in: [...new Set(itemRows.map((r) => r.productId))] } }, select: { id: true, vatClass: true, vatPercentage: true } })).map((p) => [p.id, p]));
  const serverTotals = computeOrderTotals(itemRows.map((r) => ({ ...r, product: vatOf.get(r.productId) })), invoiceDiscount);

  return db.prisma.$transaction(async (prisma) => {
    const orderNumber = await db.reserveDocumentNumber('SO', 'MAIN', prisma);
    const order = await prisma.order.create({
      data: {
        orderNumber,
        clientRequestId: data.clientRequestId || data.client_request_id || null,
        customerId: customer_id,
        salesmanId,
        status: requestedStatus,
        orderType,
        invoiceDiscount,
        appliedPromotions: promo.applied.length ? promo.applied : undefined,
        warehouseId: data.warehouse_id || data.warehouseId || null,
        paymentStatus: 'UNPAID',
        totalAmount: serverTotals.totalAmount,
        totalDiscountAmount: serverTotals.totalDiscountAmount,
        deliveryDatePlanned: delivery_date_planned ? new Date(delivery_date_planned) : null,
        notes,
        orderItems: { create: itemRows }
      },
      include: {
        orderItems: {
          include: {
            product: true
          }
        },
        customer: true
      }
    });

    if (requestedStatus === 'CONFIRMED') {
      if (orderType === 'VAN_SALE') {
        await stockLedgerService.recordVanSale({
          salesmanId,
          items: [...order_items, ...freeItems],
          orderId: order.id,
          createdById: currentUserId(user)
        }, options, prisma);
      } else {
        const cfg = await settingsService.get('inventory.allocation', prisma);
        if (cfg.autoAllocateOnApproval && !options?.allocateLater) {
          await fulfillmentService.allocate(order.id, { warehouseId: data.warehouse_id || data.warehouseId, reason: data.override_reason }, user, prisma);
        }
      }
    }

    return order;
  }, NUMBERING_TX);
};

const confirmOrder = async (orderId, user, options = {}) => {
  return db.prisma.$transaction(async (prisma) => {
    // Serialise concurrent confirmations of the same order so stock is deducted exactly once.
    await prisma.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
    const order = await prisma.order.findFirst({
      where: {
        id: orderId,
        ...(user?.role === 'SALESMAN' ? { salesmanId: currentUserId(user) } : {})
      },
      include: { orderItems: true }
    });

    if (!order) throw new OrderServiceError('Order not found', 404);
    if (order.status === 'CONFIRMED') return order;
    if (order.status === 'CANCELLED') throw new OrderServiceError('Cancelled orders cannot be confirmed', 400);

    if (order.orderType !== 'VAN_SALE') {
      // Office / pre-sales approval: no stock leaves yet. Reserve warehouse stock (auto-allocation) so it cannot be promised twice.
      if (order.status !== 'PENDING') throw new OrderServiceError(`Order in status ${order.status} cannot be approved`, 409, 'INVALID_STATE');
      const approved = await prisma.order.update({ where: { id: orderId }, data: { status: 'CONFIRMED' }, include: { orderItems: { include: { product: true } }, customer: true } });
      const cfg = await settingsService.get('inventory.allocation', prisma);
      if (cfg.autoAllocateOnApproval && !options?.allocateLater) {
        await fulfillmentService.allocate(orderId, { warehouseId: options?.warehouseId, reason: options?.reason, allowSplit: options?.allowSplit, allowPartial: options?.allowPartial }, user, prisma);
      }
      await require('./auditService').record({ prisma, actor: { userId: currentUserId(user) }, entity: 'Order', entityId: orderId, action: 'ORDER_APPROVED', details: { orderType: order.orderType, autoAllocated: Boolean(cfg.autoAllocateOnApproval && !options?.allocateLater) } });
      return approved;
    }
    if (!order.salesmanId) throw new OrderServiceError('A salesman is required to confirm a van sale', 400);

    await stockLedgerService.recordVanSale({
      salesmanId: order.salesmanId,
      items: order.orderItems.map((item) => ({
        productId: item.productId,
        quantity: item.quantity
      })),
      orderId: order.id,
      createdById: currentUserId(user)
    }, options, prisma);

    return prisma.order.update({
      where: { id: orderId },
      data: { status: 'CONFIRMED' },
      include: {
        orderItems: { include: { product: true } },
        customer: true
      }
    });
  });
};

const cancelOrder = async (orderId, user, reason) => {
  return db.prisma.$transaction(async (prisma) => {
    await prisma.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
    const order = await prisma.order.findFirst({
      where: { id: orderId, ...(user?.role === 'SALESMAN' ? { salesmanId: currentUserId(user) } : {}) },
      include: { invoices: { where: { deletedAt: null, status: { not: 'CANCELLED' } }, select: { id: true, invoiceNo: true } } }
    });
    if (!order) throw new OrderServiceError('Order not found', 404);
    if (order.status === 'CANCELLED') return order;
    const cancellable = order.orderType === 'VAN_SALE' ? ['PENDING', 'CONFIRMED'] : ['PENDING', 'CONFIRMED', 'DISPATCHED'];
    if (!cancellable.includes(order.status)) {
      throw new OrderServiceError(`An order in status ${order.status} cannot be cancelled`, 409, 'INVALID_STATE');
    }
    if (order.invoices.length) {
      throw new OrderServiceError(`Order already invoiced (${order.invoices[0].invoiceNo}); issue a credit note instead`, 409, 'ORDER_INVOICED');
    }
    let restored = 0;
    if (order.orderType === 'VAN_SALE') {
      restored = order.status === 'CONFIRMED' ? await stockLedgerService.reverseOrderSale(prisma, orderId, user) : 0;
    } else {
      await fulfillmentService.cancelFulfillment(orderId, reason, user, prisma); // releases reservations
    }
    const updated = await prisma.order.update({ where: { id: orderId }, data: { status: 'CANCELLED', notes: reason ? `${order.notes ? `${order.notes}
` : ''}Cancelled: ${reason}` : order.notes } });
    await require('./auditService').record({
      prisma, actor: { userId: currentUserId(user) }, entity: 'Order', entityId: orderId, action: 'ORDER_CANCELLED',
      details: { orderNumber: order.orderNumber, previousStatus: order.status, stockLinesRestored: restored, reason: reason || null }
    });
    return updated;
  });
};

module.exports = {
  createOrder,
  confirmOrder,
  cancelOrder,
  OrderServiceError,
  SyncConflictError
};
