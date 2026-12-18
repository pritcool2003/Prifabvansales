const db = require('../database');

/**
 * Which customers a user may see on the mobile app / in the sync bootstrap (single definition, M4.1).
 * Salesman: customers on the active beat plan; else the customers of the salesman's territory (looked up in the database,
 * never trusted from the token); else - outside production only - every active customer. In production an unassigned
 * salesman sees nothing until a beat plan or territory is assigned.
 * Returns { where, source } where `where` is a Prisma customer filter.
 */
async function getMobileCustomerScope(user) {
  if (!user || user.role !== 'SALESMAN') return { where: { deletedAt: null }, source: 'all' };

  const salesmanId = user.userId;
  const [dbUser, beatItems] = await Promise.all([
    db.prisma.user.findUnique({ where: { id: salesmanId }, select: { territoryId: true } }),
    db.prisma.beatPlanItem.findMany({ where: { beatPlan: { salesmanId, isActive: true } }, select: { customerId: true } })
  ]);

  const beatCustomerIds = [...new Set(beatItems.map((item) => item.customerId).filter(Boolean))];
  if (beatCustomerIds.length > 0) return { where: { deletedAt: null, id: { in: beatCustomerIds } }, source: 'beatPlan' };
  if (dbUser?.territoryId) return { where: { deletedAt: null, territoryId: dbUser.territoryId }, source: 'territory' };

  const allowUnassigned = process.env.NODE_ENV !== 'production' || process.env.SALESMAN_UNASSIGNED_SEES_ALL === 'true';
  if (allowUnassigned) return { where: { deletedAt: null, status: 'active' }, source: 'unassignedFallback' };
  return { where: { deletedAt: null, id: { in: [] } }, source: 'unassignedNone' };
}

module.exports = { getMobileCustomerScope };
