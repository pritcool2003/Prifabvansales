// Phone theme (2026-12-25): one set of colours, readable in light and dark.
const test = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path'); const ts = require('typescript');
const SRC = path.join(__dirname, '..', 'mobile-app', 'src');
const load = (system = 'light', saved = null) => {
  const store = { v: saved }; const sent = []; const m = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(path.join(SRC, 'theme', 'index.ts'), 'utf8'), { compilerOptions: { module: 'commonjs', target: 'es2021', esModuleInterop: true } }).outputText;
  new Function('exports', 'require', code)(m.exports, (id) => ({
    react: { useSyncExternalStore: (_s, get) => get() },
    'react-native': { Appearance: { setColorScheme: (s) => sent.push(s), getColorScheme: () => system, addChangeListener: () => undefined } },
    '@react-native-async-storage/async-storage': { __esModule: true, default: { getItem: async () => store.v, setItem: async (_k, v) => { store.v = v; } } },
  })[id]);
  return { ...m.exports, tone: m.exports.tone, store, sent };
};
const lum = (hex) => { const f = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('every text colour is readable on what it stands on, in both themes (4.5 to 1)', () => {
  for (const [name, p] of Object.entries(load().palettes)) {
    const pairs = [];
    for (const on of ['bg', 'surface', 'raised']) for (const text of ['text', 'textSoft', 'textMuted']) pairs.push([text, on]);
    for (const on of ['bg', 'surface']) for (const text of ['textFaint', 'accent', 'success', 'warning', 'danger', 'special', 'rose', 'orange']) pairs.push([text, on]);
    for (const k of ['accent', 'success', 'warning', 'danger', 'special']) pairs.push([k, `${k}Soft`]);
    for (const k of ['accent', 'success', 'warning', 'danger', 'special', 'neutral', 'rose', 'orange']) pairs.push(['onAccent', k]);
    pairs.push(['onPanel', 'panel'], ['onPanel', 'panelEnd'], ['onHeader', 'header'], ['headerMuted', 'header'], ['ink', 'paper']);
    for (const [a, b] of pairs) assert.ok(contrast(p[a], p[b]) >= 4.5, `${name}: ${a} on ${b} is ${contrast(p[a], p[b]).toFixed(2)}`);
  }
});

test('light is the default; the choice is kept, changes colours and styles at once, and Auto follows the phone', async () => {
  const t = load('dark'); const { light, dark } = t.palettes; let built = 0;
  const styles = t.themed(() => { built++; return { box: { color: t.tone.text } }; });
  assert.equal(t.useThemeMode(), 'light'); assert.equal(styles.box.color, light.text);
  t.setThemeChoice('dark'); assert.equal(t.tone.bg, dark.bg); assert.equal(styles.box.color, dark.text); assert.equal(t.store.v, 'dark');
  t.setThemeChoice('light'); assert.equal(styles.box.color, light.text); assert.equal(built, 2);
  t.setThemeChoice('system'); assert.equal(t.useThemeMode(), 'dark'); assert.equal(t.sent.at(-1), null);
  const again = load('light', 'dark'); await new Promise((r) => setImmediate(r)); assert.equal(again.useThemeMode(), 'dark');
});

test('screens take colours from the theme, and never while a file is loading', () => {
  const problems = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!/^(_archived|dev)$/.test(e.name)) walk(p); continue; }
      if (!e.name.endsWith('.tsx')) continue;
      const src = fs.readFileSync(p, 'utf8'); const sf = ts.createSourceFile(p, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      (function visit(n, inFn) {
        const at = () => `${path.relative(SRC, p)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
        if (ts.isStringLiteralLike(n) && /^(#[0-9a-f]{3,8}|rgba?\(.*\)|white|black|gray|red|green)$/i.test(n.text) && !(ts.isPropertyAssignment(n.parent) && (n.parent.name === n || n.parent.name.getText() === 'shadowColor')) && !/percentFull/.test(n.parent.getText())) problems.push(`${at()} ${n.text}`);
        if (ts.isPropertyAccessExpression(n) && n.expression.getText() === 'tone' && !inFn) problems.push(`${at()} read while loading`);
        ts.forEachChild(n, (c) => visit(c, inFn || ts.isFunctionLike(n)));
      })(sf, false);
    }
  })(SRC);
  assert.deepEqual(problems, []);
});

test('load planning shows what pending orders need, not made-up quantities', () => {
  const api = fs.readFileSync(path.join(SRC, 'services', 'api.ts'), 'utf8');
  assert.match(api, /getOptimalLoad\(\) \{\s+const response = await this\.request\('\/load-planning\/calculate'\)/);
  assert.doesNotMatch(api, /request\('\/load-balancing/);
  assert.match(fs.readFileSync(path.join(SRC, 'screens', 'load-planning', 'LoadPlanningScreen.tsx'), 'utf8'), /\(item\.unitWeight \* item\.quantity\)\.toFixed\(1\)/);
});
