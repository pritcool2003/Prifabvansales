/**
 * Spec gap #11: biometric unlock and the 72-hour offline session. Executes the pure policy module (transpiled) and checks the wiring.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

const M = path.join(__dirname, '..', 'mobile-app');
const read = (...p) => fs.readFileSync(path.join(M, ...p), 'utf8');
const load = (...p) => { const ctx = { exports: {}, module: { exports: {} }, console }; vm.runInNewContext(ts.transpileModule(read(...p), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 } }).outputText, ctx); return ctx.exports; };
const P = load('src', 'services', 'appLockPolicy.ts');
const H = 3600 * 1000;
const T0 = Date.UTC(2026, 11, 18, 8, 0, 0);

test('offline session lasts exactly 72 hours after the last server confirmation', () => {
  const s = P.recordServerConfirmation(P.initialLockState(), T0);
  assert.equal(P.decide(s, T0 + 71 * H, false).kind, 'open');
  assert.equal(P.decide(s, T0 + 72 * H, false).kind, 'open');
  assert.equal(P.decide(s, T0 + 72 * H + 1, false).kind, 'session_expired');
  assert.equal(P.remainingOfflineMs(s, T0 + 70 * H), 2 * H);
});

test('never-confirmed, unreadable or future-dated (clock moved back) state is expired, never open', () => {
  assert.equal(P.decide(P.initialLockState(), T0, true).kind, 'session_expired');
  assert.equal(P.decide(P.parseLockState('{not json'), T0, true).kind, 'session_expired');
  const future = P.recordServerConfirmation(P.initialLockState(), T0 + 2 * H);
  assert.equal(P.decide(future, T0, true).kind, 'session_expired');
  const smallSkew = P.recordServerConfirmation(P.initialLockState(), T0 + 60 * 1000);
  assert.equal(P.decide(smallSkew, T0, true).kind, 'open');
});

test('a synchronisation confirmation moves the window forward', () => {
  let s = P.recordServerConfirmation(P.initialLockState(), T0);
  s = P.recordServerConfirmation(s, T0 + 60 * H);
  assert.equal(P.decide(s, T0 + 100 * H, false).kind, 'open');
});

test('biometric lock: cold start and >= 5 minutes in background lock; short switches do not', () => {
  let s = P.setBiometricEnabled(P.recordServerConfirmation(P.initialLockState(), T0), true);
  s = P.onColdStart(s);
  assert.deepEqual(JSON.parse(JSON.stringify(P.decide(s, T0 + 1000, true))), { kind: 'locked', unlockWith: 'biometric' });
  s = P.onUnlocked(s);
  s = P.onForeground(P.onBackground(s, T0 + 2000), T0 + 2000 + 60 * 1000);
  assert.equal(P.decide(s, T0 + 70 * 1000, true).kind, 'open');
  s = P.onForeground(P.onBackground(s, T0 + 100000), T0 + 100000 + P.LOCK_AFTER_BACKGROUND_MS);
  assert.equal(P.decide(s, T0 + 500000, true).kind, 'locked');
});

test('locked without enrolled biometrics falls back to password; disabling biometrics unlocks; disabled never locks', () => {
  let s = P.onColdStart(P.setBiometricEnabled(P.recordServerConfirmation(P.initialLockState(), T0), true));
  assert.equal(P.decide(s, T0, false).unlockWith, 'password');
  assert.equal(P.decide(P.setBiometricEnabled(s, false), T0, true).kind, 'open');
  let off = P.onColdStart(P.recordServerConfirmation(P.initialLockState(), T0));
  off = P.onForeground(P.onBackground(off, T0), T0 + 10 * H);
  assert.equal(P.decide(off, T0 + 10 * H, true).kind, 'open');
});

test('expiry takes precedence over the biometric lock (biometrics cannot extend an expired session)', () => {
  const s = P.onColdStart(P.setBiometricEnabled(P.recordServerConfirmation(P.initialLockState(), T0), true));
  assert.equal(P.decide(s, T0 + 73 * H, true).kind, 'session_expired');
  assert.equal(P.decide(P.onUnlocked(s), T0 + 73 * H, true).kind, 'session_expired');
});

test('wiring: gate wraps the navigator, sign-in confirms the session, enabling asks for a biometric check, dependency declared', () => {
  assert.match(read('App.tsx'), /<AppLockGate>\s*<AppNavigator \/>/);
  assert.match(read('src', 'contexts', 'AuthContext.tsx'), /appLock\.serverConfirmed\(\)/);
  const svc = read('src', 'services', 'appLock.ts');
  assert.match(svc, /if \(enabled\) \{[\s\S]*promptBiometric/);
  assert.match(svc, /phase === 'ok'/);
  assert.ok(JSON.parse(read('package.json')).dependencies['expo-local-authentication']);
  const gate = read('src', 'components', 'security', 'AppLockGate.tsx');
  assert.match(gate, /await logout\(\)/); // expiry signs out through the normal logout, which keeps queued work
  assert.doesNotMatch(gate, /AsyncStorage\.clear|removeItem|deleteAll|discard/i);
});
