/**
 * Mobile Arabic UI (stakeholder spec gap #16): the English and Arabic dictionaries must stay in step,
 * every key the screens use must exist, and interpolation placeholders must match between languages.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const I18N = path.join(__dirname, '..', 'mobile-app', 'src', 'i18n');
const SRC = path.join(__dirname, '..', 'mobile-app', 'src');
const APP = path.join(__dirname, '..', 'mobile-app', 'App.tsx');

function readDict(file) {
  const text = fs.readFileSync(path.join(I18N, file), 'utf8');
  const dict = {};
  for (const m of text.matchAll(/^\s*"([^"]+)":\s*("(?:[^"\\]|\\.)*"),?\s*$/gm)) dict[m[1]] = JSON.parse(m[2]);
  return dict;
}
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

const en = readDict('en.ts');
const ar = readDict('ar.ts');

test('dictionaries are non-trivial and share exactly the same keys', () => {
  assert.ok(Object.keys(en).length >= 100, `expected a full dictionary, got ${Object.keys(en).length}`);
  assert.deepEqual(Object.keys(ar).sort(), Object.keys(en).sort());
});

test('Arabic entries are translated (Arabic script) except language names, and placeholders match', () => {
  for (const [key, value] of Object.entries(ar)) {
    assert.ok(value.trim(), `empty Arabic string for ${key}`);
    if (key !== 'lang.en') assert.match(value, /[\u0600-\u06FF]/, `Arabic string for ${key} is not in Arabic script`);
    assert.deepEqual(placeholders(value), placeholders(en[key]), `placeholder mismatch for ${key}`);
  }
});

test('every t() key used by the mobile screens exists in the dictionary', () => {
  const missing = [];
  for (const file of [...walk(SRC), APP]) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/\bt\('([^']+)'/g)) if (!(m[1] in en)) missing.push(`${path.relative(SRC, file)}: ${m[1]}`);
    for (const m of text.matchAll(/titleKey: '([^']+)'/g)) if (!(m[1] in en)) missing.push(`${path.relative(SRC, file)}: ${m[1]}`);
  }
  assert.deepEqual(missing, []);
});

test('the app is wrapped in the language provider and the More screen offers the switch', () => {
  assert.match(fs.readFileSync(APP, 'utf8'), /<LanguageProvider>/);
  const more = fs.readFileSync(path.join(SRC, 'screens', 'more', 'MoreScreen.tsx'), 'utf8');
  assert.match(more, /testID="language-switch"/);
  assert.match(more, /restartRequired/);
});

test('every other text of the phone app has Arabic (node scripts/i18n/extract.js --phone lists what is missing)', () => {
  const out = require('node:child_process').execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'i18n', 'extract.js'), '--phone', '--files'], { env: { ...process.env, NODE_OPTIONS: '' } }).toString().trim();
  assert.equal(out, '');
});

test('the phone carries the same texts and lookup as the office (node scripts/i18n/copy-to-phone.js)', () => {
  const root = path.join(__dirname, '..');
  for (const [a, b] of require('../scripts/i18n/copy-to-phone').PAIRS) assert.equal(fs.readFileSync(path.join(root, b), 'utf8'), fs.readFileSync(path.join(root, a), 'utf8'), b);
});

test('screens are drawn through the lookup, typed text is left alone and arrows turn round', () => {
  assert.match(fs.readFileSync(path.join(SRC, '..', 'babel.config.js'), 'utf8'), /jsxImportSource: 'vansales-i18n'/);
  assert.match(fs.readFileSync(path.join(SRC, '..', 'metro.config.js'), 'utf8'), /'vansales-i18n': path\.join/);
  const { load } = require('../scripts/i18n/extract');
  const run = (arabic, rtl) => {
    const m = { exports: {} };
    new Function('exports', 'require', fs.readFileSync(path.join(I18N, 'jsx', 'shared.js'), 'utf8'))(m.exports, (id) => (id === 'react-native' ? { I18nManager: { isRTL: rtl } } : { isArabic: () => arabic, translate: load() }));
    return m.exports.localize;
  };
  const ar = run(true, true);
  assert.equal(ar('Text', { children: 'Customers' }).children, 'العملاء');
  assert.deepEqual(ar('TextInput', { value: 'Customers', placeholder: 'Notes' }), { value: 'Customers', placeholder: load()('Notes') });
  assert.equal(ar('Text', { children: 'English' }).children, 'English');
  assert.equal(ar('Icon', { name: 'chevron-back' }).name, 'chevron-forward');
  assert.equal(ar('Icon', { name: 'arrow-forward-outline' }).name, 'arrow-back-outline');
  assert.equal(run(true, false)('Icon', { name: 'chevron-back' }).name, 'chevron-back');
  const props = { children: 'Customers' };
  assert.equal(run(false, false)('Text', props), props);
});

test('amounts sent as text do not stop the phone lists from opening', () => {
  for (const [file, field] of [['collections/CollectionsScreen', 'amount'], ['returns/ReturnsScreen', 'amount'], ['deliveries/DeliveriesScreen', 'totalAmount'], ['expenses/ExpensesScreen', 'amount']]) {
    assert.match(fs.readFileSync(path.join(SRC, 'screens', `${file}.tsx`), 'utf8'), new RegExp(`${field}: Number\\(item\\.`), file);
  }
});
