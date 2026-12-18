const assert = require('assert');
const {
  PERMISSIONS,
  getPermissionsForRole,
  hasPermission,
  getPermissionMatrix
} = require('../server/services/permissionMatrix');
const {
  APPROVAL_TYPES,
  APPROVAL_STATUSES
} = require('../server/services/backofficeApprovalService');
const { getDateRange } = require('../server/services/operationalReportService');

assert.strictEqual(hasPermission('ADMIN', PERMISSIONS.APPROVAL_DECIDE), true);
assert.strictEqual(hasPermission('ACCOUNTANT', PERMISSIONS.REPORT_VAT), true);
assert.strictEqual(hasPermission('SUPERVISOR', PERMISSIONS.REPORT_VISIT_PRODUCTIVITY), true);
assert.strictEqual(hasPermission('WAREHOUSE', PERMISSIONS.REPORT_VAN_STOCK), true);
assert.strictEqual(hasPermission('AUDITOR', PERMISSIONS.APPROVAL_CREATE), false);
assert.strictEqual(getPermissionsForRole('SALESMAN').includes(PERMISSIONS.REPORT_VAT), false);

const matrix = getPermissionMatrix();
assert.ok(matrix.find((row) => row.role === 'ADMIN'));
assert.ok(Object.keys(APPROVAL_TYPES).includes('CUSTOMER_UNBLOCK'));
assert.strictEqual(APPROVAL_STATUSES.PENDING, 'PENDING');

const range = getDateRange({ from: '2026-04-01', to: '2026-04-02' });
assert.strictEqual(range.start.toISOString().slice(0, 10), '2026-04-01');
assert.strictEqual(range.end.toISOString().slice(0, 10), '2026-04-02');

console.log('Phase 6 backoffice smoke checks passed');
