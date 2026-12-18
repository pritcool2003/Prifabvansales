/**
 * Phase 4 — Device Services Framework smoke checks (no native SDKs required).
 * Run: node scripts/device-framework-smoke.js
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const deviceDir = path.join(root, 'src', 'services', 'device');

function mustExist(rel) {
  const full = path.join(deviceDir, rel);
  assert.ok(fs.existsSync(full), `missing: services/device/${rel}`);
}

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function assertNoDirectExpoInScreens() {
  const screenRoots = [
    'src/screens',
    'src/contexts',
    'src/navigation',
  ];
  const banned = [
    "from 'expo-image-picker'",
    'from "expo-image-picker"',
    "from 'expo-camera'",
    'from "expo-camera"',
    "from 'expo-location'",
    'from "expo-location"',
    "from 'expo-notifications'",
    'from "expo-notifications"',
    "require('expo-camera')",
    'require("expo-camera")',
    "require('expo-image-picker')",
    'require("expo-image-picker")',
  ];

  for (const dir of screenRoots) {
    const abs = path.join(root, dir);
    walk(abs, (file) => {
      if (!/\.(ts|tsx)$/.test(file)) return;
      const text = fs.readFileSync(file, 'utf8');
      for (const token of banned) {
        assert.ok(
          !text.includes(token),
          `screen/context must not import Expo device SDK directly: ${path.relative(root, file)} contains ${token}`
        );
      }
    });
  }
}

function walk(dir, fn) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, fn);
    else fn(full);
  }
}

function assertBarcodeFormats() {
  const src = read('src/services/device/adapters/ExpoBarcodeAdapter.ts');
  for (const fmt of ["'qr'", "'ean13'", "'upc_a'", "'upc_e'", "'code128'"]) {
    assert.ok(src.includes(fmt), `barcode adapter must declare ${fmt}`);
  }
}

function assertFacadeSurface() {
  const src = read('src/services/device/DeviceService.ts');
  for (const method of [
    'capturePhoto',
    'pickFromGallery',
    'getCurrentLocation',
    'startLocationTracking',
    'registerPush',
    'refreshPushToken',
    'setBadgeCount',
    'getBarcodeScannerModule',
    'parseBarcode',
    'ensurePermission',
    'setNavigationHandler',
    'listOfflineMedia',
  ]) {
    assert.ok(src.includes(method), `DeviceService missing ${method}`);
  }
}

function main() {
  mustExist('DeviceService.ts');
  mustExist('PermissionManager.ts');
  mustExist('mediaAdapters.ts');
  mustExist('LocationAdapter.ts');
  mustExist('NotificationAdapter.ts');
  mustExist('BarcodeAdapter.ts');
  mustExist('adapters/ExpoPermissionManager.ts');
  mustExist('adapters/ExpoMediaAdapters.ts');
  mustExist('adapters/ExpoLocationAdapter.ts');
  mustExist('adapters/ExpoNotificationAdapter.ts');
  mustExist('adapters/ExpoBarcodeAdapter.ts');
  mustExist('DEVICE.md');

  assertFacadeSurface();
  assertBarcodeFormats();
  assertNoDirectExpoInScreens();

  // Migrated call sites must go through deviceService
  assert.ok(read('src/screens/returns/NewReturnScreen.tsx').includes('deviceService'));
  assert.ok(read('src/screens/merchandising/MerchandisingScreen.tsx').includes('deviceService'));
  assert.ok(read('src/screens/orders/CreateOrderScreen.tsx').includes('deviceService'));
  assert.ok(read('src/screens/route/RouteScreen.tsx').includes('deviceService'));
  assert.ok(read('src/contexts/AuthContext.tsx').includes('deviceService'));
  assert.ok(read('src/navigation/AppNavigator.tsx').includes('deviceService'));

  console.log('PASS: Phase 4 device framework smoke checks');
}

main();
