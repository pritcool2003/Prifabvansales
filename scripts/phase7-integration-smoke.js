const assert = require('assert');
const integrationService = require('../server/services/integrationService');

assert.ok(integrationService.OUTBOX_EVENT_TYPES.INVOICE_CREATED);
assert.ok(integrationService.OUTBOX_EVENT_TYPES.COLLECTION_POSTED);
assert.ok(integrationService.OUTBOX_EVENT_TYPES.CREDIT_NOTE_CREATED);
assert.ok(integrationService.OUTBOX_EVENT_TYPES.STOCK_MOVEMENT_POSTED);
assert.ok(integrationService.OUTBOX_EVENT_TYPES.CUSTOMER_CREATED);
assert.ok(integrationService.OUTBOX_EVENT_TYPES.CUSTOMER_UPDATED);

assert.deepStrictEqual(Object.keys(integrationService.ERP_MAPPING_TYPES).sort(), [
  'CUSTOMER_CODE',
  'GL_PAYMENT_METHOD',
  'ITEM_CODE',
  'ROUTE',
  'SALESMAN',
  'TAX_CODE',
  'WAREHOUSE'
].sort());

const csv = integrationService.toOutboxCsv([{
  id: 'evt_1',
  eventType: 'INVOICE_CREATED',
  aggregateType: 'Invoice',
  aggregateId: 'inv_1',
  status: 'PENDING',
  attemptCount: 0,
  createdAt: new Date('2026-04-26T00:00:00.000Z'),
  payload: { invoiceNo: 'SI-25-00001', grandTotal: 105 }
}]);

assert.ok(csv.includes('event_type'));
assert.ok(csv.includes('INVOICE_CREATED'));
assert.ok(csv.includes('SI-25-00001'));

console.log('Phase 7 integration readiness smoke checks passed');
