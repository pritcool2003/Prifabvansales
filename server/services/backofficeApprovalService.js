const db = require('../database');

const APPROVAL_TYPES = Object.freeze({
  DISCOUNT_OVERRIDE: 'DISCOUNT_OVERRIDE',
  CREDIT_OVERRIDE: 'CREDIT_OVERRIDE',
  RETURN_APPROVAL: 'RETURN_APPROVAL',
  STOCK_ADJUSTMENT: 'STOCK_ADJUSTMENT',
  SETTLEMENT_VARIANCE: 'SETTLEMENT_VARIANCE',
  CUSTOMER_UNBLOCK: 'CUSTOMER_UNBLOCK'
});

const APPROVAL_STATUSES = Object.freeze({
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED'
});

const APPROVER_ROLES = new Set(['ADMIN', 'ACCOUNTANT', 'SUPERVISOR']);

class BackofficeApprovalError extends Error {
  constructor(message, statusCode = 400, code = 'BACKOFFICE_APPROVAL_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const currentUserId = (user) => user?.userId;
const isApprover = (user) => APPROVER_ROLES.has(user?.role);

const includeApprovalDetails = Object.freeze({
  requestedBy: { select: db.safeUserSelect },
  decidedBy: { select: db.safeUserSelect }
});

const assertKnownType = (type) => {
  if (!Object.values(APPROVAL_TYPES).includes(type)) {
    throw new BackofficeApprovalError('Invalid approval type');
  }
};

const createApprovalRequest = async (input, user) => {
  const type = String(input.type || '').toUpperCase();
  assertKnownType(type);
  const targetType = String(input.targetType || input.target_type || '').trim();
  const targetId = input.targetId || input.target_id;
  if (!targetType || !targetId) {
    throw new BackofficeApprovalError('targetType and targetId are required');
  }

  return db.prisma.$transaction(async (prisma) => {
    const approvalNo = await db.reserveDocumentNumber('APR', 'MAIN', prisma);
    return prisma.backofficeApproval.create({
      data: {
        approvalNo,
        type,
        targetType,
        targetId,
        requestedById: currentUserId(user),
        reason: input.reason || null,
        payload: input.payload || undefined
      },
      include: includeApprovalDetails
    });
  });
};

const listApprovals = async (query, user) => {
  const where = {};
  if (query.type) where.type = String(query.type).toUpperCase();
  if (query.status) where.status = String(query.status).toUpperCase();
  if (query.target_type || query.targetType) where.targetType = query.target_type || query.targetType;
  if (query.target_id || query.targetId) where.targetId = query.target_id || query.targetId;
  if (!isApprover(user) && user?.role !== 'AUDITOR') where.requestedById = currentUserId(user);

  return db.prisma.backofficeApproval.findMany({
    where,
    include: includeApprovalDetails,
    orderBy: { createdAt: 'desc' },
    take: Math.min(Number(query.limit) || 100, 200)
  });
};

const getApproval = async (id, user) => {
  const approval = await db.prisma.backofficeApproval.findUnique({
    where: { id },
    include: includeApprovalDetails
  });
  if (!approval) throw new BackofficeApprovalError('Approval request not found', 404);
  if (!isApprover(user) && user?.role !== 'AUDITOR' && approval.requestedById !== currentUserId(user)) {
    throw new BackofficeApprovalError('Approval request not found', 404);
  }
  return approval;
};

const applyApprovedAction = async (prisma, approval, user) => {
  if (approval.type === APPROVAL_TYPES.RETURN_APPROVAL) {
    return prisma.salesReturn.update({
      where: { id: approval.targetId },
      data: { status: 'APPROVED' }
    });
  }

  if (approval.type === APPROVAL_TYPES.CUSTOMER_UNBLOCK) {
    return prisma.customer.update({
      where: { id: approval.targetId },
      data: { isBlocked: false, status: 'active' }
    });
  }

  // Discount, credit, stock adjustment, and settlement variance approvals are recorded
  // as control decisions here. The downstream transaction is intentionally kept explicit
  // for the first Phase 6 foundation.
  return null;
};

const decideApproval = async (id, decision, user) => {
  if (!isApprover(user)) {
    throw new BackofficeApprovalError('Only admin, accountant, or supervisor can decide approvals', 403);
  }

  const normalizedDecision = String(decision.status || decision.decision || '').toUpperCase();
  if (![APPROVAL_STATUSES.APPROVED, APPROVAL_STATUSES.REJECTED].includes(normalizedDecision)) {
    throw new BackofficeApprovalError('Decision must be APPROVED or REJECTED');
  }

  return db.prisma.$transaction(async (prisma) => {
    const approval = await prisma.backofficeApproval.findUnique({ where: { id } });
    if (!approval) throw new BackofficeApprovalError('Approval request not found', 404);
    if (approval.status !== APPROVAL_STATUSES.PENDING) {
      throw new BackofficeApprovalError('Approval request has already been decided', 409);
    }

    if (normalizedDecision === APPROVAL_STATUSES.APPROVED) {
      await applyApprovedAction(prisma, approval, user);
    }

    return prisma.backofficeApproval.update({
      where: { id },
      data: {
        status: normalizedDecision,
        decidedById: currentUserId(user),
        decidedAt: new Date(),
        decisionNotes: decision.notes || decision.decisionNotes || null
      },
      include: includeApprovalDetails
    });
  });
};

module.exports = {
  APPROVAL_TYPES,
  APPROVAL_STATUSES,
  BackofficeApprovalError,
  createApprovalRequest,
  listApprovals,
  getApproval,
  decideApproval
};
