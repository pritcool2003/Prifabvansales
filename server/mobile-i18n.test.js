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
