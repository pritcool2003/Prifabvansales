const crypto = require('crypto');
const db = require('../database');

class IdempotencyError extends Error {
  constructor(message, statusCode = 409, code = 'IDEMPOTENCY_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const stableStringify = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;

  return `{${Object.keys(value).sort().map((key) =>
    `${JSON.stringify(key)}:${stableStringify(value[key])}`
  ).join(',')}}`;
};

const hashRequest = ({ entityType, action, body }) => {
  const { clientRequestId, client_request_id, ...requestBody } = body || {};
  return crypto
    .createHash('sha256')
    .update(stableStringify({ entityType, action, body: requestBody }))
    .digest('hex');
};

const getClientRequestId = (req, body = req.body) => {
  return body?.clientRequestId ||
    body?.client_request_id ||
    req.get?.('Idempotency-Key') ||
    req.get?.('X-Client-Request-Id');
};

const buildReplayResponse = (record) => ({
  replayed: true,
  statusCode: record.statusCode || 200,
  body: record.responseBody
});

// An IN_PROGRESS record older than this is considered abandoned (default 5 minutes; write transactions time out after 30 s).
const leaseMs = () => Math.max(60000, parseInt(process.env.IDEMPOTENCY_LEASE_MS, 10) || 300000);

async function takeOverStale(record) {
  const updatedAt = record.updatedAt instanceof Date ? record.updatedAt : new Date(record.updatedAt);
  if (Date.now() - updatedAt.getTime() < leaseMs()) return false;
  const claimed = await db.prisma.idempotencyRecord.updateMany({
    where: { id: record.id, status: 'IN_PROGRESS', updatedAt },
    data: { updatedAt: new Date(), errorCode: 'LEASE_TAKEN_OVER', errorMessage: `IN_PROGRESS since ${updatedAt.toISOString()}; taken over by a retry` }
  });
  return claimed.count === 1;
}

// Entities whose business row stores the clientRequestId under a UNIQUE constraint.
const RECOVERABLE = Object.freeze({ orders: 'order', returns: 'salesReturn', collections: 'collection', expenses: 'expense', visits: 'customerVisit' });
async function recoverCommitted(entityType, clientRequestId) {
  const model = RECOVERABLE[entityType];
  if (!model || !db.prisma[model]) return null;
  return db.prisma[model].findUnique({ where: { clientRequestId } });
}

/**
 * Runs a write once per clientRequestId/user/request-hash combination.
 * Completed records replay their persisted response, which makes mobile retry
 * safe after a timeout or dropped connection.
 */
async function executeIdempotent({ req, entityType, action, handler }) {
  const clientRequestId = getClientRequestId(req);
  if (!clientRequestId) {
    const body = await handler({ clientRequestId: null });
    return { replayed: false, statusCode: 201, body };
  }

  const userId = req.user?.userId || null;
  const requestHash = hashRequest({ entityType, action, body: req.body || {} });
  const findRecord = () => db.prisma.idempotencyRecord.findUnique({
    where: {
      clientRequestId_userId: {
        clientRequestId,
        userId
      }
    }
  });
  let existing = await findRecord();

  // M4.3F: simultaneous first pushes of the same operation all find "no record" and all try to create it. The losers used to
  // fail with a raw P2002 (HTTP 500 / SYNC_OPERATION_FAILED) although nothing was wrong: exactly one execution was already
  // protected by the unique key. Now a loser re-reads the record under the SAME key (verifying it really is the expected record)
  // and continues as an ordinary duplicate: replay if completed, "already being processed" (409) otherwise. Any other error,
  // and a P2002 for which no such record exists, is rethrown unchanged.
  if (!existing) {
    try {
      await db.prisma.idempotencyRecord.create({
        data: {
          clientRequestId,
          userId,
          entityType,
          action,
          requestHash,
          status: 'IN_PROGRESS'
        }
      });
    } catch (error) {
      if (error?.code !== 'P2002') throw error;
      existing = await findRecord();
      if (!existing) throw error;
    }
  }

  if (existing) {
    if (existing.requestHash !== requestHash) {
      throw new IdempotencyError(
        'clientRequestId has already been used with a different payload',
        409,
        'IDEMPOTENCY_KEY_REUSED'
      );
    }

    if (existing.status === 'COMPLETED') return buildReplayResponse(existing);
    if (existing.status === 'IN_PROGRESS') {
      // Takeover fix (M4.4.5A finding D-A3): a record left IN_PROGRESS by a crashed or killed process used to block its key
      // forever. A record older than the lease (far longer than any write transaction may run) is taken over by exactly one
      // retry (compare-and-set on updatedAt). If the original write had in fact committed, the business row carrying this
      // clientRequestId is found and replayed instead of writing again; business tables keep clientRequestId UNIQUE, so a
      // second execution can never duplicate a document.
      const takenOver = await takeOverStale(existing);
      if (!takenOver) {
        throw new IdempotencyError(
          'Request is already being processed',
          409,
          'IDEMPOTENCY_IN_PROGRESS'
        );
      }
      const recovered = await recoverCommitted(entityType, clientRequestId);
      if (recovered) {
        const statusCode = action === 'create' ? 201 : 200;
        await db.prisma.idempotencyRecord.update({
          where: { id: existing.id },
          data: { status: 'COMPLETED', statusCode, resourceId: recovered.id || null, responseBody: JSON.parse(JSON.stringify(recovered)), errorCode: null, errorMessage: null }
        });
        return { replayed: true, recovered: true, statusCode, body: recovered };
      }
    } else {
      await db.prisma.idempotencyRecord.update({
        where: { id: existing.id },
        data: { status: 'IN_PROGRESS', errorCode: null, errorMessage: null }
      });
    }
  }

  try {
    const body = await handler({ clientRequestId });
    const statusCode = action === 'create' ? 201 : 200;
    await db.prisma.idempotencyRecord.update({
      where: {
        clientRequestId_userId: {
          clientRequestId,
          userId
        }
      },
      data: {
        status: 'COMPLETED',
        statusCode,
        resourceId: body?.id || null,
        responseBody: body
      }
    });

    return { replayed: false, statusCode, body };
  } catch (error) {
    await db.prisma.idempotencyRecord.update({
      where: {
        clientRequestId_userId: {
          clientRequestId,
          userId
        }
      },
      data: {
        status: 'FAILED',
        errorCode: error.code || null,
        errorMessage: error.message || 'Request failed'
      }
    });
    throw error;
  }
}

module.exports = {
  IdempotencyError,
  leaseMs,
  executeIdempotent,
  getClientRequestId,
  hashRequest,
  stableStringify
};
