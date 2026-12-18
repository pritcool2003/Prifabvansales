/**
 * Phase 5 — Operations Framework smoke checks.
 * Run: node scripts/ops-framework-smoke.js
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const opsDir = path.join(root, 'src', 'services', 'ops');

function mustExist(rel) {
  const full = path.join(opsDir, rel);
  assert.ok(fs.existsSync(full), `missing: services/ops/${rel}`);
}

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function readProject(rel) {
  return fs.readFileSync(path.join(root, '..', rel), 'utf8');
}

function main() {
  mustExist('OpsService.ts');
  mustExist('LoggingService.ts');
  mustExist('MonitoringService.ts');
  mustExist('AnalyticsService.ts');
  mustExist('FeatureFlagService.ts');
  mustExist('RemoteConfigurationService.ts');
  mustExist('HealthCheckService.ts');
  mustExist('CrashRecoveryCoordinator.ts');
  mustExist('adapters/ConsoleLoggingService.ts');
  mustExist('adapters/SentryMonitoringAdapter.ts');
  mustExist('adapters/CompositeAnalyticsAdapter.ts');
  mustExist('adapters/DefaultFeatureFlagService.ts');
  mustExist('adapters/AsyncRemoteConfigurationService.ts');
  mustExist('adapters/DefaultHealthCheckService.ts');
  mustExist('adapters/DefaultCrashRecoveryCoordinator.ts');
  mustExist('OPS.md');

  const facade = read('src/services/ops/OpsService.ts');
  for (const method of [
    'bootstrap',
    'setUserContext',
    'captureException',
    'trackEvent',
    'trackScreenView',
    'isFeatureEnabled',
    'recordCrash',
  ]) {
    assert.ok(facade.includes(method), `OpsService missing ${method}`);
  }

  const observability = read('src/services/observability.ts');
  assert.ok(observability.includes('opsService'), 'observability shim must delegate to opsService');

  const app = read('App.tsx');
  assert.ok(app.includes('opsService.bootstrap'), 'App must bootstrap ops');

  const boundary = read('src/components/feedback/AppErrorBoundary.tsx');
  assert.ok(boundary.includes('opsService'), 'Error boundary must use opsService');

  // Screens must not import Sentry / Firebase analytics SDKs directly
  const banned = [
    "from '@sentry/react-native'",
    'from "@sentry/react-native"',
    "from '@react-native-firebase/analytics'",
    "from 'sentry-expo'",
  ];
  function walk(dir, fn) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, fn);
      else fn(full);
    }
  }
  for (const dir of ['src/screens', 'src/contexts', 'src/navigation']) {
    walk(path.join(root, dir), (file) => {
      if (!/\.(ts|tsx)$/.test(file)) return;
      const text = fs.readFileSync(file, 'utf8');
      for (const token of banned) {
        assert.ok(!text.includes(token), `${path.relative(root, file)} must not import ${token}`);
      }
    });
  }

  const server = readProject('server/index.js');
  assert.ok(server.includes('/api/mobile/runtime-config'), 'server must expose runtime-config');

  assert.ok(fs.existsSync(path.join(root, '..', 'sentry.client.config.ts')), 'sentry.client.config.ts required');
  assert.ok(fs.existsSync(path.join(root, '..', 'sentry.edge.config.ts')), 'sentry.edge.config.ts required');

  console.log('PASS: Phase 5 operations framework smoke checks');
}

main();
