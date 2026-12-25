#!/usr/bin/env node
/**
 * Lists the texts of the office app that have no Arabic yet (2026-12-25).
 *   node scripts/i18n/extract.js            texts without Arabic, one per line, most used first
 *   node scripts/i18n/extract.js --count    only the numbers
 * Reads the source with the TypeScript parser: texts between tags, texts chosen inside {…}, placeholder/title/label values, messages
 * given to toast and ask(), and name/label/title/description values in lists. {0} stands for a changing part.
 */
const ts = require('typescript'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const ATTR = /^(placeholder|title|label|aria-label|alt|description|noun|empty|subtitle|confirmLabel|cancelLabel|message|heading|text|emptyText|unit|helper|hint|caption)$/;
const PROP = /^(name|label|title|description|category|text|message|subtitle|confirmLabel|cancelLabel|heading|hint|help|header|empty|noun|sub|desc)$/;
const files = []; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.tsx?$/.test(e.name)) files.push(p); } })(path.join(ROOT, 'app')); 
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.tsx$/.test(e.name)) files.push(p); } })(path.join(ROOT, 'components'));
const found = new Map();
const add = (s, f) => { s = s.replace(/\s+/g, ' ').trim(); if (!/[A-Za-z]{2}/.test(s) || /^https?:|^\/|^[a-z0-9_.-]+$/.test(s) && !/^[a-z]+$/.test(s) || /[{}<>]|var\(|rgba?\(|=>|\b(flex|grid|px-|py-|text-|bg-|border-|rounded|hover:|w-|h-)\S*/.test(s.replace(/\{\d\}/g, '')) || s.length > 400) return; const r = found.get(s) || { n: 0, f: new Set() }; r.n++; r.f.add(path.relative(ROOT, f)); found.set(s, r); };
const tpl = (n) => n.head.text + n.templateSpans.map((x, i) => `{${i}}` + x.literal.text).join('');
function values(n, f) { // texts an expression can produce
  if (!n) return;
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return add(n.text, f);
  if (ts.isTemplateExpression(n)) { n.templateSpans.forEach((s) => values(s.expression, f)); return add(tpl(n), f); }
  if (ts.isConditionalExpression(n)) { values(n.whenTrue, f); values(n.whenFalse, f); return; }
  if (ts.isBinaryExpression(n) && /\|\||\?\?|&&|\+/.test(n.operatorToken.getText())) { if (n.operatorToken.getText() !== '&&') values(n.left, f); values(n.right, f); return; }
  if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n)) return values(n.expression, f);
  if (ts.isArrayLiteralExpression(n)) n.elements.forEach((e) => values(e, f));
  if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) values(n.expression.expression, f);
  if (ts.isElementAccessExpression(n)) values(n.expression, f);
  if (ts.isObjectLiteralExpression(n)) n.properties.forEach((p) => p.initializer && values(p.initializer, f));
}
for (const f of files) {
  if (/\/app\/(portal|api)\//.test(f)) continue; // the customer portal has its own Arabic
  const src = ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  (function visit(n) {
    if (ts.isJsxElement(n) && /^(style|script)$/.test(n.openingElement.tagName.getText())) return;
    if (ts.isJsxText(n)) { const t = n.text.split('\n').map((l) => l.trim()).filter(Boolean).join(' '); add(t.replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' '), f); }
    else if (ts.isJsxExpression(n) && n.expression && n.parent && !ts.isJsxAttribute(n.parent)) values(n.expression, f);
    else if (ts.isJsxAttribute(n) && ATTR.test(n.name.getText()) && n.initializer) values(ts.isJsxExpression(n.initializer) ? n.initializer.expression : n.initializer, f);
    else if (ts.isJsxAttribute(n) && /^(head|rows|options|items)$/.test(n.name.getText()) && n.initializer?.expression) values(n.initializer.expression, f);
    else if (ts.isPropertyAssignment(n) && PROP.test(n.name.getText().replace(/['"]/g, ''))) values(n.initializer, f);
    else if (ts.isCallExpression(n) && /^(toast(\.\w+)?|label|set(Error|Message|State|LoadError|Notice)|describeApiError|confirm|alert)$/.test(n.expression.getText())) n.arguments.forEach((a) => values(a, f));
    else if (ts.isVariableDeclaration(n) && n.initializer && ts.isObjectLiteralExpression(n.initializer) && /label|name|text|status/i.test(n.name.getText())) values(n.initializer, f);
    ts.forEachChild(n, visit);
  })(src);
}
// the app's own lookup decides what counts as translated
const load = () => { const m = { exports: {} }; new Function('exports', 'module', 'window', ts.transpileModule(fs.readFileSync(path.join(ROOT, 'lib/i18n/translate.ts'), 'utf8'), { compilerOptions: { module: 1, target: 7 } }).outputText)(m.exports, m, undefined); m.exports.setDictionary(JSON.parse(fs.readFileSync(path.join(ROOT, 'lib/i18n/ar.json'), 'utf8'))); return m.exports.translate; };
// names, addresses and codes that are the same in both languages
const SAME = new Set(['VanSales', 'john@example.com', 'supplier@example.com', 'name@company.com', 'UUID', 'AE', 'VSL1.', 'Anthropic Claude API', 'UPI', 'ANARCO TRADING LLC', 'Admirals Trading LLC UAE', 'Al Khaleej Sugar LLC', 'Emirates Sugar LLC', 'Gulf Foods Industries LLC']);
function missing() { const translate = load(); const bare = (s) => s.replace(/^[\s·•,:(|–—-]+|[\s·•,:.…)*|–—-]+$/g, ''); return [...found].filter(([s]) => translate(s) === s && !SAME.has(s) && !SAME.has(bare(s) + (s.includes('VSL1') ? '.' : '')) && !/^#[0-9A-F]+$/i.test(s)).sort((a, b) => b[1].n - a[1].n); }

if (require.main === module) {
  const list = missing();
  if (process.argv.includes('--count')) console.log(`${found.size} texts, ${list.length} without Arabic, ${list.reduce((a, [s]) => a + s.split(' ').length, 0)} words`);
  else for (const [s, r] of list) console.log(process.argv.includes('--files') ? `${s}\t${[...r.f][0]}` : s);
}
module.exports = { found, missing, load };
