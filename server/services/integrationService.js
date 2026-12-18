const db = require('../database');

const OUTBOX_EVENT_TYPES = Object.freeze({
  INVOICE_CREATED: 'INVOICE_CREATED',
  COLLECTION_POSTED: 'COLLECTION_POSTED',
  COLLECTION_REVERSED: 'COLLECTION_REVERSED',
  PDC_STATUS_CHANGED: 'PDC_STATUS_CHANGED',
  CREDIT_NOTE_CREATED: 'CREDIT_NOTE_CREATED',
  STOCK_MOVEMENT_POSTED: 'STOCK_MOVEMENT_POSTED',
  CUSTOMER_CREATED: 'CUSTOMER_CREATED',
  CUSTOMER_UPDATED: 'CUSTOMER_UPDATED'
});

const OUTBOX_STATUSES = Object.freeze({
  PENDING: 'PENDING',
  EXPORTED: 'EXPORTED',
  DEAD_LETTER: 'DEAD_LETTER'
});

const ERP_MAPPING_TYPES = Object.freeze({
  CUSTOMER_CODE: 'CUSTOMER_CODE',
  ITEM_CODE: 'ITEM_CODE',
  TAX_CODE: 'TAX_CODE',
  WAREHOUSE: 'WAREHOUSE',
  ROUTE: 'ROUTE',
  SALESMAN: 'SALESMAN',
  GL_PAYMENT_METHOD: 'GL_PAYMENT_METHOD'
});

class IntegrationServiceError extends Error {
  constructor(message, statusCode = 400, code = 'INTEGRATION_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const eventTypes = new Set(Object.values(OUTBOX_EVENT_TYPES));
const mappingTypes = new Set(Object.values(ERP_MAPPING_TYPES));

const normalizeJson = (value) => {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(normalizeJson);
  if (typeof value === 'object') {
    if (typeof value.toNumber === 'function' && typeof value.toFixed === 'function') {
      return Number(value.toString());
    }
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, normalizeJson(child)]));
  }
  return value;
};

const assertEventType = (eventType) => {
  if (!eventTypes.has(eventType)) {
    throw new IntegrationServiceError(`Unsupported integration event type: ${eventType}`, 400, 'INVALID_EVENT_TYPE');
  }
};

const assertMappingType = (mappingType) => {
  if (!mappingTypes.has(mappingType)) {
    throw new IntegrationServiceError(`Unsupported ERP mapping type: ${mappingType}`, 400, 'INVALID_MAPPING_TYPE');
  }
};

const createOutboxEvent = async ({
  eventType,
  aggregateType,
  aggregateId,
  payload,
  destinationSystem = 'ERP_EXPORT',
  idempotencyKey,
  prisma = db.prisma
}) => {
  assertEventType(eventType);
  if (!aggregateType || !aggregateId) {
    throw new IntegrationServiceError('aggregateType and aggregateId are required', 400, 'INVALID_OUTBOX_EVENT');
  }

  const data = {
    eventType,
    aggregateType,
    aggregateId,
    destinationSystem,
    payload: normalizeJson(payload || {}),
    idempotencyKey: idempotencyKey || `${eventType}:${aggregateId}`
  };

  return prisma.integrationOutboxEvent.upsert({
    where: { idempotencyKey: data.idempotencyKey },
    update: {},
    create: data
  });
};

const listOutboxEvents = async (query = {}) => {
  const where = {};
  if (query.status) where.status = String(query.status).toUpperCase();
  if (query.event_type || query.eventType) where.eventType = query.event_type || query.eventType;
  if (query.destination_system || query.destinationSystem) {
    where.destinationSystem = query.destination_system || query.destinationSystem;
  }

  return db.prisma.integrationOutboxEvent.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: Math.min(Number(query.limit) || 100, 500)
  });
};

const getPendingExportEvents = async (query = {}) => db.prisma.integrationOutboxEvent.findMany({
  where: {
    status: OUTBOX_STATUSES.PENDING,
    nextAttemptAt: { lte: new Date() },
    ...(query.destination_system ? { destinationSystem: query.destination_system } : {})
  },
  orderBy: { createdAt: 'asc' },
  take: Math.min(Number(query.limit) || 100, 500)
});

const markExported = async (ids = []) => {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new IntegrationServiceError('ids must contain at least one outbox event id', 400, 'INVALID_EXPORT_ACK');
  }

  return db.prisma.integrationOutboxEvent.updateMany({
    where: { id: { in: ids }, status: { not: OUTBOX_STATUSES.DEAD_LETTER } },
    data: {
      status: OUTBOX_STATUSES.EXPORTED,
      processedAt: new Date(),
      errorCode: null,
      errorMessage: null
    }
  });
};

const recordExportFailure = async (id, error = {}) => db.prisma.$transaction(async (prisma) => {
  const event = await prisma.integrationOutboxEvent.findUnique({ where: { id } });
  if (!event) throw new IntegrationServiceError('Outbox event not found', 404, 'OUTBOX_EVENT_NOT_FOUND');
  if (event.status === OUTBOX_STATUSES.EXPORTED) return event;

  const nextAttemptCount = event.attemptCount + 1;
  const shouldDeadLetter = nextAttemptCount >= event.maxAttempts;
  const delayMinutes = Math.min(60, 2 ** nextAttemptCount);

  return prisma.integrationOutboxEvent.update({
    where: { id },
    data: {
      status: shouldDeadLetter ? OUTBOX_STATUSES.DEAD_LETTER : OUTBOX_STATUSES.PENDING,
      attemptCount: nextAttemptCount,
      lastAttemptAt: new Date(),
      nextAttemptAt: shouldDeadLetter ? new Date() : new Date(Date.now() + delayMinutes * 60 * 1000),
      deadLetteredAt: shouldDeadLetter ? new Date() : null,
      errorCode: error.code || 'EXPORT_FAILED',
      errorMessage: error.message || 'Export failed'
    }
  });
});

const retryDeadLetter = async (id) => db.prisma.integrationOutboxEvent.update({
  where: { id },
  data: {
    status: OUTBOX_STATUSES.PENDING,
    nextAttemptAt: new Date(),
    deadLetteredAt: null,
    errorCode: null,
    errorMessage: null
  }
});

const upsertErpMapping = async (input = {}) => {
  const mappingType = input.mappingType || input.mapping_type;
  assertMappingType(mappingType);

  const internalId = input.internalId || input.internal_id || null;
  const internalCode = input.internalCode || input.internal_code || null;
  if (!internalId && !internalCode) {
    throw new IntegrationServiceError('internalId or internalCode is required', 400, 'INVALID_MAPPING');
  }
  if (!input.externalCode && !input.external_code) {
    throw new IntegrationServiceError('externalCode is required', 400, 'INVALID_MAPPING');
  }

  const data = {
    mappingType,
    internalId,
    internalCode,
    externalCode: input.externalCode || input.external_code,
    externalName: input.externalName || input.external_name || null,
    destinationSystem: input.destinationSystem || input.destination_system || 'ERP_EXPORT',
    metadata: input.metadata || undefined,
    active: input.active !== undefined ? Boolean(input.active) : true
  };

  const where = internalId
    ? { mappingType_destinationSystem_internalId: { mappingType, destinationSystem: data.destinationSystem, internalId } }
    : { mappingType_destinationSystem_internalCode: { mappingType, destinationSystem: data.destinationSystem, internalCode } };

  return db.prisma.erpMapping.upsert({
    where,
    update: data,
    create: data
  });
};

const listErpMappings = async (query = {}) => {
  const where = {};
  if (query.mapping_type || query.mappingType) where.mappingType = query.mapping_type || query.mappingType;
  if (query.destination_system || query.destinationSystem) {
    where.destinationSystem = query.destination_system || query.destinationSystem;
  }
  if (query.active !== undefined) where.active = String(query.active) !== 'false';

  return db.prisma.erpMapping.findMany({
    where,
    orderBy: [{ mappingType: 'asc' }, { externalCode: 'asc' }],
    take: Math.min(Number(query.limit) || 250, 1000)
  });
};

const escapeCsvCell = (value) => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const toOutboxCsv = (events = []) => {
  const headers = ['id', 'event_type', 'aggregate_type', 'aggregate_id', 'status', 'attempt_count', 'created_at', 'payload'];
  const rows = events.map((event) => [
    event.id,
    event.eventType,
    event.aggregateType,
    event.aggregateId,
    event.status,
    event.attemptCount,
    event.createdAt?.toISOString?.() || event.createdAt,
    JSON.stringify(event.payload)
  ]);

  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');
};

module.exports = {
  ERP_MAPPING_TYPES,
  OUTBOX_EVENT_TYPES,
  OUTBOX_STATUSES,
  IntegrationServiceError,
  createOutboxEvent,
  getPendingExportEvents,
  listErpMappings,
  listOutboxEvents,
  markExported,
  recordExportFailure,
  retryDeadLetter,
  toOutboxCsv,
  upsertErpMapping
};
