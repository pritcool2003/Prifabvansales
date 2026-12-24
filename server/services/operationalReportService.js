const db = require('../database');
const receivables = require('./receivables');
const { roundCurrency } = require('./vatService');

const asMoney = (value) => roundCurrency(Number(value || 0));

const getDateRange = (query = {}) => {
  const from = query.from || query.startDate || query.start_date;
  const to = query.to || query.endDate || query.end_date;
  const start = from ? new Date(from) : new Date(new Date().setHours(0, 0, 0, 0));
  const end = to ? new Date(to) : new Date(start.getTime() + 24 * 60 * 60 * 1000);
  if (to) end.setHours(23, 59, 59, 999);
  return { start, end };
};

const scopedSalesmanFilter = (query, user) => {
  if (user?.role === 'SALESMAN') return user.userId;
  return query.salesman_id || query.salesmanId || undefined;
};

async function dailySalesByRouteSalesman(query, user) {
  const { start, end } = getDateRange(query);
  const salesmanId = scopedSalesmanFilter(query, user);
  const orders = await db.prisma.order.findMany({
    where: {
      createdAt: { gte: start, lte: end },
      status: { in: ['DELIVERED', 'CONFIRMED', 'DISPATCHED'] },
      ...(salesmanId ? { salesmanId } : {})
    },
    include: {
      salesman: { select: db.safeUserSelect },
      customer: { select: { id: true, name: true } }
    }
  });

  const routeCustomers = await db.prisma.routeCustomer.findMany({
    where: { customerId: { in: orders.map((order) => order.customerId) } },
    include: { route: true }
  });
  const routeByCustomer = new Map(routeCustomers.map((row) => [row.customerId, row.route]));

  const groups = new Map();
  for (const order of orders) {
    const route = routeByCustomer.get(order.customerId);
    if (query.route_id && route?.id !== query.route_id) continue;
    const key = `${route?.id || 'UNASSIGNED'}:${order.salesmanId || 'UNASSIGNED'}`;
    if (!groups.has(key)) {
      groups.set(key, {
        routeId: route?.id || null,
        routeName: route?.name || 'Unassigned',
        salesmanId: order.salesmanId,
        salesmanName: order.salesman?.name || 'Unassigned',
        orderCount: 0,
        totalSales: 0
      });
    }
    const row = groups.get(key);
    row.orderCount += 1;
    row.totalSales = asMoney(row.totalSales + Number(order.totalAmount));
  }

  return { from: start, to: end, rows: Array.from(groups.values()) };
}

async function vatReport(query, user) {
  const { start, end } = getDateRange(query);
  const salesmanId = scopedSalesmanFilter(query, user);
  const invoices = await db.prisma.invoice.findMany({
    where: {
      createdAt: { gte: start, lte: end },
      deletedAt: null,
      ...(salesmanId ? { order: { salesmanId } } : {})
    },
    include: { order: { include: { customer: { select: { id: true, name: true, trn: true } } } } }
  });

  const rows = invoices.map((invoice) => ({
    invoiceId: invoice.id,
    invoiceNo: invoice.invoiceNo,
    invoiceDate: invoice.createdAt,
    customerId: invoice.order?.customer?.id,
    customerName: invoice.order?.customer?.name,
    customerTrn: invoice.order?.customer?.trn,
    taxableAmount: asMoney(invoice.subtotal),
    vatAmount: asMoney(invoice.taxTotal),
    grossAmount: asMoney(invoice.grandTotal)
  }));

  return {
    from: start,
    to: end,
    summary: rows.reduce((sum, row) => ({
      taxableAmount: asMoney(sum.taxableAmount + row.taxableAmount),
      vatAmount: asMoney(sum.vatAmount + row.vatAmount),
      grossAmount: asMoney(sum.grossAmount + row.grossAmount)
    }), { taxableAmount: 0, vatAmount: 0, grossAmount: 0 }),
    rows
  };
}

async function outstandingAging(query, user) {
  const salesmanId = scopedSalesmanFilter(query, user);
  const invoices = await db.prisma.invoice.findMany({
    where: {
      status: { in: ['OPEN', 'PARTIALLY_PAID'] },
      deletedAt: null,
      ...(salesmanId ? { order: { salesmanId } } : {}),
      ...(query.customer_id ? { order: { customerId: query.customer_id } } : {})
    },
    include: {
      ...receivables.PAID_INCLUDE,
      order: { include: { customer: { select: { id: true, name: true, creditDays: true } } } }
    }
  });

  const today = new Date();
  const buckets = { current: 0, '1_30': 0, '31_60': 0, '61_90': 0, '90_plus': 0 };
  const rows = invoices.map((invoice) => {
    const paidAmount = asMoney(receivables.invoicePaid(invoice));
    const balanceAmount = asMoney(Number(invoice.grandTotal) - paidAmount);
    const dueDate = new Date(invoice.createdAt);
    dueDate.setDate(dueDate.getDate() + (invoice.order?.customer?.creditDays || 30));
    const overdueDays = Math.max(Math.ceil((today.getTime() - dueDate.getTime()) / 86400000), 0);
    const bucket = overdueDays === 0 ? 'current' : overdueDays <= 30 ? '1_30' : overdueDays <= 60 ? '31_60' : overdueDays <= 90 ? '61_90' : '90_plus';
    buckets[bucket] = asMoney(buckets[bucket] + balanceAmount);
    return {
      invoiceId: invoice.id,
      invoiceNo: invoice.invoiceNo,
      customerId: invoice.order?.customer?.id,
      customerName: invoice.order?.customer?.name,
      invoiceDate: invoice.createdAt,
      dueDate,
      overdueDays,
      paidAmount,
      balanceAmount,
      bucket
    };
  });

  return { buckets, rows };
}

async function cashCollectionReport(query, user) {
  const { start, end } = getDateRange(query);
  const salesmanId = scopedSalesmanFilter(query, user);
  const collections = await db.prisma.collection.findMany({
    where: {
      deletedAt: null,
      collectedAt: { gte: start, lte: end },
      ...(salesmanId ? { invoice: { order: { salesmanId } } } : {})
    },
    include: {
      customer: { select: { id: true, name: true } },
      invoice: { select: { id: true, invoiceNo: true } }
    }
  });

  const summary = {};
  const rows = collections.map((collection) => {
    const method = collection.method;
    summary[method] = asMoney((summary[method] || 0) + Number(collection.amount));
    return {
      id: collection.id,
      receiptNo: collection.receiptNo,
      method,
      amount: asMoney(collection.amount),
      refNo: collection.refNo,
      collectedAt: collection.collectedAt,
      customerName: collection.customer?.name,
      invoiceNo: collection.invoice?.invoiceNo
    };
  });

  return { from: start, to: end, summary, rows };
}

async function stockVarianceReport(query, user) {
  const { start, end } = getDateRange(query);
  const salesmanId = scopedSalesmanFilter(query, user);
  const reconciliations = await db.prisma.stockReconciliation.findMany({
    where: {
      createdAt: { gte: start, lte: end },
      ...(salesmanId ? { salesmanId } : {}),
      ...(query.status ? { status: query.status } : {})
    },
    include: {
      salesman: { select: db.safeUserSelect },
      items: { include: { product: { select: { id: true, name: true, itemCode: true } } } }
    }
  });

  const rows = reconciliations.flatMap((record) => record.items.map((item) => ({
    reconciliationNo: record.reconciliationNo,
    businessDate: record.businessDate,
    status: record.status,
    salesmanId: record.salesmanId,
    salesmanName: record.salesman?.name,
    productId: item.productId,
    productName: item.product?.name,
    batchKey: item.batchKey,
    expectedClosingStock: item.expectedClosingStock,
    physicalClosingStock: item.physicalClosingStock,
    variance: item.variance
  })));

  return { from: start, to: end, rows };
}

async function vanStockReport(query, user) {
  const salesmanId = scopedSalesmanFilter(query, user);
  const stocks = await db.prisma.vanStock.findMany({
    where: {
      ...(salesmanId ? { salesmanId } : {}),
      ...(query.product_id ? { productId: query.product_id } : {})
    },
    include: {
      salesman: { select: db.safeUserSelect },
      van: true,
      product: { select: { id: true, name: true, itemCode: true, sku: true } }
    },
    orderBy: [{ salesmanId: 'asc' }, { updatedAt: 'desc' }]
  });

  return stocks.map((stock) => ({
    salesmanId: stock.salesmanId,
    salesmanName: stock.salesman?.name,
    vanId: stock.vanId,
    plateNumber: stock.van?.plateNumber,
    productId: stock.productId,
    productName: stock.product?.name,
    itemCode: stock.product?.itemCode,
    batchKey: stock.batchKey,
    batchNumber: stock.batchNumber,
    expiryDate: stock.expiryDate,
    quantity: stock.quantity,
    updatedAt: stock.updatedAt
  }));
}

async function returnsDamageExpiryReport(query, user) {
  const { start, end } = getDateRange(query);
  const salesmanId = scopedSalesmanFilter(query, user);
  const returns = await db.prisma.salesReturn.findMany({
    where: {
      createdAt: { gte: start, lte: end },
      ...(salesmanId ? { salesmanId } : {})
    },
    include: {
      customer: { select: { id: true, name: true } },
      salesman: { select: db.safeUserSelect },
      items: { include: { product: { select: { id: true, name: true, itemCode: true } } } }
    }
  });

  const summary = {};
  const rows = returns.flatMap((record) => record.items.map((item) => {
    const condition = item.condition || 'UNSPECIFIED';
    summary[condition] = (summary[condition] || 0) + item.quantity;
    return {
      returnNo: record.returnNumber,
      status: record.status,
      date: record.date,
      salesmanName: record.salesman?.name,
      customerName: record.customer?.name,
      productName: item.product?.name,
      condition,
      quantity: item.quantity,
      amount: asMoney(item.totalPrice)
    };
  }));

  return { from: start, to: end, summary, rows };
}

async function customerVisitProductivity(query, user) {
  const { start, end } = getDateRange(query);
  const salesmanId = scopedSalesmanFilter(query, user);
  const visits = await db.prisma.customerVisit.findMany({
    where: {
      checkInTime: { gte: start, lte: end },
      ...(salesmanId ? { userId: salesmanId } : {})
    },
    include: {
      user: { select: db.safeUserSelect },
      customer: { select: { id: true, name: true } }
    }
  });

  const bySalesman = new Map();
  for (const visit of visits) {
    const key = visit.userId;
    if (!bySalesman.has(key)) {
      bySalesman.set(key, {
        salesmanId: visit.userId,
        salesmanName: visit.user?.name,
        visitCount: 0,
        completedVisits: 0,
        geofenceVerifiedVisits: 0,
        totalDurationMinutes: 0
      });
    }
    const row = bySalesman.get(key);
    row.visitCount += 1;
    if (visit.checkOutTime) row.completedVisits += 1;
    if (visit.isGeofenceVerified) row.geofenceVerifiedVisits += 1;
    row.totalDurationMinutes += Number(visit.duration || 0);
  }

  return { from: start, to: end, rows: Array.from(bySalesman.values()) };
}

async function settlementVarianceReport(query, user) {
  const { start, end } = getDateRange(query);
  const salesmanId = scopedSalesmanFilter(query, user);
  const settlements = await db.prisma.endOfDaySettlement.findMany({
    where: {
      createdAt: { gte: start, lte: end },
      ...(salesmanId ? { salesmanId } : {}),
      ...(query.status ? { status: String(query.status).toUpperCase() } : {})
    },
    include: {
      salesman: { select: db.safeUserSelect },
      inventoryItems: { include: { product: { select: { id: true, name: true, itemCode: true, sku: true } } } }
    },
    orderBy: { createdAt: 'desc' }
  });

  const rows = settlements.flatMap((settlement) => {
    const base = {
      settlementNo: settlement.settlementNo,
      businessDate: settlement.businessDate,
      status: settlement.status,
      salesmanId: settlement.salesmanId,
      salesmanName: settlement.salesman?.name,
      expectedCash: asMoney(settlement.expectedCash),
      actualCash: asMoney(settlement.actualCountedCash),
      cashVariance: asMoney(settlement.cashShortageExcess),
      totalCardCollections: asMoney(settlement.totalCardCollections),
      totalChequeCollections: asMoney(settlement.totalChequeCollections),
      totalDigitalCollections: asMoney(settlement.totalDigitalCollections),
      totalVoucherCollections: asMoney(settlement.totalVoucherCollections)
    };

    if (settlement.inventoryItems.length === 0) {
      return [{ ...base, productId: null, productName: null, expectedClosing: null, closingCount: null, stockVariance: null }];
    }

    return settlement.inventoryItems.map((item) => ({
      ...base,
      productId: item.productId,
      productName: item.product?.name,
      itemCode: item.product?.itemCode || item.product?.sku,
      expectedClosing: item.expectedClosing,
      closingCount: item.closingCount,
      stockVariance: item.variance
    }));
  });

  const summary = rows.reduce((acc, row) => ({
    expectedCash: asMoney(acc.expectedCash + Number(row.expectedCash || 0)),
    actualCash: asMoney(acc.actualCash + Number(row.actualCash || 0)),
    cashVariance: asMoney(acc.cashVariance + Number(row.cashVariance || 0)),
    stockVariance: acc.stockVariance + Number(row.stockVariance || 0)
  }), { expectedCash: 0, actualCash: 0, cashVariance: 0, stockVariance: 0 });

  return { from: start, to: end, summary, rows };
}

module.exports = {
  getDateRange,
  dailySalesByRouteSalesman,
  vatReport,
  outstandingAging,
  cashCollectionReport,
  stockVarianceReport,
  vanStockReport,
  returnsDamageExpiryReport,
  customerVisitProductivity,
  settlementVarianceReport
};
