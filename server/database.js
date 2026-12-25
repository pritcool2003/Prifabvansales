const { PrismaClient } = require('@prisma/client');
const { calculateInvoice } = require('./services/vatService');

const SAFE_USER_SELECT = Object.freeze({
  id: true,
  email: true,
  name: true,
  phone: true,
  role: true,
  territoryId: true,
  createdAt: true,
  updatedAt: true
});

const toNumber = (value) => Number(value || 0);

const getDayRange = (date = new Date()) => {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  const end = new Date(date);
  end.setHours(23, 59, 59, 999);
  return { start, end };
};

const getMonthRange = (date = new Date()) => {
  const start = new Date(date.getFullYear(), date.getMonth(), 1);
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 1);
  return { start, end };
};

const getOrderScope = (userId, role) => {
  const where = { deletedAt: null };
  if (role === 'SALESMAN') where.salesmanId = userId;
  return where;
};

// M4.3D: default rows created at startup. Seeding is INSERT-IF-MISSING only: an existing row is never read back and
// rewritten, so counters, prefixes, padding, branch and active flags of existing series (and the company settings) are
// never reset. The statement is `INSERT ... ON CONFLICT DO NOTHING` (Prisma createMany skipDuplicates), so concurrent
// starters (other processes, tests, scripts) cannot collide on the unique keys.
const DEFAULT_COMPANY_SETTINGS = Object.freeze({
  id: 1,
  companyName: 'Vansales Distribution LLC',
  companyNameAr: 'شركة فان سيلز للتوزيع ذ.م.م', // was stored as question marks (lost encoding); fixed 2026-12-24
  companyTrn: '100123456700003',
  companyAddress: 'Dubai Investment Park, Dubai, UAE',
  companyAddressAr: 'مجمع دبي للاستثمار، دبي، الإمارات العربية المتحدة', // was question marks; fixed 2026-12-24
  bilingualPrints: true,
  timezone: 'Asia/Dubai',
  currency: 'AED'
});
const DEFAULT_DOCUMENT_SERIES = Object.freeze([
  { type: 'SO', prefix: 'SO-25-' },
  { type: 'SI', prefix: 'SI-25-' },
  { type: 'RC', prefix: 'RC-25-' },
  { type: 'CN', prefix: 'CN-25-' },
  { type: 'DN', prefix: 'DN-25-' },
  { type: 'EXP', prefix: 'EXP-25-' },
  { type: 'PO', prefix: 'PO-25-' },
  { type: 'SET', prefix: 'SET-25-' },
  { type: 'APR', prefix: 'APR-25-' }
]);

class DatabaseWrapper {
  /**
   * @param {{ autoInitialize?: boolean }} options autoInitialize (default true) starts initialization immediately so that
   *   scripts and tests that never wait keep working. Anything that needs the defaults must `await db.initializeData()`;
   *   the API does so before it starts listening.
   */
  constructor(options = {}) {
    this.prisma = new PrismaClient({
      log: process.env.NODE_ENV === 'production'
        ? ['warn', 'error']
        : ['query', 'info', 'warn', 'error'],
    });
    this.safeUserSelect = SAFE_USER_SELECT;
    this._initPromise = null;
    this._initialized = false;
    this.initError = null;

    console.log('?? Connected to PostgreSQL database via Prisma');
    if (options.autoInitialize !== false) {
      // The failure is logged and kept in `initError` by initializeData(); the rejection is also delivered to every caller
      // that awaits initializeData(), so it is only marked as handled here (no unhandled-rejection crash in scripts/tests).
      this.ready = this.initializeData();
      this.ready.catch(() => {});
    }
  }

  /** True once required initialization has succeeded. Used by /ready. */
  isInitialized() {
    return this._initialized;
  }

  /**
   * Explicitly awaitable and idempotent. Concurrent and repeated calls on this instance share one run; after a failure the
   * next call retries. Rejects (and logs) if required initialization cannot be completed.
   */
  initializeData() {
    if (!this._initPromise) {
      this._initPromise = this._runInitialization().then(
        (summary) => {
          this._initialized = true;
          this.initError = null;
          return summary;
        },
        (error) => {
          this._initialized = false;
          this.initError = error;
          this._initPromise = null;
          console.error('Error initializing database:', error);
          throw error;
        }
      );
    }
    return this._initPromise;
  }

  async _runInitialization() {
    const company = await this.prisma.settingsCompany.createMany({ data: [DEFAULT_COMPANY_SETTINGS], skipDuplicates: true });

    // Look first so that, in the steady state, nothing is inserted (and no sequence values are consumed); the insert itself
    // is still conflict-safe for the case where another process creates the same row in between.
    const types = DEFAULT_DOCUMENT_SERIES.map((s) => s.type);
    const existing = await this.prisma.documentSeries.findMany({
      where: { branch: 'MAIN', active: true, type: { in: types } },
      select: { type: true }
    });
    const have = new Set(existing.map((s) => s.type));
    const missing = DEFAULT_DOCUMENT_SERIES.filter((s) => !have.has(s.type));
    let seriesCreated = 0;
    if (missing.length > 0) {
      const created = await this.prisma.documentSeries.createMany({
        data: missing.map((s) => ({ type: s.type, branch: 'MAIN', prefix: s.prefix, nextNo: 1, padding: 5, active: true })),
        skipDuplicates: true
      });
      seriesCreated = created.count;
    }

    console.log(`? Database initialization completed (default series created: ${seriesCreated}, already present: ${types.length - seriesCreated})`);
    return { companySettingsCreated: company.count, seriesCreated };
  }

  // User methods
  async getUserByEmail(email) {
    return this.prisma.user.findUnique({
      where: { email }
    });
  }

  async getUserById(id) {
    return this.prisma.user.findUnique({
      where: { id },
      select: SAFE_USER_SELECT
    });
  }

  async getUsers(role) {
    const where = {
      deletedAt: null
    };
    if (role) where.role = role;
    return this.prisma.user.findMany({
      where,
      select: SAFE_USER_SELECT,
      orderBy: { name: 'asc' }
    });
  }

  async createUser(userData) {
    return this.prisma.user.create({
      data: userData
    });
  }

  async updateUser(id, userData) {
    return this.prisma.user.update({
      where: { id },
      data: userData,
      select: SAFE_USER_SELECT
    });
  }

  async deleteUser(id) {
    // Soft delete
    return this.prisma.user.update({
      where: { id },
      data: { deletedAt: new Date() }
    });
  }

  // Refresh token methods
  async createRefreshToken(token, userId, expiresAt) {
    return this.prisma.refreshToken.create({
      data: {
        token,
        userId,
        expiresAt
      }
    });
  }

  async getRefreshToken(token) {
    return this.prisma.refreshToken.findUnique({
      where: { token },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            role: true,
            deletedAt: true
          }
        }
      }
    });
  }

  async deleteRefreshToken(token) {
    return this.prisma.refreshToken.delete({
      where: { token }
    });
  }

  async deleteUserRefreshTokens(userId) {
    return this.prisma.refreshToken.deleteMany({
      where: { userId }
    });
  }

  // Dashboard methods
  async getDashboardStats(userId, role) {
    const whereOrder = getOrderScope(userId, role);
    const today = getDayRange();
    const todayCollectionScope = role === 'SALESMAN'
      ? { invoice: { order: { salesmanId: userId } } }
      : {};

    const [
      totalCustomers,
      totalProducts,
      totalOrders,
      activeOrders,
      pendingOrders,
      completedOrders,
      totalRevenue,
      recentOrders,
      lowStockProducts,
      todaysVisits,
      todaysSales,
      todaysCollections,
      totalVans,
      activeVans
    ] = await Promise.all([
      this.prisma.customer.count({ where: { deletedAt: null } }),
      this.prisma.product.count({ where: { deletedAt: null } }),
      this.prisma.order.count({ where: whereOrder }),
      this.prisma.order.count({ where: { ...whereOrder, status: { in: ['PENDING', 'CONFIRMED', 'DISPATCHED'] } } }),
      this.prisma.order.count({ where: { ...whereOrder, status: 'PENDING' } }),
      this.prisma.order.count({ where: { ...whereOrder, status: 'DELIVERED' } }),
      this.prisma.order.aggregate({
        where: { ...whereOrder, status: 'DELIVERED' },
        _sum: { totalAmount: true }
      }),
      this.prisma.order.findMany({
        where: whereOrder,
        take: 5,
        orderBy: { createdAt: 'desc' },
        include: { customer: true }
      }),
      this.prisma.product.findMany({
        where: {
          deletedAt: null,
          stockQuantity: { lte: this.prisma.product.fields.minStockLevel },
          status: 'active'
        },
        take: 5,
        orderBy: { stockQuantity: 'asc' }
      }),
      role === 'SALESMAN' ? this.prisma.customerVisit.count({
        where: {
          userId,
          checkInTime: {
            gte: today.start,
            lte: today.end
          }
        }
      }) : Promise.resolve(0),
      this.prisma.order.aggregate({
        where: {
          ...whereOrder,
          status: { not: 'CANCELLED' },
          createdAt: {
            gte: today.start,
            lte: today.end
          }
        },
        _sum: { totalAmount: true }
      }),
      this.prisma.collection.aggregate({
        where: {
          ...todayCollectionScope,
          collectedAt: {
            gte: today.start,
            lte: today.end
          },
          deletedAt: null
        },
        _sum: { amount: true }
      }),
      role === 'SALESMAN'
        ? this.prisma.van.count({ where: { salesmanId: userId } })
        : this.prisma.van.count(),
      this.prisma.attendance.count({
        where: {
          ...(role === 'SALESMAN' ? { userId } : { user: { role: 'SALESMAN' } }),
          date: today.start,
          checkOutTime: null
        }
      })
    ]);

    const completionBase = totalOrders - await this.prisma.order.count({ where: { ...whereOrder, status: 'CANCELLED' } });
    const completionRate = completionBase > 0 ? (completedOrders / completionBase) * 100 : 0;

    return {
      totalCustomers,
      totalProducts,
      totalOrders,
      activeOrders,
      pendingOrders,
      completedOrders,
      totalRevenue: toNumber(totalRevenue._sum.totalAmount),
      completionRate,
      totalVans,
      activeVans,
      recentOrders: recentOrders.map(order => ({
        ...order,
        totalAmount: toNumber(order.totalAmount),
        customer_name: order.customer.name
      })),
      lowStockProducts,
      todaysVisits,
      todaysSales: toNumber(todaysSales._sum.totalAmount),
      todaysCollections: toNumber(todaysCollections._sum.amount)
    };
  }

  async getDashboardRevenueTrend(userId, role) {
    const whereOrder = getOrderScope(userId, role);
    const days = Array.from({ length: 7 }, (_, index) => {
      const date = new Date();
      date.setDate(date.getDate() - (6 - index));
      const { start, end } = getDayRange(date);
      return {
        name: start.toLocaleDateString('en-US', { weekday: 'short' }),
        date: start.toISOString().slice(0, 10),
        start,
        end,
        value: 0
      };
    });

    const orders = await this.prisma.order.findMany({
      where: {
        ...whereOrder,
        status: 'DELIVERED',
        createdAt: {
          gte: days[0].start,
          lte: days[days.length - 1].end
        }
      },
      select: {
        createdAt: true,
        totalAmount: true
      }
    });

    const totalsByDate = new Map(days.map(day => [day.date, 0]));
    orders.forEach((order) => {
      const key = order.createdAt.toISOString().slice(0, 10);
      totalsByDate.set(key, (totalsByDate.get(key) || 0) + toNumber(order.totalAmount));
    });

    return days.map(({ name, date }) => ({
      name,
      date,
      value: totalsByDate.get(date) || 0
    }));
  }

  async getDashboardActivity(userId, role) {
    const whereOrder = getOrderScope(userId, role);
    const relationOrderScope = role === 'SALESMAN'
      ? { invoice: { order: { salesmanId: userId } } }
      : {};

    const [orders, deliveries, collections, lowStockProducts] = await Promise.all([
      this.prisma.order.findMany({
        where: whereOrder,
        take: 5,
        orderBy: { createdAt: 'desc' },
        include: { customer: true }
      }),
      this.prisma.delivery.findMany({
        where: {
          ...relationOrderScope,
          deletedAt: null
        },
        take: 5,
        orderBy: { createdAt: 'desc' },
        include: {
          invoice: {
            include: {
              order: {
                include: { customer: true }
              }
            }
          }
        }
      }),
      this.prisma.collection.findMany({
        where: {
          ...relationOrderScope,
          deletedAt: null
        },
        take: 5,
        orderBy: { collectedAt: 'desc' },
        include: { customer: true }
      }),
      role === 'SALESMAN' ? Promise.resolve([]) : this.prisma.product.findMany({
        where: {
          deletedAt: null,
          stockQuantity: { lte: this.prisma.product.fields.minStockLevel },
          status: 'active'
        },
        take: 5,
        orderBy: { stockQuantity: 'asc' }
      })
    ]);

    const events = [
      ...orders.map(order => ({
        id: `order-${order.id}`,
        type: 'order',
        message: `Order ${order.orderNumber} from ${order.customer?.name || 'customer'}`,
        time: order.createdAt,
        amount: toNumber(order.totalAmount)
      })),
      ...deliveries.map(delivery => ({
        id: `delivery-${delivery.id}`,
        type: 'delivery',
        message: `Delivery ${delivery.status.toLowerCase()} for ${delivery.invoice?.order?.customer?.name || 'customer'}`,
        time: delivery.deliveredAt || delivery.createdAt
      })),
      ...collections.map(collection => ({
        id: `collection-${collection.id}`,
        type: 'collection',
        message: `Collection ${collection.receiptNo} from ${collection.customer?.name || 'customer'}`,
        time: collection.collectedAt,
        amount: toNumber(collection.amount)
      })),
      ...lowStockProducts.map(product => ({
        id: `stock-${product.id}`,
        type: 'alert',
        message: `Low stock: ${product.name}`,
        time: product.updatedAt
      }))
    ];

    return events
      .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())
      .slice(0, 8)
      .map(event => ({
        ...event,
        time: event.time.toISOString()
      }));
  }

  async getDashboardTopPerformers() {
    const now = new Date();
    const { start, end } = getMonthRange(now);
    const month = now.getMonth() + 1;
    const year = now.getFullYear();

    const [salesmen, salesByUser, targets] = await Promise.all([
      this.prisma.user.findMany({
        where: { role: 'SALESMAN', deletedAt: null },
        select: { id: true, name: true }
      }),
      this.prisma.order.groupBy({
        by: ['salesmanId'],
        where: {
          status: 'DELIVERED',
          salesmanId: { not: null },
          deletedAt: null,
          createdAt: { gte: start, lt: end }
        },
        _sum: { totalAmount: true }
      }),
      this.prisma.salesTarget.findMany({
        where: {
          targetPeriodMonth: month,
          targetPeriodYear: year
        }
      })
    ]);

    const salesMap = new Map(salesByUser.map(row => [row.salesmanId, toNumber(row._sum.totalAmount)]));
    const targetMap = new Map(targets.map(target => [target.salesmanId, toNumber(target.salesTargetAmount)]));

    return salesmen
      .map(salesman => {
        const sales = salesMap.get(salesman.id) || 0;
        const target = targetMap.get(salesman.id) || 0;
        return {
          id: salesman.id,
          name: salesman.name,
          sales,
          target,
          progress: target > 0 ? Math.min((sales / target) * 100, 100) : 0
        };
      })
      .sort((a, b) => b.sales - a.sales)
      .slice(0, 5);
  }

  async getDashboardFleetStatus(userId, role) {
    const today = getDayRange();
    const vans = await this.prisma.van.findMany({
      where: role === 'SALESMAN' ? { salesmanId: userId } : {},
      include: {
        salesman: {
          select: {
            id: true,
            name: true,
            email: true,
            locationLogs: {
              orderBy: { timestamp: 'desc' },
              take: 1
            },
            attendance: {
              where: { date: today.start },
              take: 1
            }
          }
        }
      },
      orderBy: { plateNumber: 'asc' }
    });

    return vans.map((van) => {
      const attendance = van.salesman?.attendance?.[0] || null;
      const location = van.salesman?.locationLogs?.[0] || null;
      const status = !van.salesman
        ? 'UNASSIGNED'
        : attendance
          ? (attendance.checkOutTime ? 'OFF_DUTY' : 'ON_DUTY')
          : 'OFFLINE';

      return {
        id: van.id,
        plateNumber: van.plateNumber,
        model: van.model,
        salesmanName: van.salesman?.name || 'Unassigned',
        salesmanEmail: van.salesman?.email || null,
        status,
        latitude: location ? toNumber(location.latitude) : null,
        longitude: location ? toNumber(location.longitude) : null,
        speed: location ? toNumber(location.speed) : null,
        batteryLevel: location?.batteryLevel || null,
        lastSeenAt: location?.timestamp?.toISOString() || null,
        checkInTime: attendance?.checkInTime?.toISOString() || null
      };
    });
  }

  // Category methods
  async getCategories() {
    return this.prisma.category.findMany({
      orderBy: { name: 'asc' }
    });
  }

  async createCategory(categoryData) {
    return this.prisma.category.create({
      data: categoryData
    });
  }

  async updateCategory(id, categoryData) {
    return this.prisma.category.update({
      where: { id },
      data: categoryData
    });
  }

  async deleteCategory(id) {
    return this.prisma.category.delete({
      where: { id }
    });
  }

  // Product methods
  async getProducts() {
    return this.prisma.product.findMany({
      where: { deletedAt: null },
      include: { category: true },
      orderBy: { name: 'asc' }
    });
  }

  async createProduct(productData) {
    return this.prisma.product.create({
      data: productData
    });
  }

  async updateProduct(id, productData) {
    return this.prisma.product.update({
      where: { id },
      data: productData
    });
  }

  async deleteProduct(id) {
    return this.prisma.product.update({
      where: { id },
      data: { deletedAt: new Date() }
    });
  }

  // Customer methods
  async getCustomers() {
    return this.prisma.customer.findMany({
      where: { deletedAt: null },
      orderBy: { name: 'asc' }
    });
  }

  async createCustomer(customerData) {
    return this.prisma.customer.create({
      data: customerData
    });
  }

  async updateCustomer(id, customerData) {
    return this.prisma.customer.update({
      where: { id },
      data: customerData
    });
  }

  async deleteCustomer(id) {
    return this.prisma.customer.update({
      where: { id },
      data: { deletedAt: new Date() }
    });
  }

  // Order methods
  async getOrders(userId, role) {
    const where = {};
    if (role === 'SALESMAN') {
      where.salesmanId = userId;
    }

    return this.prisma.order.findMany({
      where,
      include: { customer: true, salesman: { select: SAFE_USER_SELECT } },
      orderBy: { createdAt: 'desc' }
    });
  }

  async createOrder(orderData) {
    const { order_items, ...orderInfo } = orderData;

    return this.prisma.order.create({
      data: {
        ...orderInfo,
        orderItems: {
          create: order_items?.map(item => ({
            productId: item.product_id,
            quantity: item.quantity,
            unitPrice: item.unit_price,
            totalPrice: item.quantity * item.unit_price
          })) || []
        }
      },
      include: { orderItems: true }
    });
  }

  async updateOrder(id, orderData) {
    return this.prisma.order.update({
      where: { id },
      data: orderData
    });
  }

  async deleteOrder(id) {
    // An invoiced or finished order is a business record: it can be cancelled, never deleted. Others are hidden, not erased.
    const order = await this.prisma.order.findFirst({ where: { id, deletedAt: null }, select: { status: true, _count: { select: { invoices: true } } } });
    if (!order) throw Object.assign(new Error('Order not found'), { code: 'P2025' });
    if (order._count.invoices || !['PENDING', 'CANCELLED'].includes(order.status)) throw Object.assign(new Error('Order is in use'), { code: 'P2003' });
    return this.prisma.order.update({ where: { id }, data: { deletedAt: new Date() } });
  }

  async reserveDocumentNumber(type, branch = 'MAIN', prisma = this.prisma) {
    const series = await prisma.documentSeries.findFirst({
      where: { type, branch, active: true },
      select: { id: true }
    });

    if (!series) {
      // M4.3F: the original wording is kept as the prefix; the rest tells an operator what to do.
      { const e = new Error(`Active document series not configured for ${type}/${branch}. ST and CUST are not created automatically: run "node server/scripts/seedDocumentSeries.js --apply" (without --apply it is a dry run). For any other type, create the series (ADMIN: POST /api/series).`); e.statusCode = 503; e.code = 'SERIES_NOT_CONFIGURED'; throw e; }
    }

    const updated = await prisma.documentSeries.update({
      where: { id: series.id },
      data: { nextNo: { increment: 1 } },
      select: { prefix: true, padding: true, nextNo: true }
    });

    const reservedNo = updated.nextNo - 1;
    return `${updated.prefix}${String(reservedNo).padStart(updated.padding, '0')}`;
  }

  // Invoice methods
  async createInvoiceFromOrder(orderId) {
    // Discount-aware, delegated to invoiceService (one invoice per order, never moves stock).
    return require('./services/invoiceService').createInvoiceForOrder(orderId);
  }

  async getInvoices() {
    return this.prisma.invoice.findMany({
      include: {
        order: {
          include: { customer: true }
        }
      },
      orderBy: { createdAt: 'desc' }
    });
  }

  async getInvoiceById(id) {
    return this.prisma.invoice.findUnique({
      where: { id },
      include: {
        order: {
          include: { customer: true }
        }
      }
    });
  }

  async getInvoiceItems(invoiceId) {
    return this.prisma.invoiceItem.findMany({
      where: { invoiceId },
      include: { product: true }
    });
  }

  // Delivery methods
  async createDeliveryForInvoice(invoiceId) {
    return this.prisma.delivery.create({
      data: {
        invoiceId,
        status: 'PENDING'
      }
    });
  }

  async getDeliveries(filters = {}) {
    const where = {};
    if (filters.status) {
      where.status = filters.status;
    }

    return this.prisma.delivery.findMany({
      where,
      include: {
        invoice: {
          include: {
            order: {
              include: { customer: true }
            }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });
  }

  async getDeliveryById(id) {
    return this.prisma.delivery.findUnique({
      where: { id },
      include: {
        invoice: {
          include: {
            order: {
              include: { customer: true }
            }
          }
        }
      }
    });
  }

  async completeDelivery(id, data) {
    return this.prisma.delivery.update({
      where: { id },
      data: {
        status: 'DELIVERED',
        deliveredAt: new Date(),
        signedBy: data.signed_by,
        proofUrl: data.proof_url,
        notes: data.notes
      }
    });
  }

  // Collection methods
  async createCollection(data) {
    const now = new Date();
    const receiptNo = `COL-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}-${Date.now().toString().slice(-4)}`;

    return this.prisma.collection.create({
      data: {
        customerId: data.customer_id,
        invoiceId: data.invoice_id,
        method: data.method,
        amount: data.amount,
        refNo: data.ref_no,
        receiptNo
      }
    });
  }

  async getCollections(filters = {}) {
    const where = {};
    if (filters.customer_id) {
      where.customerId = filters.customer_id;
    }
    if (filters.invoice_id) {
      where.invoiceId = filters.invoice_id;
    }

    return this.prisma.collection.findMany({
      where,
      include: {
        customer: true,
        invoice: true
      },
      orderBy: { collectedAt: 'desc' }
    });
  }

  // Route methods
  async createRoute(data) {
    return this.prisma.route.create({
      data
    });
  }

  async getRoutes() {
    return this.prisma.route.findMany({
      include: {
        _count: {
          select: { routeCustomers: true }
        }
      },
      orderBy: { name: 'asc' }
    });
  }

  async getRoutePlan(routeId) {
    const stops = await this.prisma.routeCustomer.findMany({
      where: { routeId },
      include: { customer: true },
      orderBy: { sequence: 'asc' }
    });
    // the route page reads these names; without them every stop was shown blank
    return stops.map((x) => ({ ...x, customer_id: x.customerId, customer_name: x.customer?.name, address: x.customer?.address || x.customer?.officeAddress || '', phone: x.customer?.phone || '', visit_days: x.visitDays || '' }));
  }

  async assignCustomerToRoute(routeId, customerId, sequence, visitDays) {
    return this.prisma.routeCustomer.upsert({
      where: {
        routeId_customerId: {
          routeId,
          customerId
        }
      },
      update: {
        sequence,
        visitDays
      },
      create: {
        routeId,
        customerId,
        sequence,
        visitDays
      }
    });
  }

  async getTodaysRoute(weekday) {
    return this.prisma.routeCustomer.findMany({
      where: {
        visitDays: {
          contains: weekday
        }
      },
      include: {
        customer: true,
        route: true
      },
      orderBy: { sequence: 'asc' }
    });
  }

  // Company settings methods
  async getCompanySettings() {
    return this.prisma.settingsCompany.findUnique({
      where: { id: 1 }
    });
  }

  async updateCompanySettings(data) {
    return this.prisma.settingsCompany.update({
      where: { id: 1 },
      data
    });
  }

  // Van Stock methods
  async getVanStock(filters = {}) {
    const where = {};
    if (filters.salesman_id) {
      where.salesmanId = filters.salesman_id;
    }
    if (filters.product_id) {
      where.productId = filters.product_id;
    }

    const stocks = await this.prisma.vanStock.findMany({
      where,
      include: {
        product: true,
        salesman: { select: SAFE_USER_SELECT }
      },
      orderBy: { updatedAt: 'desc' }
    });

    // Transform to match frontend interface
    return stocks.map(stock => ({
      id: stock.id,
      salesman_id: stock.salesmanId,
      salesman_name: stock.salesman.name,
      product_id: stock.productId,
      product_name: stock.product.name,
      product_sku: stock.product.sku,
      quantity: stock.quantity,
      last_updated: stock.updatedAt
    }));
  }

  async updateVanStock(salesmanId, productId, quantity) {
    return this.prisma.vanStock.upsert({
      where: {
        salesmanId_productId: {
          salesmanId,
          productId
        }
      },
      update: {
        quantity
      },
      create: {
        salesmanId,
        productId,
        quantity
      }
    });
  }

  // Shift/Day Management methods
  async getShifts(filters = {}) {
    const where = {};
    if (filters.salesmanId) where.salesmanId = filters.salesmanId;
    if (filters.status) where.status = filters.status;

    return this.prisma.shift.findMany({
      where,
      include: {
        salesman: { select: SAFE_USER_SELECT },
        van: true
      },
      orderBy: { startTime: 'desc' }
    });
  }

  async getActiveShift(salesmanId) {
    return this.prisma.shift.findFirst({
      where: {
        salesmanId,
        status: 'ACTIVE'
      },
      include: {
        van: true
      }
    });
  }

  async startShift(data) {
    // Check if there is already an active shift
    const active = await this.getActiveShift(data.salesmanId);
    if (active) {
      throw new Error('An active shift already exists for this salesman.');
    }

    return this.prisma.shift.create({
      data: {
        salesmanId: data.salesmanId,
        vanId: data.vanId,
        clientRequestId: data.clientRequestId,
        startOdometer: data.startOdometer,
        notes: data.notes,
        status: 'ACTIVE'
      }
    });
  }

  async endShift(id, data) {
    return this.prisma.shift.update({
      where: { id },
      data: {
        status: 'CLOSED',
        endTime: new Date(),
        endOdometer: data.endOdometer,
        clientRequestId: data.clientRequestId,
        cashCollected: data.cashCollected || 0,
        notes: data.notes
      }
    });
  }

  async close() {
    await this.prisma.$disconnect();
  }
}

// Export singleton instance
const db = new DatabaseWrapper();
module.exports = db;
// M4.3D: the class and the default rows are exported so tests can simulate several concurrent starters.
module.exports.DatabaseWrapper = DatabaseWrapper;
module.exports.DEFAULT_DOCUMENT_SERIES = DEFAULT_DOCUMENT_SERIES;
