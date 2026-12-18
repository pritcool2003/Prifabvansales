/**
 * Role guard that distinguishes reads from writes, for routers mounted with app.use(path, authenticateToken, methodRoles(...), router).
 *   methodRoles({ read: ['ADMIN', ...], write: ['ADMIN', ...] })
 * read applies to GET/HEAD/OPTIONS, write to every other method. A missing list means "any authenticated role".
 * Same 401/403 contract as requireRole.
 */
module.exports = function methodRoles({ read, write } = {}) {
  return function methodRolesGuard(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    const isRead = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const allowed = isRead ? read : write;
    if (!allowed || allowed.includes(req.user.role)) return next();
    return res.status(403).json({ error: 'Insufficient permissions', required: allowed, current: req.user.role });
  };
};
