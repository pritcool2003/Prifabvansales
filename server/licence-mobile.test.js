/** Licensed modules (2026-12-24), phone and web wiring, checked statically. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { MODULE_KEYS } = require('./licensing/licenceFormat');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

test('phone and web know the same module keys as the server', () => {
  for (const f of [['mobile-app', 'src', 'services', 'licensedModules.ts'], ['lib', 'modules.ts']]) {
    const m = read(...f).match(/export type ModuleKey = ([^;]+);/);
    assert.ok(m, f.join('/'));
    assert.deepEqual([...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1]).sort(), [...MODULE_KEYS].sort(), f.join('/'));
  }
});

test('phone hides menus and Field Work tabs of modules that are off; web hides menus and guards pages', () => {
  const more = read('mobile-app', 'src', 'screens', 'more', 'MoreScreen.tsx');
  assert.match(more, /Deliveries: 'DELIVERY', Merchandising: 'MERCHANDISING'/); assert.match(more, /visibleModules\.map/);
  const fw = read('mobile-app', 'src', 'screens', 'field', 'FieldWorkScreen.tsx');
  assert.match(fw, /moduleOn\(licensed, 'MERCHANDISING'\)/); assert.match(fw, /moduleOn\(licensed, 'SURVEYS_ASSETS'\)/); assert.match(fw, /\{tabs\.map/);
  const layout = read('app', 'dashboard', 'layout.tsx');
  assert.equal((layout.match(/pageAllowed\(i\.href, moduleInfo\)/g) || []).length, 2, 'sidebar and search both filtered');
  assert.match(layout, /data-testid="module-not-licensed"/);
  assert.match(read('lib', 'modules.ts'), /'\/dashboard\/portal-accounts': \['B2B_PORTAL'\]/);
});

test('the repository holds no licence private key', () => {
  assert.match(read('.gitignore'), /\*licence-private\*/);
  const pub = require('./licensing/vendorPublicKey');
  assert.ok(pub === null || (/BEGIN PUBLIC KEY/.test(pub) && !/PRIVATE/.test(pub)));
});
