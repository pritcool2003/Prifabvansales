const db = require('../database');

/**
 * Central audit trail writer.
 *
 * - `record()` is STRICT: it is awaited and throws on failure. Use it inside a
 *   Prisma transaction (pass the tx client as `prisma`) so a financial/stock
 *   change and its audit row commit or roll back together.
 * - `recordSafe()` never throws; use it for read/report/auth style events.
 *
 * The user id comes from the JWT payload field `userId` (req.user.userId).
 */

const userIdFrom = (actor) => actor?.user?.userId || actor?.userId || actor?.user?.id || actor?.id || null;

const requestMeta = (actor) => {
  const req = actor?.headers || actor?.ip ? actor : actor?.req;
  if (!req) return {};
  return {
    ipAddress: req.ip || req.connection?.remoteAddress,
    userAgent: req.headers?.['user-agent']
  };
};

const buildData = ({ actor, entity, entityId, action, details }) => {
  if (!entity || !entityId || !action) {
    throw new Error('audit: entity, entityId and action are required');
  }
  return {
    userId: userIdFrom(actor),
    entity,
    entityId: String(entityId),
    action,
    diffJson: { ...(details || {}), ...requestMeta(actor) }
  };
};

async function record({ prisma = db.prisma, actor, entity, entityId, action, details }) {
  return prisma.auditLog.create({ data: buildData({ actor, entity, entityId, action, details }) });
}

async function recordSafe(params) {
  try {
    return await record(params);
  } catch (error) {
    console.error('Audit log error:', error.message);
    return null;
  }
}

module.exports = { record, recordSafe, userIdFrom };
