/**
 * Spec gaps #12 (30-second foreground sync), #13 (Bluetooth thermal printer transport) and #14 (card terminal boundary).
 * Executes the pure mobile modules (transpiled) with fakes and checks the native wiring statically.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

const M = path.join(__dirname, '..', 'mobile-app');
const read = (...p) => fs.readFileSync(path.join(M, ...p), 'utf8');
const load = (...p) => { const ctx = { exports: {}, module: { exports: {} }, console, Promise }; vm.runInNewContext(ts.transpileModule(read(...p), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText, ctx); return ctx.exports; };

function fakeClock() {
  let now = 0; let seq = 0; const timers = new Map();
  return {
    now: () => now,
    setTimer: (fn, ms) => { const id = ++seq; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimer: (id) => timers.delete(id),
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]); now = due[1].at; due[1].fn();
        for (let i = 0; i < 20; i++) await Promise.resolve();
      }
      now = end;
    },
  };
}

const L = load('src', 'services', 'foregroundSyncLoop.ts');
function makeLoop(over = {}) {
  const clock = fakeClock();
  const calls = [];
  const st = { pending: 0, last: null, ok: true, canRun: true, ...over };
  const loop = L.createForegroundSyncLoop({
    now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    canRun: () => st.canRun, pendingCount: async () => st.pending, lastSuccessAt: () => st.last,
    runSync: async () => { calls.push(clock.now()); if (st.ok) { st.last = clock.now(); st.pending = 0; } return st.ok; },
  });
  return { clock, calls, st, loop };
}

test('#12 queued work is pushed within 30 seconds while foreground and online', async () => {
  const { clock, calls, st, loop } = makeLoop({ last: 0 });
  loop.start();
  await clock.advance(1); // first tick: nothing queued, last sync fresh -> no run
  assert.equal(calls.length, 0);
  await clock.advance(10_000);
  st.pending = 2; // salesman saves an order offline-first
  await clock.advance(L.INTERVAL_MS);
  assert.equal(calls.length, 1);
  assert.ok(calls[0] - 10_001 <= L.INTERVAL_MS, `pushed after ${calls[0] - 10_001} ms`);
});

test('#12 poke after queueing pushes within the short delay; idle loop pulls only every 5 minutes', async () => {
  const { clock, calls, st, loop } = makeLoop({ last: 0 });
  loop.start(); await clock.advance(1);
  st.pending = 1; loop.poke();
  await clock.advance(L.POKE_DELAY_MS);
  assert.equal(calls.length, 1);
  await clock.advance(L.IDLE_PULL_MS - 1000);
  assert.equal(calls.length, 1, 'no polling while idle and fresh');
  await clock.advance(L.INTERVAL_MS + 1000);
  assert.equal(calls.length, 2, 'idle refresh pull after 5 minutes');
});

test('#12 no runs while backgrounded/offline/locked; failures back off and never overlap', async () => {
  const { clock, calls, st, loop } = makeLoop({ pending: 3, canRun: false });
  loop.start(); await clock.advance(5 * 60_000);
  assert.equal(calls.length, 0);
  st.canRun = true; st.ok = false;
  loop.poke(0); await clock.advance(1);
  assert.equal(calls.length, 1);
  await clock.advance(L.INTERVAL_MS);
  assert.equal(calls.length, 1, 'second attempt waits for the backoff (60 s)');
  await clock.advance(L.INTERVAL_MS);
  assert.equal(calls.length, 2);
  assert.equal(loop.failures, 2);
  loop.stop(); await clock.advance(10 * 60_000);
  assert.equal(calls.length, 2, 'stopped loop never runs');
});

test('#12 wiring: navigator starts the loop on sign-in; queue writes poke it', () => {
  assert.match(read('src', 'navigation', 'AppNavigator.tsx'), /foregroundSync\.setSignedIn\(Boolean\(user\)\)/);
  const engine = read('src', 'services', 'syncEngine.ts');
  assert.equal((engine.match(/foregroundSync\.poke\(\)/g) || []).length, 2);
});

const P = load('src', 'services', 'payments', 'paymentTerminal.ts');
test('#14 external terminal validates the slip and encodes the reference the server already stores', async () => {
  const term = P.paymentTerminals.get();
  const r = await term.charge({ amount: 125.5, currency: 'AED', reference: 'inv1' }, { provider: 'Magnati', authCode: 'a1b2c3', cardLast4: '4242', slipReference: 'RRN 001' });
  assert.equal(r.approved, true);
  assert.equal(r.referenceNumber, 'provider:Magnati|auth:A1B2C3|last4:4242|ref:RRN 001');
  await assert.rejects(term.charge({ amount: 10, currency: 'AED', reference: 'x' }, { provider: '', authCode: '12345', cardLast4: '4242' }), /approval/);
  await assert.rejects(term.charge({ amount: 10, currency: 'AED', reference: 'x' }, { provider: '', authCode: '123456', cardLast4: '4111111111111111' }), /exactly 4 digits/);
  await assert.rejects(term.charge({ amount: 0, currency: 'AED', reference: 'x' }, { provider: '', authCode: '123456', cardLast4: '1234' }), /greater than zero/);
  const pipes = await term.charge({ amount: 1, currency: 'AED', reference: 'x' }, { provider: 'a|b', authCode: '123456', cardLast4: '1234' });
  assert.equal(pipes.referenceNumber.split('|').length, 3, 'a pipe in user input cannot inject fields');
  assert.equal(term.integrated, false, 'the shipped provider never claims to charge a card');
});

test('#14 collection screen records card collections only through the terminal boundary', () => {
  const screen = read('src', 'screens', 'collections', 'NewCollectionScreen.tsx');
  assert.match(screen, /paymentTerminals\.get\(\)\.charge\(/);
  assert.doesNotMatch(screen, /`auth:\$\{/);
});

test('#13 Bluetooth printer: native module declared, Android 12 permissions, default export, real pairing state', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.dependencies['react-native-bluetooth-classic']);
  const perms = JSON.parse(read('app.json')).expo.android.permissions;
  for (const p of ['android.permission.BLUETOOTH_CONNECT', 'android.permission.BLUETOOTH_SCAN']) assert.ok(perms.includes(p), p);
  const tr = read('src', 'services', 'printing', 'transport', 'BluetoothTransport.ts');
  assert.match(tr, /loaded\?\.default \?\? loaded/);
  assert.match(tr, /PermissionsAndroid\.requestMultiple/);
  assert.doesNotMatch(tr, /device\.paired \|\| true/);
});
