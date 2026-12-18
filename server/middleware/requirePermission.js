const { hasPermission } = require('../services/permissionMatrix');

module.exports = function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    if (!hasPermission(req.user.role, permission)) {
      return res.status(403).json({
        error: 'Insufficient permissions',
        permission,
        role: req.user.role
      });
    }
    return next();
  };
};
