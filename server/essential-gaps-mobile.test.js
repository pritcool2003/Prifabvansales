/**
 * Essential gaps (2026-12-24), phone side, checked statically:
 *  - local schema v2 adds exactly one optional column (promotions.rule_config) with a matching migration step;
 *  - the phone's skip reasons are the server's; skips are queued offline as entity visitSkips; the route screen offers Skip.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { SKIP_REASONS } = require('./services/fieldWarningsService');

const SRC = path.join(__dirname, '..', 'mobile-app', 'src');
const read = (...p) => fs.readFileSync(path.join(SRC, ...p), 'utf8');

test('local schema v2: only promotions.rule_config added, optional, with a migration step to v2', () => {
  const schema = read('database', 'schema.ts');
  assert.match(schema, /version: 2,/);
  assert.match(schema, /\{ name: 'rule_config', type: 'string', isOptional: true \}/);
  assert.equal((schema.match(/rule_config/g) || []).length, 1);
  const mig = read('database', 'migrations.ts');
  assert.match(mig, /toVersion: 2,[\s\S]*addColumns\(\{\s*table: 'promotions',\s*columns: \[\{ name: 'rule_config', type: 'string', isOptional: true \}\]/);
  assert.match(read('database', 'models', 'Promotion.ts'), /@json\('rule_config'/);
  assert.match(read('repositories', 'PromotionRepository.ts'), /record\.ruleConfig = /);
});

test('skip reasons match the server; skips go through the offline queue; route screen has Skip', () => {
  const phone = [...read('services', 'visitSkips.ts').matchAll(/\{ code: '(\w+)', label: '([^']+)' \}/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(phone, Object.entries(SKIP_REASONS));
  assert.match(read('services', 'visitSkips.ts'), /syncEngine\.queueSync\('visit_skips'/);
  assert.match(read('services', 'syncEngine.ts'), /visit_skips: 'visitSkips'/);
  const route = read('screens', 'route', 'RouteScreen.tsx');
  assert.match(route, /<SkipVisitModal/); assert.match(route, /queueVisitSkip\(/); assert.match(route, /'SKIPPED'/);
});
