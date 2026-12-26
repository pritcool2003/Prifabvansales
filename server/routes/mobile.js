const express = require('express');
const receivablesService = require('../services/receivables');
const db = require('../database');
const requireRole = require('../middleware/requireRole');
const compliancePrintService = require('../services/compliancePrintService');

const router = express.Router();

router.use(requireRole(['ADMIN', 'ACCOUNTANT', 'SALESMAN']));

const currentUserId = (req) => req.user?.userId;
const isSalesman = (req) => req.user?.role === 'SALESMAN';

const safeLimit = (value, fallback = 100, max = 500) => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, max);
};

// "Today" is the UAE day, whatever time zone the server runs in.
const UAE_OFFSET_MS = 4 * 3600 * 1000;
const uaeToday = () => new Date(Date.now() + UAE_OFFSET_MS).toISOString().slice(0, 10);
const startOfToday = () => new Date(Date.parse(`${uaeToday()}T00:00:00Z`) - UAE_OFFSET_MS);
const endOfToday = () => new Date(startOfToday().getTime() + 86400000 - 1);

const todayDayOfWeek = () => (
  ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'][new Date(Date.now() + UAE_OFFSET_MS).getUTCDay()]
);

const getAssignedVan = async (salesmanId) => {
  if (!salesmanId) return null;
  return db.prisma.van.findFirst({
    where: { salesmanId },
    orderBy: { updatedAt: 'desc' }
  });
};

const getMobileCustomerScope = (req) => require('../services/customerScope').getMobileCustomerScope(req.user);

/**
 * M4.4.5B access control. The collection rule is the final boundary for invoice-level detail: a salesman needs a territory and the
 * customer must be in it (same as collectionService.assertCustomerAccessible). Reading uses the stricter of this and the
 * beat-plan / territory scope above, so no invoice detail is delivered for a customer the salesman could not collect from.
 * (Known discrepancy, unchanged: a beat-plan customer outside the territory is readable elsewhere but refused here.)
 */
const salesmanMayCollectFrom = async (req, customer) => {
  if (!isSalesman(req)) return true;
  const me = await db.prisma.user.findUnique({ where: { id: currentUserId(req) }, select: { territoryId: true } });
  return Boolean(me?.territoryId) && me.territoryId === customer.territoryId;
};

const scopedSalesmanWhere = (req, field = 'salesmanId') => (
  isSalesman(req) ? { [field]: currentUserId(req) } : {}
);

const scopedOrderWhere = (req) => (
  isSalesman(req) ? { salesmanId: currentUserId(req), deletedAt: null } : { deletedAt: null }
);

const scopedInvoiceWhere = (req) => (
  isSalesman(req)
    ? { deletedAt: null, order: { salesmanId: currentUserId(req) } }
    : { deletedAt: null }
);

const scopedCollectionWhere = (req) => (
  isSalesman(req)
    ? { deletedAt: null, invoice: { order: { salesmanId: currentUserId(req) } } }
    : { deletedAt: null }
);

const scopedDeliveryWhere = (req) => (
  isSalesman(req)
    ? { deletedAt: null, invoice: { order: { salesmanId: currentUserId(req) } } }
    : { deletedAt: null }
);

const getCompanySettings = async () => (
  typeof db.getCompanySettings === 'function'
    ? db.getCompanySettings().catch(() => ({}))
    : {}
);

router.get('/session', async (req, res) => {
  try {
    const salesmanId = currentUserId(req);
    const [user, assignedVan, activeShift] = await Promise.all([
      db.prisma.user.findUnique({
        where: { id: salesmanId },
        select: db.safeUserSelect
      }),
      getAssignedVan(salesmanId),
      isSalesman(req)
        ? db.prisma.shift.findFirst({
          where: { salesmanId, status: 'ACTIVE' },
          include: { van: true },
          orderBy: { startTime: 'desc' }
        })
        : Promise.resolve(null)
    ]);

    res.json({
      user,
      assignedVan,
      activeShift,
      runtime: {
        productionStorage: 'watermelon_native',
        browserPreview: 'online_api'
      }
    });
  } catch (error) {
    console.error('Mobile session error:', error);
    res.status(500).json({ error: 'Failed to load mobile session' });
  }
});

router.get('/dashboard', async (req, res) => {
  try {
    const customerScope = await getMobileCustomerScope(req);
    const orderWhere = scopedOrderWhere(req);
    const invoiceWhere = scopedInvoiceWhere(req);
    const collectionWhere = scopedCollectionWhere(req);
    const shiftWhere = isSalesman(req) ? { salesmanId: currentUserId(req), status: 'ACTIVE' } : { status: 'ACTIVE' };
    const today = { gte: startOfToday(), lte: endOfToday() };

    const [
      totalCustomers,
      totalProducts,
      totalOrders,
      totalRevenue,
      todayOrders,
      todayCollections,
      lowStockProducts,
      recentOrders,
      routeStops,
      activeShift
    ] = await Promise.all([
      db.prisma.customer.count({ where: customerScope.where }),
      db.prisma.product.count({ where: { deletedAt: null, status: 'active' } }),
      db.prisma.order.count({ where: orderWhere }),
      db.prisma.order.aggregate({ where: { ...orderWhere, status: { not: 'CANCELLED' } }, _sum: { totalAmount: true } }),
      db.prisma.order.count({ where: { ...orderWhere, orderDate: today } }),
      db.prisma.collection.aggregate({ where: { ...collectionWhere, collectedAt: today }, _sum: { amount: true } }),
      db.prisma.vanStock.findMany({
        where: scopedSalesmanWhere(req),
        include: { product: true },
        orderBy: { updatedAt: 'desc' },
        take: 20
      }),
      db.prisma.order.findMany({
        where: orderWhere,
        include: { customer: true },
        orderBy: { createdAt: 'desc' },
        take: 5
      }),
      isSalesman(req)
        ? db.prisma.beatPlanItem.count({
          where: {
            dayOfWeek: todayDayOfWeek(),
            beatPlan: { salesmanId: currentUserId(req), isActive: true }
          }
        })
        : Promise.resolve(0),
      db.prisma.shift.findFirst({
        where: shiftWhere,
        include: { van: true },
        orderBy: { startTime: 'desc' }
      })
    ]);

    res.json({
      totalCustomers,
      totalProducts,
      totalOrders,
      totalRevenue: Number(totalRevenue._sum.totalAmount || 0),
      todayOrders,
      todayCollections: Number(todayCollections._sum.amount || 0),
      routeStops,
      activeShift,
      customerScope: customerScope.source,
      lowStockProducts: lowStockProducts
        .filter((item) => item.quantity <= (item.product?.minStockLevel || 0))
        .map((item) => ({ ...item, productName: item.product?.name })),
      recentOrders: recentOrders.map((order) => ({
        ...order,
        customer_name: order.customer?.name,
        total_amount: order.totalAmount,
        order_date: order.orderDate
      }))
    });
  } catch (error) {
    console.error('Mobile dashboard error:', error);
    res.status(500).json({ error: 'Failed to load mobile dashboard' });
  }
});

router.get('/customers', async (req, res) => {
  try {
    const customerScope = await getMobileCustomerScope(req);
    const customers = await db.prisma.customer.findMany({
      where: customerScope.where,
      orderBy: [{ name: 'asc' }],
      take: safeLimit(req.query.limit, 200, 1000)
    });

    res.json({ data: customers, scope: customerScope.source });
  } catch (error) {
    console.error('Mobile customers error:', error);
    res.status(500).json({ error: 'Failed to load mobile customers' });
  }
});

router.get('/customers/:id/ledger', async (req, res) => {
  try {
    const customerScope = await getMobileCustomerScope(req);
    const customer = await db.prisma.customer.findFirst({
      where: { AND: [{ id: req.params.id }, customerScope.where] }
    });

    if (!customer || !(await salesmanMayCollectFrom(req, customer))) return res.status(404).json({ error: 'Customer not found' });

    const own = isSalesman(req); // a salesman sees only the invoices he owns and the receipts he collected (M4.4.5B)
    const [invoiceRows, collectionRows] = await Promise.all([
      db.prisma.invoice.findMany({
        where: { deletedAt: null, order: { customerId: req.params.id, ...(own ? { salesmanId: currentUserId(req) } : {}) } },
        include: receivablesService.PAID_INCLUDE,
        orderBy: { createdAt: 'desc' },
        take: 50
      }),
      db.prisma.collection.findMany({
        where: { deletedAt: null, customerId: req.params.id, ...(own ? { receivedById: currentUserId(req) } : {}) },
        orderBy: { collectedAt: 'desc' },
        take: 50
      })
    ]);
    // salesman-facing rows are a whitelist: no receivedById, clientRequestId, pdcId, timestamps of internal bookkeeping
    const collections = own
      ? collectionRows.map((c) => ({ id: c.id, receiptNo: c.receiptNo, method: c.method, amount: c.amount, refNo: c.refNo, invoiceId: c.invoiceId, collectedAt: c.collectedAt, createdAt: c.createdAt }))
      : collectionRows;

    const invoices = invoiceRows.map((invoice) => {
      const paid = receivablesService.invoicePaid(invoice);
      const outstanding = receivablesService.invoiceOutstanding(invoice);
      return {
        id: invoice.id,
        invoiceNumber: invoice.invoiceNo,
        invoiceDate: invoice.createdAt,
        status: invoice.status,
        grandTotal: Number(invoice.grandTotal || 0),
        paid,
        outstanding
      };
    });

    res.json({
      customer: {
        id: customer.id,
        name: customer.name,
        creditLimit: Number(customer.creditLimit || 0),
        currentBalance: Number(customer.currentBalance || 0),
        isBlocked: customer.isBlocked,
        status: customer.status
      },
      invoices,
      collections,
      totalOutstanding: invoices.reduce((sum, invoice) => sum + invoice.outstanding, 0)
    });
  } catch (error) {
    console.error('Mobile customer ledger error:', error);
    res.status(500).json({ error: 'Failed to load customer ledger' });
  }
});

// Authoritative receivable statement for a customer in the salesman's scope (M4.1): the same server calculation the web
// Receivables screen uses (balance, aging buckets from invoice date, open invoices, unapplied receipts / credit notes,
// debit notes). Aging covers ALL of the customer's invoices, not only the ones this salesman created.
router.get('/customers/:id/statement', async (req, res) => {
  try {
    const customerScope = await getMobileCustomerScope(req);
    const customer = await db.prisma.customer.findFirst({
      where: { AND: [{ id: req.params.id }, customerScope.where] },
      select: { id: true, name: true, creditLimit: true, creditDays: true, isBlocked: true, territoryId: true }
    });
    if (!customer || !(await salesmanMayCollectFrom(req, customer))) return res.status(404).json({ error: 'Customer not found' });
    const statement = await receivablesService.getCustomerStatement(customer.id, undefined, undefined, isSalesman(req) ? { ownerSalesmanId: currentUserId(req) } : {});
    res.json({
      customer: { id: customer.id, name: customer.name, creditLimit: Number(customer.creditLimit || 0), creditDays: customer.creditDays, isBlocked: customer.isBlocked },
      asOf: new Date().toISOString(),
      ...statement
    });
  } catch (error) {
    console.error('Mobile customer statement error:', error);
    res.status(500).json({ error: 'Failed to load customer statement' });
  }
});

router.get('/customers/:id/pricing', async (req, res) => {
  try {
    const customerScope = await getMobileCustomerScope(req);
    const customer = await db.prisma.customer.findFirst({
      where: { AND: [{ id: req.params.id }, customerScope.where] },
      select: { id: true }
    });
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    const now = new Date();
    const prices = await db.prisma.customerPricing.findMany({
      where: {
        customerId: req.params.id,
        isActive: true,
        effectiveDate: { lte: now },
        OR: [{ expiryDate: null }, { expiryDate: { gte: now } }]
      },
      include: { product: true },
      orderBy: { updatedAt: 'desc' },
      take: safeLimit(req.query.limit, 500, 1000)
    });

    res.json({ data: prices });
  } catch (error) {
    console.error('Mobile customer pricing error:', error);
    res.status(500).json({ error: 'Failed to load customer pricing' });
  }
});

router.get('/orders', async (req, res) => {
  try {
    const orders = await db.prisma.order.findMany({
      where: scopedOrderWhere(req),
      include: {
        customer: true,
        orderItems: { include: { product: true } },
        invoices: true
      },
      orderBy: { createdAt: 'desc' },
      take: safeLimit(req.query.limit, 100)
    });

    res.json({ data: orders });
  } catch (error) {
    console.error('Mobile orders error:', error);
    res.status(500).json({ error: 'Failed to load mobile orders' });
  }
});

router.get('/products', async (req, res) => {
  try {
    const products = await db.prisma.product.findMany({
      where: { deletedAt: null, status: 'active' },
      include: { category: true },
      orderBy: { name: 'asc' },
      take: safeLimit(req.query.limit, 500, 2000)
    });

    if (isSalesman(req) && products.length > 0) {
      const stocks = await db.prisma.vanStock.groupBy({
        by: ['productId'],
        where: {
          salesmanId: currentUserId(req),
          productId: { in: products.map((p) => p.id) }
        },
        _sum: { quantity: true }
      });
      const vanQtyByProduct = new Map(stocks.map((s) => [s.productId, Number(s._sum.quantity || 0)]));
      return res.json({
        data: products.map((p) => ({
          ...p,
          vanStockQuantity: Math.max(0, vanQtyByProduct.get(p.id) || 0)
        }))
      });
    }

    res.json({ data: products });
  } catch (error) {
    console.error('Mobile products error:', error);
    res.status(500).json({ error: 'Failed to load mobile products' });
  }
});

router.get('/promotions', async (req, res) => {
  try {
    const now = new Date();
    const promotions = await db.prisma.promotion.findMany({
      where: {
        isActive: true,
        startDate: { lte: now },
        endDate: { gte: now }
      },
      orderBy: { updatedAt: 'desc' },
      take: safeLimit(req.query.limit, 100, 300)
    });

    res.json({ data: promotions.map(require('../services/promotionEngine').serialize) });
  } catch (error) {
    console.error('Mobile promotions error:', error);
    res.status(500).json({ error: 'Failed to load mobile promotions' });
  }
});

// The depot (warehouse) that receives this salesman's unloads / returned stock: the territory's default warehouse,
// or the only warehouse when just one exists. Salesmen cannot list /api/warehouse, so the app asks here.
router.get('/depot', async (req, res) => {
  try {
    const me = await db.prisma.user.findUnique({ where: { id: currentUserId(req) }, select: { territory: { select: { defaultWarehouse: { select: { id: true, name: true } } } } } });
    let depot = me?.territory?.defaultWarehouse || null;
    if (!depot) {
      const all = await db.prisma.warehouse.findMany({ select: { id: true, name: true }, take: 2 });
      if (all.length === 1) depot = all[0];
    }
    res.json({ data: depot, warehouseId: depot?.id || null });
  } catch (error) {
    console.error('Mobile depot error:', error);
    res.status(500).json({ error: 'Failed to resolve depot' });
  }
});

router.get('/van-stock', async (req, res) => {
  try {
    const salesmanId = currentUserId(req);
    const assignedVan = await getAssignedVan(isSalesman(req) ? salesmanId : req.query.salesmanId);
    const where = {
      ...scopedSalesmanWhere(req),
      ...(req.query.vanId ? { vanId: req.query.vanId } : {}),
      ...(req.query.productId ? { productId: req.query.productId } : {})
    };

    const stocks = await db.prisma.vanStock.findMany({
      where,
      include: {
        product: true,
        van: true,
        salesman: { select: db.safeUserSelect }
      },
      orderBy: [{ expiryDate: 'asc' }, { updatedAt: 'desc' }],
      take: safeLimit(req.query.limit, 500, 2000)
    });

    res.json({ data: stocks, assignedVan });
  } catch (error) {
    console.error('Mobile van stock error:', error);
    res.status(500).json({ error: 'Failed to load mobile van stock' });
  }
});

router.get('/route/today', async (req, res) => {
  try {
    if (!isSalesman(req)) {
      return res.json({ date: new Date().toISOString(), stops: [] });
    }

    const dayOfWeek = todayDayOfWeek();
    const plans = await db.prisma.beatPlan.findMany({
      where: {
        salesmanId: currentUserId(req),
        isActive: true,
        startDate: { lte: new Date() },
        OR: [{ endDate: null }, { endDate: { gte: startOfToday() } }]
      },
      include: {
        items: {
          where: { dayOfWeek },
          include: { customer: true },
          orderBy: { sequence: 'asc' }
        }
      },
      orderBy: { updatedAt: 'desc' }
    });

    // what already happened today, so a reload does not show a visited shop as waiting
    const [visits, skips] = await Promise.all([
      db.prisma.customerVisit.findMany({ where: { userId: currentUserId(req), checkInTime: { gte: startOfToday(), lte: endOfToday() } }, select: { id: true, customerId: true, checkOutTime: true }, orderBy: { checkInTime: 'asc' } }),
      db.prisma.visitSkip.findMany({ where: { salesmanId: currentUserId(req), visitDate: uaeToday() }, select: { customerId: true } })
    ]);
    const skipped = new Set(skips.map((x) => x.customerId));
    const lastVisit = new Map(visits.map((v) => [v.customerId, v]));
    const progress = (customerId) => {
      const v = lastVisit.get(customerId);
      if (v) return v.checkOutTime ? { status: 'VISITED' } : { status: 'IN_PROGRESS', visitId: v.id };
      return { status: skipped.has(customerId) ? 'SKIPPED' : 'PENDING' };
    };

    const stops = plans.flatMap((plan) => plan.items.map((item) => ({
      id: item.id,
      beatPlanId: plan.id,
      beatPlanName: plan.name,
      sequence: item.sequence,
      dayOfWeek: item.dayOfWeek,
      customerId: item.customerId,
      customer: item.customer,
      ...progress(item.customerId)
    })));

    res.json({ date: new Date().toISOString(), dayOfWeek, plans, stops });
  } catch (error) {
    console.error('Mobile route today error:', error);
    res.status(500).json({ error: 'Failed to load today route' });
  }
});

router.get('/invoices', async (req, res) => {
  try {
    const invoices = await db.prisma.invoice.findMany({
      where: scopedInvoiceWhere(req),
      include: {
        order: { include: { customer: true } },
        invoiceItems: { include: { product: true } },
        collections: true,
        deliveries: true
      },
      orderBy: { createdAt: 'desc' },
      take: safeLimit(req.query.limit, 100)
    });

    res.json({ data: invoices });
  } catch (error) {
    console.error('Mobile invoices error:', error);
    res.status(500).json({ error: 'Failed to load mobile invoices' });
  }
});

router.get('/print/invoices/:id', async (req, res) => {
  try {
    const invoice = await db.prisma.invoice.findFirst({
      where: { id: req.params.id, ...scopedInvoiceWhere(req) },
      include: {
        order: { include: { customer: true } },
        invoiceItems: { include: { product: true } }
      }
    });
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });

    const company = await getCompanySettings();
    const html = req.query.format === 'a4'
      ? compliancePrintService.renderInvoiceHtml({ invoice, items: invoice.invoiceItems, company })
      : compliancePrintService.renderThermalInvoiceHtml({ invoice, items: invoice.invoiceItems, company });
    res.json({ html, documentNo: invoice.invoiceNo, type: 'invoice', format: req.query.format || 'thermal' });
  } catch (error) {
    console.error('Mobile invoice print error:', error);
    res.status(500).json({ error: 'Failed to render invoice print preview' });
  }
});

router.get('/print/collections/:id', async (req, res) => {
  try {
    const collection = await db.prisma.collection.findFirst({
      where: { id: req.params.id, ...scopedCollectionWhere(req) },
      include: { customer: true, invoice: true }
    });
    if (!collection) return res.status(404).json({ error: 'Collection not found' });

    const company = await getCompanySettings();
    const html = compliancePrintService.renderThermalCollectionHtml({ collection, company });
    res.json({ html, documentNo: collection.receiptNo, type: 'collection', format: 'thermal' });
  } catch (error) {
    console.error('Mobile collection print error:', error);
    res.status(500).json({ error: 'Failed to render receipt print preview' });
  }
});

router.get('/print/returns/:id', async (req, res) => {
  try {
    const salesReturn = await db.prisma.salesReturn.findFirst({
      where: { id: req.params.id, ...(isSalesman(req) ? { salesmanId: currentUserId(req) } : {}) },
      include: { customer: true, invoice: true, items: { include: { product: true } } }
    });
    if (!salesReturn) return res.status(404).json({ error: 'Return not found' });

    const company = await getCompanySettings();
    const html = compliancePrintService.renderThermalReturnHtml({ salesReturn, company });
    res.json({ html, documentNo: salesReturn.returnNumber, type: 'return', format: 'thermal' });
  } catch (error) {
    console.error('Mobile return print error:', error);
    res.status(500).json({ error: 'Failed to render return print preview' });
  }
});

router.get('/collections', async (req, res) => {
  try {
    const collections = await db.prisma.collection.findMany({
      where: scopedCollectionWhere(req),
      include: {
        customer: true,
        invoice: { include: { order: true } }
      },
      orderBy: { collectedAt: 'desc' },
      take: safeLimit(req.query.limit, 100)
    });

    res.json({ data: collections });
  } catch (error) {
    console.error('Mobile collections error:', error);
    res.status(500).json({ error: 'Failed to load mobile collections' });
  }
});

router.get('/deliveries', async (req, res) => {
  try {
    const deliveries = await db.prisma.delivery.findMany({
      where: scopedDeliveryWhere(req),
      include: {
        invoice: { include: { order: { include: { customer: true } } } }
      },
      orderBy: { createdAt: 'desc' },
      take: safeLimit(req.query.limit, 100)
    });

    res.json({ data: deliveries });
  } catch (error) {
    console.error('Mobile deliveries error:', error);
    res.status(500).json({ error: 'Failed to load mobile deliveries' });
  }
});

router.get('/returns', async (req, res) => {
  try {
    const returns = await db.prisma.salesReturn.findMany({
      where: scopedSalesmanWhere(req),
      include: {
        customer: true,
        invoice: true,
        order: true,
        items: { include: { product: true } }
      },
      orderBy: { createdAt: 'desc' },
      take: safeLimit(req.query.limit, 100)
    });

    res.json({ data: returns });
  } catch (error) {
    console.error('Mobile returns error:', error);
    res.status(500).json({ error: 'Failed to load mobile returns' });
  }
});

router.get('/expenses', async (req, res) => {
  try {
    const expenses = await db.prisma.expense.findMany({
      where: scopedSalesmanWhere(req),
      orderBy: { date: 'desc' },
      take: safeLimit(req.query.limit, 100)
    });

    res.json({ data: expenses });
  } catch (error) {
    console.error('Mobile expenses error:', error);
    res.status(500).json({ error: 'Failed to load mobile expenses' });
  }
});

router.get('/merchandising', async (req, res) => {
  try {
    const visits = await db.prisma.merchandisingVisit.findMany({
      where: scopedSalesmanWhere(req),
      include: {
        customer: true,
        shelfProducts: { include: { product: true } },
        planogramChecks: true
      },
      orderBy: { visitDate: 'desc' },
      take: safeLimit(req.query.limit, 100)
    });

    res.json({ data: visits });
  } catch (error) {
    console.error('Mobile merchandising error:', error);
    res.status(500).json({ error: 'Failed to load mobile merchandising' });
  }
});

router.get('/performance', async (req, res) => {
  try {
    const salesmanId = currentUserId(req);
    const where = scopedOrderWhere(req);
    const today = { gte: startOfToday(), lte: endOfToday() };

    const [orders, todaySales, collections, visits] = await Promise.all([
      db.prisma.order.count({ where }),
      db.prisma.order.aggregate({ where: { ...where, status: { not: 'CANCELLED' }, orderDate: today }, _sum: { totalAmount: true } }),
      db.prisma.collection.aggregate({
        where: scopedCollectionWhere(req),
        _sum: { amount: true }
      }),
      isSalesman(req)
        ? db.prisma.customerVisit.count({ where: { userId: salesmanId } })
        : Promise.resolve(0)
    ]);

    res.json({
      orders,
      todaySales: Number(todaySales._sum.totalAmount || 0),
      collections: Number(collections._sum.amount || 0),
      visits
    });
  } catch (error) {
    console.error('Mobile performance error:', error);
    res.status(500).json({ error: 'Failed to load mobile performance' });
  }
});

// Competitor coverage: the salesman's own target for the current month (UAE time) with achievement and customer/item lines.
router.get('/my-target', async (req, res) => {
  try {
    if (req.user.role !== 'SALESMAN') return res.json(null);
    res.json(await require('../services/targetService').myCurrentTarget(req.user));
  } catch (error) {
    console.error('My target error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Competitor coverage: offline reference data for surveys and asset checks (the phone caches it).
router.get('/field-kit', async (req, res) => {
  try {
    res.json(await require('../services/fieldExecutionService').fieldKit(req.user));
  } catch (error) {
    console.error('Field kit error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
