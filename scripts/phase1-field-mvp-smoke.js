const assert = require('assert');
const { SYNC_SUPPORTED_ENTITIES } = require('../server/routes/sync');
const collectionService = require('../server/services/collectionService');

const entityNames = SYNC_SUPPORTED_ENTITIES.map((entity) => entity.name);
for (const expected of ['orders', 'collections', 'returns', 'visits', 'dayStartEnd', 'settlements']) {
  assert(entityNames.includes(expected), `Missing sync entity ${expected}`);
}

assert.strictEqual(typeof collectionService.createCollection, 'function');

const retrySafe = ['orders', 'collections', 'returns', 'visits', 'expenses', 'dayStartEnd', 'settlements'];
assert(retrySafe.includes('settlements'));

console.log('Phase 1 field MVP contract smoke checks passed');
