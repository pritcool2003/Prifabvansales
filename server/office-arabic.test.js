/** The office app in Arabic (2026-12-25): no text may be added without its Arabic, and the lookup must not touch data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { missing, load } = require('../scripts/i18n/extract');

test('every text on the office screens has Arabic (scripts/i18n/extract.js lists what is missing)', () => {
  assert.deepEqual(missing().map(([s, r]) => `${s}  [${[...r.f][0]}]`), []);
});

test('changing parts keep their place and every entry keeps its {n}', () => {
  const dict = require('../lib/i18n/ar.json');
  for (const [en, ar] of Object.entries(dict)) {
    if (typeof ar !== 'string') continue;
    for (const k of ar.match(/\{\d\}/g) || []) assert.ok(en.includes(k), `${en}: ${k} is only in the Arabic`);
  }
});

test('lookup: marks, case, status codes, changing parts; names and numbers are left alone', () => {
  const t = load();
  assert.equal(t('Reason *'), 'السبب *');
  assert.equal(t('IN_TRANSIT'), 'في الطريق');
  assert.equal(t('AED 1,250.00'), '1,250.00 درهم');
  assert.equal(t('Failed to approve transfer'), 'فشل اعتماد النقل');
  assert.equal(t(' customers'), ' عميل');
  assert.equal(t('Customers'), 'العملاء');
  assert.match(t('Order SO-25-00001 from Al Noor'), /SO-25-00001 من Al Noor/);
  for (const same of ['Demo Al Noor Grocery', 'SO-25-00001', 'Oasis Orange Juice 1L', '12.50', 'buyer@shop.ae', 'العملاء']) assert.equal(t(same), same);
});

test('a known beginning never leaves a sentence half in Arabic; long messages and names still work', () => {
  const t = load();
  assert.equal(t('Failed to frobnicate the thing'), 'Failed to frobnicate the thing');
  assert.equal(t('5% off 24+ packs of 500ml water'), '5% off 24+ packs of 500ml water');
  assert.match(t('Failed: Al Noor Grocery'), /Al Noor Grocery$/);
});

test('every built-in help article has Arabic', () => {
  const kb = require('./content/knowledgeBase');
  for (const a of kb.articles || kb) assert.ok(a.titleAr && a.bodyAr, a.slug);
});
