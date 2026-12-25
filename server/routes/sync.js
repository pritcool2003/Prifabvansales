const fieldExecution = require('../services/fieldExecutionService');
const fieldControl = require('../services/fieldControlService');
const fieldEvidence = require('../services/fieldEvidenceService');
const express = require('express');
const router = express.Router();
const stockConflictService = require('../services/stockConflictService');
const receivables = require('../services/receivables');
const db = require('../database');
const requireRole = require('../middleware/requireRole');
const orderService = require('../services/orderService');
const collectionService = require('../services/collectionService');
const settlementService = require('../services/settlementService');
const returnService = require('../services/returnService');
const inventoryService = require('../services/inventoryService');
const stockLedgerService = require('../services/stockLedgerService');
const { executeIdempotent } = require('../services/idempotencyService');
const { reserveOfflineRange } = require('../services/offlineNumberRangeService');
const { getDubaiBusinessDayRange } = require('../services/dubaiTimeService');

router.use(requireRole(['ADMIN', 'ACCOUNTANT', 'SALESMAN']));

const SYNC_SUPPORTED_ENTITIES = Object.freeze([
  { name: 'customers', direction: 'pull-push', cursorField: 'updatedAt' },
  { name: 'products', direction: 'pull', cursorField: 'updatedAt' },
  { name: 'prices', direction: 'pull', cursorField: 'updatedAt' },
  { name: 'promotions', direction: 'pull', cursorField: 'updatedAt' },
  { name: 'routeJourneyPlan', direction: 'pull', cursorField: 'updatedAt' },
  { name: 'vanStock', direction: 'pull', cursorField: 'updatedAt' },
  { name: 'orders', direction: 'pull-push', cursorField: 'updatedAt' },
  { name: 'invoices', direction: 'pull', cursorField: 'updatedAt' },
  { name: 'collections', direction: 'pull-push', cursorField: 'updatedAt' },
  { name: 'returns', direction: 'pull-push', cursorField: 'updatedAt' },
  { name: 'visits', direction: 'pull-push', cursorField: 'updatedAt' },
  { name: 'expenses', direction: 'pull-push', cursorField: 'updatedAt' },
  { name: 'dayStartEnd', direction: 'pull-push', cursorField: 'updatedAt' },
  { name: 'settlements', direction: 'push', cursorField: 'updatedAt' },
  { name: 'vanUnloads', direction: 'push', cursorField: 'updatedAt' },
  { name: 'stockCounts', direction: 'push', cursorField: 'updatedAt' },
  { name: 'transferReceipts', direction: 'push', cursorField: 'updatedAt' }
]);

const currentUserId = (req) => req.user?.userId;
const isSalesman = (req) => req.user?.role === 'SALESMAN';

const parseSince = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const updatedSince = (since) => since ? { updatedAt: { gt: since } } : {};
const createdSince = (since) => since ? { createdAt: { gt: since } } : {};

router.get('/manifest', (req, res) => {
  res.json({
    version: 1,
    generatedAt: new Date().toISOString(),
    entities: SYNC_SUPPORTED_ENTITIES,
    idempotency: {
      keyField: 'clientRequestId',
      header: 'Idempotency-Key',
      retrySafeEntities: ['orders', 'collections', 'returns', 'visits', 'expenses', 'dayStartEnd', 'settlements', 'vanUnloads', 'stockCounts', 'transferReceipts']
    },
    conflictCodes: [
      'STOCK_CONFLICT',
      'PRICE_CHANGED',
      'CUSTOMER_NOT_FOUND',
      'CUSTOMER_BLOCKED',
      'CREDIT_LIMIT_EXCEEDED',
      'DUPLICATE_PAYMENT',
      'INVOICE_ALREADY_SETTLED',
      'RETURN_APPROVAL_REQUIRED'
    ]
  });
});

router.get('/issues', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const where = {
      status: { in: ['FAILED', 'RESOLVED'] }
    };
    if (req.query.status) where.status = String(req.query.status).toUpperCase();
    if (req.query.entity) where.entityType = String(req.query.entity);

    const [items, summary, stockVariances] = await Promise.all([
      db.prisma.idempotencyRecord.findMany({
        where,
        include: { user: { select: db.safeUserSelect } },
        orderBy: { updatedAt: 'desc' },
        take: Math.min(Number(req.query.limit) || 100, 300)
      }),
      db.prisma.idempotencyRecord.groupBy({
        by: ['status'],
        where: { status: { in: ['FAILED', 'RESOLVED'] } },
        _count: { status: true }
      }),
      db.prisma.stockLedger.findMany({
        where: {
          notes: { contains: 'Negative van stock variance' }
        },
        include: {
          product: { select: { id: true, name: true, itemCode: true } }
        },
        orderBy: { createdAt: 'desc' },
        take: Math.min(Number(req.query.limit) || 100, 300)
      })
    ]);

    res.json({
      data: items,
      idempotencyIssues: items,
      stockVariances,
      summary: summary.reduce((acc, row) => {
        acc[row.status] = row._count.status;
        return acc;
      }, {})
    });
  } catch (error) {
    console.error('Fetch sync issues error:', error);
    res.status(500).json({ error: 'Failed to fetch sync issues' });
  }
});

router.put('/issues/:id/resolve', requireRole(['ADMIN', 'ACCOUNTANT']), async (req, res) => {
  try {
    const issue = await db.prisma.idempotencyRecord.update({
      where: { id: req.params.id },
      data: {
        status: 'RESOLVED',
        errorMessage: req.body?.notes
          ? `${req.body.notes}`
          : 'Resolved by backoffice'
      },
      include: { user: { select: db.safeUserSelect } }
    });
    res.json(issue);
  } catch (error) {
    console.error('Resolve sync issue error:', error);
    if (require('../middleware/dbErrors')(res, error)) return;
    res.status(500).json({ error: 'Failed to resolve sync issue' });
  }
});

router.get('/bootstrap', async (req, res) => {
  try {
    const since = parseSince(req.query.since);
    const salesmanId = isSalesman(req) ? currentUserId(req) : req.query.salesmanId;
    const salesmanScope = isSalesman(req) ? { salesmanId: currentUserId(req) } : {};
    // Keyset paging (M4.1): each paged entity returns up to `limit` rows ordered by (updatedAt, id) and a cursor; the
    // client repeats the call with ?cursor={"products":"<iso>|<id>",...} until no entity reports hasMore. This is what
    // makes the initial sync complete for catalogues larger than 1,000 rows.
    const PAGE = Math.min(Math.max(parseInt(req.query.limit, 10) || 500, 1), 1000);
    let cursors = {};
    try { cursors = req.query.cursor ? JSON.parse(String(req.query.cursor)) : {}; } catch { cursors = {}; }
    const keyset = (name) => {
      const raw = cursors[name];
      if (!raw) return updatedSince(since);
      const [iso, id] = String(raw).split('|');
      const at = new Date(iso);
      if (Number.isNaN(at.getTime())) return updatedSince(since);
      return { OR: [{ updatedAt: { gt: at } }, { updatedAt: at, id: { gt: id || '' } }] };
    };
    const ORDER = [{ updatedAt: 'asc' }, { id: 'asc' }];
    // A full pull only carries recent order history (default 90 days, BOOTSTRAP_ORDER_DAYS): a salesman's complete order history
    // grows without bound and was being downloaded in full on every initial sync (found by the M4.2 load test).
    const ORDER_DAYS = Math.max(1, parseInt(process.env.BOOTSTRAP_ORDER_DAYS, 10) || 90);
    const orderWindow = since ? {} : { createdAt: { gte: new Date(Date.now() - ORDER_DAYS * 86400000) } };
    // Same customer scope as the mobile endpoints (beat plan, else territory read from the database), never the token claim
    const customerScope = isSalesman(req)
      ? (await require('../services/customerScope').getMobileCustomerScope(req.user)).where
      : {};

    // Later pages carry only the paged entities: the others were complete on the first page and made every page heavier.
    const firstPage = !Object.keys(cursors).length;
    const once = (run) => (firstPage ? run() : Promise.resolve([]));

    const [
      customersRaw,
      productsRaw,
      customerPricesRaw,
      promotionsRaw,
      journeyPlans,
      vanStock,
      ordersRaw,
      invoices,
      collections,
      returns,
      visits,
      expenses,
      shifts
    ] = await Promise.all([
      db.prisma.customer.findMany({
        where: { deletedAt: null, ...customerScope, ...keyset('customers') },
        take: PAGE + 1,
        orderBy: ORDER
      }),
      db.prisma.product.findMany({
        where: { deletedAt: null, ...keyset('products') },
        take: PAGE + 1,
        orderBy: ORDER
      }),
      db.prisma.customerPricing.findMany({
        // Only the salesman's customers' prices (contract prices of other customers are not shipped to devices). A full pull
        // carries active rules; an incremental pull also carries deactivated ones so the device stops offering them.
        where: { ...(since ? {} : { isActive: true }), ...(Object.keys(customerScope).length ? { customer: { is: customerScope } } : {}), ...keyset('customerPrices') },
        take: PAGE + 1,
        orderBy: ORDER
      }).catch(() => []),
      db.prisma.promotion.findMany({
        where: { ...keyset('promotions') },
        take: PAGE + 1,
        orderBy: ORDER
      }),
      once(() => db.prisma.beatPlan.findMany({
        where: {
          ...(salesmanId ? { salesmanId } : {}),
          ...updatedSince(since)
        },
        include: { items: true },
        take: 300,
        orderBy: { updatedAt: 'asc' }
      })),
      salesmanId && firstPage
        ? db.prisma.vanStock.findMany({
          where: { salesmanId, ...updatedSince(since) },
          include: { product: true },
          take: 1000,
          orderBy: { updatedAt: 'asc' }
        })
        : Promise.resolve([]),
      db.prisma.order.findMany({
        where: { deletedAt: null, ...salesmanScope, ...keyset('orders'), ...orderWindow },
        include: { orderItems: true },
        take: PAGE + 1,
        orderBy: ORDER
      }),
      once(() => db.prisma.invoice.findMany({
        where: { deletedAt: null, ...(isSalesman(req) ? { order: { salesmanId: currentUserId(req) } } : {}), ...updatedSince(since), ...orderWindow },
        include: { invoiceItems: true },
        take: 1000,
        orderBy: { updatedAt: 'asc' }
      })),
      once(() => db.prisma.collection.findMany({
        where: { deletedAt: null, ...(isSalesman(req) ? { invoice: { order: { salesmanId: currentUserId(req) } } } : {}), ...updatedSince(since) },
        take: 1000,
        orderBy: { updatedAt: 'asc' }
      })),
      once(() => db.prisma.salesReturn.findMany({
        where: { ...salesmanScope, ...updatedSince(since) },
        include: { items: true },
        take: 1000,
        orderBy: { updatedAt: 'asc' }
      })),
      once(() => db.prisma.customerVisit.findMany({
        where: { ...(isSalesman(req) ? { userId: currentUserId(req) } : {}), ...updatedSince(since) },
        take: 1000,
        orderBy: { updatedAt: 'asc' }
      })),
      once(() => db.prisma.expense.findMany({
        where: { ...(isSalesman(req) ? { salesmanId: currentUserId(req) } : {}), ...updatedSince(since) },
        take: 1000,
        orderBy: { updatedAt: 'asc' }
      })),
      once(() => db.prisma.shift.findMany({
        where: { ...(isSalesman(req) ? { salesmanId: currentUserId(req) } : {}), ...updatedSince(since) },
        take: 300,
        orderBy: { updatedAt: 'asc' }
      }))
    ]);

    const page = (rows) => {
      const hasMore = rows.length > PAGE;
      const kept = hasMore ? rows.slice(0, PAGE) : rows;
      const last = kept[kept.length - 1];
      return { rows: kept, hasMore, cursor: last ? `${new Date(last.updatedAt).toISOString()}|${last.id}` : null };
    };
    const pc = page(customersRaw); const pp = page(productsRaw); const pcp = page(customerPricesRaw); const ppr = page(promotionsRaw); const po = page(ordersRaw);
    // Authoritative receivable per customer, computed on the server (never the denormalised customers.current_balance)
    const outstanding = await receivables.getOutstandingByCustomer(pc.rows.map((c) => c.id));
    const customers = pc.rows.map((c) => {
      const o = outstanding.get(c.id) || {};
      return { ...c, currentBalance: o.netBalance ?? 0, outstandingBalance: o.netBalance ?? 0, invoiceOutstanding: o.invoiceOutstanding ?? 0, unappliedOnAccount: o.unappliedOnAccount ?? 0, unappliedCreditNotes: o.unappliedCreditNotes ?? 0, debitNotesOutstanding: o.debitNotesOutstanding ?? 0 };
    });
    const products = pp.rows; const customerPrices = pcp.rows; const promotions = ppr.rows.map(require('../services/promotionEngine').serialize); const orders = po.rows;
    const pagination = { customers: { hasMore: pc.hasMore, cursor: pc.cursor }, products: { hasMore: pp.hasMore, cursor: pp.cursor }, customerPrices: { hasMore: pcp.hasMore, cursor: pcp.cursor }, promotions: { hasMore: ppr.hasMore, cursor: ppr.cursor }, orders: { hasMore: po.hasMore, cursor: po.cursor } };

    res.json({
      serverTime: new Date().toISOString(),
      since: since?.toISOString() || null,
      pageSize: PAGE,
      hasMore: Object.values(pagination).some((p) => p.hasMore),
      pagination,
      entities: {
        customers,
        products,
        prices: { productPrices: products.map((p) => ({ productId: p.id, price: p.price, updatedAt: p.updatedAt })), customerPrices },
        promotions,
        routeJourneyPlan: journeyPlans,
        vanStock,
        orders,
        invoices,
        collections,
        returns,
        visits,
        expenses,
        dayStartEnd: shifts
      }
    });
  } catch (error) {
    console.error('Sync bootstrap error:', error);
    res.status(500).json({ error: 'Failed to build sync bootstrap' });
  }
});

router.post('/numbers/reserve', async (req, res) => {
  try {
    const range = await reserveOfflineRange({
      salesmanId: isSalesman(req) ? currentUserId(req) : req.body.salesmanId,
      deviceId: req.body.deviceId,
      businessDate: req.body.businessDate,
      documentType: req.body.documentType,
      rangeSize: req.body.rangeSize
    });
    res.status(201).json(range);
  } catch (error) {
    console.error('Reserve offline range error:', error);
    res.status(error.statusCode || 500).json({ error: error.message || 'Failed to reserve number range' });
  }
});

router.post('/push', async (req, res) => {
  const operations = Array.isArray(req.body?.operations) ? req.body.operations : [];
  if (operations.length === 0) {
    return res.status(400).json({ error: 'operations must contain at least one item' });
  }

  const results = [];
  for (const operation of operations) {
    const payload = operation.payload || {};
    const clientRequestId = operation.clientRequestId || payload.clientRequestId || payload.client_request_id;
    const scopedReq = {
      ...req,
      body: { ...payload, clientRequestId },
      get: (header) => {
        if (header === 'Idempotency-Key' || header === 'X-Client-Request-Id') return clientRequestId;
        return req.get(header);
      }
    };

    try {
      const result = await executeIdempotent({
        req: scopedReq,
        entityType: operation.entity,
        action: operation.action || 'create',
        handler: ({ clientRequestId: id }) => executeOperation(operation.entity, operation.action || 'create', {
          ...payload,
          clientRequestId: id
        }, req)
      });
      results.push({
        clientRequestId,
        entity: operation.entity,
        status: 'synced',
        statusCode: result.statusCode,
        replayed: result.replayed,
        resource: result.body
      });
    } catch (error) {
      console.error('Sync operation failed:', operation.entity, operation.action, error);
      let routed = false;
      if (error.code === 'STOCK_CONFLICT' && operation.entity === 'orders') {
        try {
          await stockConflictService.record({ clientRequestId, entity: 'orders', salesmanId: currentUserId(req), payload, error });
          routed = true;
        } catch (parkError) { console.error('Could not park stock conflict:', parkError); }
      }
      results.push({
        clientRequestId,
        entity: operation.entity,
        status: 'failed',
        statusCode: error.statusCode || 500,
        code: error.code || 'SYNC_OPERATION_FAILED',
        error: routed ? `${error.message}. Sent to a supervisor for resolution.` : error.message,
        routedToSupervisor: routed || undefined,
        details: error.details
      });
    }
  }

  const failed = results.filter((item) => item.status === 'failed');
  res.status(failed.length ? 207 : 200).json({ results });
});

async function executeOperation(entity, action, payload, req) {
  if (action !== 'create') {
    const error = new Error(`Sync action ${action} is not implemented for ${entity}`);
    error.statusCode = 501;
    throw error;
  }

  // Licensed modules (2026-12-24): work captured offline for a module this installation does not have is refused.
  const ENTITY_MODULES = { surveyResponses: 'SURVEYS_ASSETS', assetVerifications: 'SURVEYS_ASSETS', assetServiceRequests: 'SURVEYS_ASSETS', shelfAudits: 'MERCHANDISING', deliverySignatures: 'DELIVERY' };
  if (ENTITY_MODULES[entity]) await require('../services/licenceService').assertEnabled(ENTITY_MODULES[entity]);
  switch (entity) {
    case 'orders':
      return orderService.createOrder(payload, req.user, { isOfflineSync: true });
    case 'collections':
      return collectionService.createCollection(payload, req.user, { clientRequestId: payload.clientRequestId });
    case 'expenses':
      return createExpense(payload, req);
    case 'visits':
      return createVisit(payload, req);
    case 'returns':
      return createReturn(payload, req);
    case 'dayStartEnd':
      return syncDayStartEnd(payload, req);
    case 'settlements':
      return syncSettlement(payload, req);
    // Stock operations captured offline. Each is idempotent: the clientRequestId is the ledger reference / the
    // receipt quantity is cumulative, so a retry after a timeout can never post stock twice.
    case 'vanUnloads':
      return inventoryService.unloadVan({ ...payload, clientRequestId: payload.clientRequestId }, req.user);
    case 'stockCounts':
      return stockLedgerService.createReconciliation({
        salesmanId: isSalesman(req) ? currentUserId(req) : payload.salesmanId, warehouseId: payload.warehouseId, businessDate: payload.businessDate,
        items: payload.items, notes: `Mobile count ${payload.clientRequestId || ''}`.trim()
      }, req.user);
    // Competitor coverage: survey answers, asset checks and asset service requests captured offline (idempotent by clientRequestId).
    case 'surveyResponses':
      return fieldExecution.createSurveyResponse(payload, req.user);
    case 'assetVerifications':
      return fieldExecution.createAssetVerification(payload, req.user);
    case 'assetServiceRequests':
      return fieldExecution.createServiceRequest(payload, req.user);
    case 'fieldAlerts':
      return fieldControl.reportAlert(payload, req.user);
    case 'messages':
      return fieldControl.sendMessage(payload, req.user);
    case 'visitSkips':
      return require('../services/fieldWarningsService').recordSkip(payload, req.user);
    case 'deliverySignatures':
      return fieldEvidence.captureSignature(payload.deliveryId, payload, req.user);
    case 'shelfAudits':
      return fieldEvidence.recordShelfAuditVisit(payload, req.user);
    case 'customerContacts':
      return fieldEvidence.saveContact(payload.customerId, null, payload, req.user);
    case 'transferReceipts':
      return inventoryService.receiveWarehouseTransfer(payload.transferId, { items: payload.items }, req.user);
    default: {
      const error = new Error(`Entity ${entity} is not push-enabled`);
      error.statusCode = 501;
      throw error;
    }
  }
}

async function createExpense(payload, req) {
  const salesmanId = isSalesman(req) ? currentUserId(req) : payload.salesmanId;
  const expenseNumber = await db.reserveDocumentNumber('EXP');
  return db.prisma.expense.create({
    data: {
      expenseNumber,
      clientRequestId: payload.clientRequestId,
      salesmanId,
      category: payload.category,
      amount: payload.amount,
      date: new Date(payload.date || new Date()),
      description: payload.description,
      receiptUrl: payload.receiptUrl || payload.receipt_url,
      notes: payload.notes,
      status: 'Pending'
    }
  });
}

async function createVisit(payload, req) {
  const customerId = payload.customerId || payload.customer_id;
  const latitude = payload.checkInLat ?? payload.check_in_lat;
  const longitude = payload.checkInLng ?? payload.check_in_lng;
  const checkInTime = payload.checkInTime ? new Date(payload.checkInTime) : new Date();
  if (payload.clientRequestId) {
    const existing = await db.prisma.customerVisit.findUnique({ where: { clientRequestId: payload.clientRequestId } });
    if (existing) return existing;
  }
  // Competitor coverage (2026-12-24): offline visits get the same geofence / fake-GPS evaluation as online check-ins. They
  // already happened, so they are stored (unverified) with a supervisor alert instead of being refused.
  const location = isSalesman(req) && customerId
    ? await fieldControl.evaluateVisitLocation({
      user: req.user, customerId, latitude, longitude, isMocked: payload.isMocked === true || payload.is_mocked === true,
      approvalCode: payload.approvalCode, occurredAt: checkInTime, ref: payload.clientRequestId, mode: 'offline'
    }).catch((e) => { if (e instanceof fieldControl.FieldControlError && e.code === 'APPROVAL_INVALID') return { isGeofenceVerified: false, distanceFromStore: null, approval: null }; throw e; })
    : { isGeofenceVerified: false, distanceFromStore: null, approval: null };
  return db.prisma.customerVisit.create({
    data: {
      clientRequestId: payload.clientRequestId,
      userId: isSalesman(req) ? currentUserId(req) : payload.userId,
      customerId,
      checkInTime,
      checkOutTime: payload.checkOutTime ? new Date(payload.checkOutTime) : null,
      checkInLat: latitude,
      checkInLng: longitude,
      checkOutLat: payload.checkOutLat || payload.check_out_lat,
      checkOutLng: payload.checkOutLng || payload.check_out_lng,
      notes: payload.notes,
      isGeofenceVerified: location.isGeofenceVerified,
      distanceFromStore: location.distanceFromStore,
      isMockedLocation: payload.isMocked === true || payload.is_mocked === true,
      geofenceApprovalId: location.approval?.id || null
    }
  });
}

async function createReturn(payload, req) {
  // The return number comes from the RT series inside returnService. (It used to consume the CN credit-note
  // series, which burned tax credit-note numbers on every synced return.)
  return returnService.createSalesReturn(payload, req.user);
}

async function syncDayStartEnd(payload, req) {
  const salesmanId = isSalesman(req) ? currentUserId(req) : payload.salesmanId;
  if (payload.type === 'end') {
    const active = await db.getActiveShift(salesmanId);
    if (!active) {
      const error = new Error('No active shift found to end');
      error.statusCode = 409;
      error.code = 'DAY_ALREADY_CLOSED';
      throw error;
    }
    const businessDay = getDubaiBusinessDayRange(active.startTime);
    const shift = await db.endShift(active.id, {
      endOdometer: payload.endOdometer,
      clientRequestId: payload.clientRequestId,
      cashCollected: payload.cashCollected,
      notes: payload.notes
    });
    return { ...shift, dubaiBusinessDay: businessDay };
  }

  const businessDay = getDubaiBusinessDayRange();
  const shift = await db.startShift({
    salesmanId,
    vanId: payload.vanId,
    clientRequestId: payload.clientRequestId,
    startOdometer: payload.startOdometer || 0,
    notes: payload.notes
  });
  return { ...shift, dubaiBusinessDay: businessDay };
}

async function syncSettlement(payload, req) {
  const settlement = await settlementService.createSettlement(payload, req.user);
  if (payload.submit === false) return settlement;
  return settlementService.submitSettlement(settlement.id, req.user);
}

module.exports = router;
module.exports.SYNC_SUPPORTED_ENTITIES = SYNC_SUPPORTED_ENTITIES;
