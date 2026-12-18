const express = require('express');
const router = express.Router();
const requirePermission = require('../middleware/requirePermission');
const { PERMISSIONS, getPermissionMatrix } = require('../services/permissionMatrix');
const approvalService = require('../services/backofficeApprovalService');

const handleError = (res, error, fallback) => {
  console.error(fallback, error);
  res.status(error.statusCode || 500).json({
    error: error.statusCode ? error.message : fallback,
    code: error.code
  });
};

router.get('/permissions', requirePermission(PERMISSIONS.PERMISSION_MATRIX_VIEW), (req, res) => {
  res.json({
    roles: getPermissionMatrix(),
    permissions: PERMISSIONS
  });
});

router.get('/approvals', requirePermission(PERMISSIONS.APPROVAL_VIEW), async (req, res) => {
  try {
    const approvals = await approvalService.listApprovals(req.query, req.user);
    res.json(approvals);
  } catch (error) {
    handleError(res, error, 'Failed to fetch approval requests');
  }
});

router.get('/approvals/:id', requirePermission(PERMISSIONS.APPROVAL_VIEW), async (req, res) => {
  try {
    const approval = await approvalService.getApproval(req.params.id, req.user);
    res.json(approval);
  } catch (error) {
    handleError(res, error, 'Failed to fetch approval request');
  }
});

router.post('/approvals', requirePermission(PERMISSIONS.APPROVAL_CREATE), async (req, res) => {
  try {
    const approval = await approvalService.createApprovalRequest(req.body, req.user);
    console.log(`Backoffice approval requested: ${approval.approvalNo}`);
    res.status(201).json(approval);
  } catch (error) {
    handleError(res, error, 'Failed to create approval request');
  }
});

router.post('/approvals/:id/decision', requirePermission(PERMISSIONS.APPROVAL_DECIDE), async (req, res) => {
  try {
    const approval = await approvalService.decideApproval(req.params.id, req.body, req.user);
    console.log(`Backoffice approval decided: ${approval.approvalNo} -> ${approval.status}`);
    res.json(approval);
  } catch (error) {
    handleError(res, error, 'Failed to decide approval request');
  }
});

module.exports = router;
