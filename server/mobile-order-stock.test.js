'use strict';
/* Phone: order entry sells only what is on the van, the sold-out lines stay available for the stock count, and the cached stock is taken down after each order. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

const SRC = path.join(__dirname, '..', 'mobile-app', 'src');
const load = (file, mocks) => {
  const js = ts.transpileModule(fs.readFileSync(path.join(SRC, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019, esModuleInterop: true } }).outputText;
  const m = { exports: {} };
  vm.runInNewContext(js, { exports: m.exports, module: m, require: (id) => mocks[id] || {}, console, JSON, Number, Math, Map, Set, Array, Object, String, Promise });
  return m.exports;
};
const plain = (v) => JSON.parse(JSON.stringify(v));

function world(rows) {
  const mem = new Map(); const net = { rows, offline: false, calls: 0 };
  const stockOps = load('services/stockOps.ts', {
    '@react-native-async-storage/async-storage': { __esModule: true, default: { getItem: async (k) => mem.get(k) ?? null, setItem: async (k, v) => { mem.set(k, v); } } },
    './api': { apiClient: { request: async () => { net.calls += 1; if (net.offline) throw new Error('Network'); return { data: net.rows }; } } },
  });
  let state = null;
  const react = { useState: (init) => { if (state === null) state = { v: init }; return [state.v, (n) => { state.v = typeof n === 'function' ? n(state.v) : n; }]; } };
  const orderStock = load('services/orderStock.ts', { react, './stockOps': stockOps });
  return { mem, net, stockOps, orderStock, hook: (role) => orderStock.useOrderStock(role) };
}
const row = (productId, quantity, batchKey) => ({ productId, quantity, batchKey, product: { name: `Item ${productId}` } });
const P = (id, extra = {}) => ({ id: `local-${id}`, serverId: id, name: `Item ${id}`, stockQuantity: 500, ...extra });

test('a salesman is limited by the van stock over all batches; other roles by the product stock', async () => {
  const w = world([row('A', 3, 'B1'), row('A', 4, 'B2'), row('Z', 0)]);
  await w.hook('SALESMAN').refresh();
  assert.equal(w.hook('SALESMAN').available(P('A')), 7);
  assert.equal(w.hook('SALESMAN').available(P('Z')), 0);
  assert.equal(w.hook('SALESMAN').available(P('NOT_ON_VAN')), 0, 'depot stock is never offered to a salesman');
  assert.equal(w.hook('SUPERVISOR').available(P('A')), 500);
});

test('paid units and free goods of one product are counted together; the van is read once more before refusing', async () => {
  const w = world([row('A', 10)]); await w.hook('SALESMAN').refresh();
  const cart = [{ productId: 'local-A', productServerId: 'A', quantity: 9 }]; const free = [{ productId: 'A', quantity: 2 }];
  assert.equal(await w.hook('SALESMAN').check(cart, [P('A')]), null);
  assert.equal(w.net.calls, 1, 'no extra request when the stock is enough');
  assert.equal(await w.hook('SALESMAN').check([...cart, ...free], [P('A')]), 'Item A: requested 11, but only 10 unit(s) available in van stock.');
  w.net.rows = [row('A', 20)]; // the office loads the van
  assert.equal(await w.hook('SALESMAN').check([...cart, ...free], [P('A')]), null);
  w.net.offline = true;
  assert.match(await w.hook('SALESMAN').check([{ productId: 'local-A', productServerId: 'A', quantity: 21 }], [P('A')]), /only 20 unit/);
});

test('offline: after an order the next one cannot sell the same goods, and a sold-out product still appears in the stock count', async () => {
  const w = world([row('A', 5), row('B', 2, 'X'), row('C', 0)]); await w.hook('SALESMAN').refresh();
  w.net.offline = true;
  await w.hook('SALESMAN').reserve([{ productId: 'local-A', productServerId: 'A', quantity: 5 }, { productId: 'B', quantity: 1 }]);
  assert.equal(w.hook('SALESMAN').available(P('A')), 0);
  assert.equal(w.hook('SALESMAN').available(P('B')), 1);
  assert.deepEqual(plain((await w.stockOps.loadVanLines()).lines.map((l) => [l.productId, l.quantity])), [['B', 1]]);
  const count = await w.stockOps.loadVanLinesWithZero();
  assert.equal(count.fromCache, true);
  assert.deepEqual(plain(count.lines.map((l) => [l.productId, l.quantity])).sort(), [['A', 0], ['B', 1], ['C', 0]]);
});

test('a product that is loaded again leaves the sold-out list, no line appears twice', async () => {
  const w = world([row('A', 0)]); await w.stockOps.loadVanLinesWithZero();
  w.net.rows = [row('A', 6)];
  assert.deepEqual(plain((await w.stockOps.loadVanLinesWithZero()).lines.map((l) => [l.productId, l.quantity])), [['A', 6]]);
});
