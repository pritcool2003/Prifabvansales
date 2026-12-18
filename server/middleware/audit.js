const db = require('../database');
module.exports = function audit(entity, action) {
  return (req, res, next) => {
    res.on('finish', () => {
      try {
        if (res.locals.audit_entity_id) {
          db.prisma.auditLog.create({
            data: {
              userId: req.user?.id || null,
              entity,
              entityId: res.locals.audit_entity_id,
              action,
              diffJson: JSON.stringify(res.locals.audit_diff||{})
            }
          });
        }
      } catch(e) { /* noop */ }
    });
    next();
  };
};
