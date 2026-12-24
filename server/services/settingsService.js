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
  }),
  // Return authorisation thresholds (2026-12-24, SalesWorx "return authorization thresholds"). A return whose value AND units are
  // both within the limits is approved automatically; anything larger waits for a supervisor. null = every return waits.
  'returns.authorization': Object.freeze({ autoApproveMaxValue: null, autoApproveMaxUnits: null }),
  // Automatic field warnings (2026-12-24): unvisited outlets after this UAE hour, sales behind the month by this many
  // percentage points, van stock at or below this many units.
  'alerts.fieldWarnings': Object.freeze({ enabled: true, unvisitedAlertHour: 19, targetLagPercent: 15, lowStockUnits: 5 })
});

function validateSetting(key, value, fail) {
  const numOrNull = (k, { int = false, min = 0, max = 1e9 } = {}) => {
    if (value[k] === undefined) return;
    if (value[k] === null || value[k] === '') { value[k] = null; return; }
    const v = Number(value[k]);
    if (!Number.isFinite(v) || v < min || v > max || (int && !Number.isInteger(v))) fail(`${k} must be ${int ? 'a whole number' : 'a number'} from ${min} to ${max}`);
    value[k] = v;
  };
  if (key === 'returns.authorization') {
    for (const k of Object.keys(value)) if (!['autoApproveMaxValue', 'autoApproveMaxUnits'].includes(k)) fail(`Unknown field ${k}`);
    numOrNull('autoApproveMaxValue', { max: 1e7 }); numOrNull('autoApproveMaxUnits', { int: true, max: 1e6 });
  }
  if (key === 'alerts.fieldWarnings') {
    for (const k of Object.keys(value)) if (!['enabled', 'unvisitedAlertHour', 'targetLagPercent', 'lowStockUnits'].includes(k)) fail(`Unknown field ${k}`);
    if (value.enabled !== undefined && typeof value.enabled !== 'boolean') fail('enabled must be true or false');
    for (const [k, o] of [['unvisitedAlertHour', { int: true, max: 23 }], ['targetLagPercent', { max: 100 }], ['lowStockUnits', { int: true, max: 100000 }]]) {
      numOrNull(k, o);
      if (value[k] === null) fail(`${k} is required`);
    }
  }
}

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
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    const error = new Error('value must be an object'); error.statusCode = 400; error.code = 'INVALID_SETTING'; throw error;
  }
  value = { ...value };
  validateSetting(key, value, (m) => { const error = new Error(m); error.statusCode = 400; error.code = 'INVALID_SETTING'; throw error; });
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
