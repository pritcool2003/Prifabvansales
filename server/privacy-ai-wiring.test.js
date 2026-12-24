/** UAE data rules and AI (2026-12-24): phone and web wiring, checked statically. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const M = (...p) => read('mobile-app', 'src', ...p);

test('phone: GPS only between Day Start and Day End; tracking state shown', () => {
  const nav = M('navigation', 'AppNavigator.tsx');
  assert.doesNotMatch(nav, /deviceService\.startLocationTracking\(\)/, 'no tracking just because someone is signed in');
  assert.match(nav, /applyTrackingPolicy\(/);
  assert.match(M('screens', 'day', 'DayStartScreen.tsx'), /await setWorkingDay\(true\)/);
  assert.match(M('screens', 'day', 'DayEndScreen.tsx'), /await setWorkingDay\(false\)/);
  assert.match(M('screens', 'route', 'RouteScreen.tsx'), /testID="tracking-state"/);
});

test('privacy notice shown on phone, web dashboard and customer portal', () => {
  assert.match(M('navigation', 'AppNavigator.tsx'), /<PrivacyNoticeGate userId=/);
  assert.match(M('components', 'privacy', 'PrivacyNoticeGate.tsx'), /'\/privacy\/accept'/);
  assert.match(read('app', 'dashboard', 'layout.tsx'), /<PrivacyNoticeGate load=\{loadNotice\} accept=\{acceptNotice\} \/>/);
  assert.match(read('app', 'portal', 'page.tsx'), /\/api\/portal\/privacy\/accept/);
});

test('AI on the phone is a suggestion the user confirms; no mock left on the server', () => {
  assert.match(M('components', 'orders', 'AiOrderModal.tsx'), /Add to order/);
  assert.match(M('screens', 'collections', 'NewCollectionScreen.tsx'), /readCheque\(uri\)/);
  assert.match(M('screens', 'field', 'FieldWorkScreen.tsx'), /confirmShelf\(aiAnalysis\.id/);
  assert.match(M('services', 'fieldKit.ts'), /latitude, longitude, device, capturedAt/);
  const idx = read('server', 'index.js');
  assert.doesNotMatch(idx, /Math\.random\(\) \* 20/, 'random shelf counts removed');
  assert.doesNotMatch(idx, /Simulated for now/);
  const lines = M('screens', 'orders', 'CreateOrderScreen.tsx').split('\n');
  assert.equal(lines[296].trim(), 'list_price: i.listPrice,');
});
