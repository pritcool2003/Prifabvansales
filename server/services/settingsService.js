const db = require('../database');
const auditService = require('./auditService');

/** Typed defaults for configuration stored in system_settings. */
const DEFAULTS = Object.freeze({
  'inventory.allocation': Object.freeze({
    // TERRITORY_DEFAULT | MOST_STOCK | PRIORITY_LIST | MANUAL
    strategy: 'TERRITORY_DEFAULT',
    // fill a shortfall from other warehouses
    allowSplit: false,
    // allocate what is available and leave the rest unfulfilled
    allowPartial: false,
    // allocate automatically when an office / pre-sales order is approved
    autoAllocateOnApproval: true,
    // create the tax invoice when the delivery is confirmed (DELIVERY) or leave it manual (MANUAL)
    invoiceOn: 'DELIVERY',
    warehousePriority: [],
    // roles that may choose a warehouse other than the strategy's
    overrideRoles: ['ADMIN', 'ACCOUNTANT', 'SUPERVISOR', 'WAREHOUSE']
  })
});

const VALID_STRATEGIES = ['TERRITORY_DEFAULT', 'MOST_STOCK', 'PRIORITY_LIST', 'MANUAL'];

async function get(key, prisma = db.prisma) {
  const row = await prisma.systemSetting.findUnique({ where: { key } });
  const base = DEFAULTS[key] || {};
  return { ...base, ...(row?.value || {}) };
}

async function set(key, value, user) {
  if (!DEFAULTS[key]) {
    const error = new Error(`Unknown setting ${key}`);
    error.statusCode = 404;
    throw error;
  }
  if (key === 'inventory.allocation') {
    if (value.strategy && !VALID_STRATEGIES.includes(value.strategy)) {
      const error = new Error(`strategy must be one of ${VALID_STRATEGIES.join(', ')}`);
      error.statusCode = 400;
      error.code = 'INVALID_SETTING';
      throw error;
    }
    if (value.invoiceOn && !['DELIVERY', 'MANUAL'].includes(value.invoiceOn)) {
      const error = new Error('invoiceOn must be DELIVERY or MANUAL');
      error.statusCode = 400;
      error.code = 'INVALID_SETTING';
      throw error;
    }
  }
  return db.prisma.$transaction(async (tx) => {
    const before = await get(key, tx);
    const merged = { ...before, ...value };
    await tx.systemSetting.upsert({ where: { key }, update: { value: merged, updatedBy: user?.userId || null }, create: { key, value: merged, updatedBy: user?.userId || null } });
    await auditService.record({ prisma: tx, actor: { userId: user?.userId }, entity: 'SystemSetting', entityId: key, action: 'SETTING_CHANGED', details: { before, after: merged } });
    return merged;
  });
}

module.exports = { DEFAULTS, VALID_STRATEGIES, get, set };
