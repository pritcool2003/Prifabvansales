#!/usr/bin/env node
/**
 * Static release audit (M4.2). Fails (exit 1) when the project or the environment would produce a distributable
 * Android build that is insecure or points at a development API. It changes nothing.
 *
 *   EXPO_PUBLIC_API_URL=https://api.example.com \
 *   ANDROID_KEYSTORE_PROPERTIES=/secure/keystore.properties node scripts/release-preflight.js
 *
 * `--no-signing` skips the keystore check (used to audit the source tree on a machine without secrets).
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const failures = [];
const warnings = [];
const passed = [];
const check = (ok, okMsg, failMsg) => (ok ? passed.push(okMsg) : failures.push(failMsg));

const noSigning = process.argv.includes('--no-signing');
const apiUrl = process.env.EXPO_PUBLIC_API_URL || '';

/* ---- environment ---- */
const isPrivateOrLocal = (u) => /^https?:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])/i.test(u);
check(Boolean(apiUrl), 'EXPO_PUBLIC_API_URL is set', 'EXPO_PUBLIC_API_URL is not set (the build would fall back to the .env file or nothing)');
if (apiUrl) {
  check(/^https:\/\//i.test(apiUrl), `API URL uses HTTPS (${apiUrl})`, `EXPO_PUBLIC_API_URL must use HTTPS, got ${apiUrl}`);
  check(!isPrivateOrLocal(apiUrl) && !/\.invalid(\/|:|$)/i.test(apiUrl) && !/10\.0\.2\.2/.test(apiUrl), 'API URL is not a local, private or placeholder address', `API URL looks like a development or placeholder address: ${apiUrl}`);
}
if (process.env.EXPO_PUBLIC_ALLOW_INSECURE_API === 'true') failures.push('EXPO_PUBLIC_ALLOW_INSECURE_API=true must not be set for a distributable build');
else passed.push('EXPO_PUBLIC_ALLOW_INSECURE_API is not set');
try {
  const dotenv = fs.existsSync(path.join(root, '.env')) ? read('.env') : '';
  const m = dotenv.match(/^EXPO_PUBLIC_API_URL=(.*)$/m);
  if (m && apiUrl && m[1].trim() !== apiUrl) warnings.push(`.env defines EXPO_PUBLIC_API_URL=${m[1].trim()}; the process environment value wins, but delete the .env line to avoid accidents`);
  if (m && !apiUrl) failures.push(`.env defines a development API URL (${m[1].trim()}) that Expo would inline into the bundle`);
} catch { /* optional */ }

if (!noSigning) {
  const props = process.env.ANDROID_KEYSTORE_PROPERTIES;
  const file = process.env.ANDROID_KEYSTORE_FILE;
  const ok = (file && fs.existsSync(file) && process.env.ANDROID_KEYSTORE_PASSWORD && process.env.ANDROID_KEY_ALIAS && process.env.ANDROID_KEY_PASSWORD)
    || (props && fs.existsSync(props));
  check(Boolean(ok), 'production signing configuration is present (keystore outside the project)', 'no production signing configuration: set ANDROID_KEYSTORE_FILE/_PASSWORD/ANDROID_KEY_ALIAS/ANDROID_KEY_PASSWORD or ANDROID_KEYSTORE_PROPERTIES');
  if (props && fs.existsSync(props)) {
    const rel = path.relative(root, path.resolve(props));
    check(rel.startsWith('..') || path.isAbsolute(rel), 'keystore properties file is outside the project tree', 'keystore properties file is inside the project tree');
  }
}

/* ---- Expo / EAS configuration ---- */
const app = JSON.parse(read('app.json')).expo;
const eas = JSON.parse(read('eas.json'));
check(app.android?.package === 'com.vansales.executive', 'Android package is com.vansales.executive', `unexpected Android package ${app.android?.package}`);
const bp = (app.plugins || []).find((p) => Array.isArray(p) && p[0] === 'expo-build-properties');
check(!bp || bp[1]?.android?.usesCleartextTraffic !== true, 'expo-build-properties does not enable cleartext traffic', 'app.json expo-build-properties sets usesCleartextTraffic=true (a prebuild would re-enable cleartext HTTP)');
check(!/http:\/\//.test(JSON.stringify(eas)), 'eas.json contains no http:// URL', 'eas.json contains an http:// URL');
for (const profile of ['preview', 'production']) {
  const u = eas.build?.[profile]?.env?.EXPO_PUBLIC_API_URL;
  if (u && /\.invalid/.test(u)) warnings.push(`eas.json ${profile} profile still has the placeholder API URL; the build must override EXPO_PUBLIC_API_URL`);
}

/* ---- Gradle / manifest ---- */
const gradle = read('android', 'app', 'build.gradle');
const releaseBlock = (gradle.match(/buildTypes\s*\{[\s\S]*?\n    \}\n/) || [''])[0];
check(/signingConfigs\s*\{[\s\S]*release\s*\{[\s\S]*ANDROID_KEYSTORE/.test(gradle), 'release signing config reads the keystore from the environment', 'no environment-driven release signing config in app/build.gradle');
check(/GradleException\('No production signing configuration/.test(gradle), 'release build fails closed without a production keystore', 'release build does not fail closed without a keystore');
check(!/release\s*\{\s*(?:\/\/[^\n]*\n\s*)*signingConfig\s+signingConfigs\.debug/.test(releaseBlock), 'release type does not sign unconditionally with the debug key', 'release build type signs with the debug key');
check(/allowDebugSigning/.test(gradle) && /logger\.warn\('WARNING: release build signed with the DEBUG key/.test(gradle), 'debug signing only behind an explicit -PallowDebugSigning flag with a warning', 'debug-signing escape hatch missing its warning');
check(/usesCleartextTraffic:\s*project\.hasProperty\('allowCleartext'\)\s*\?\s*'true'\s*:\s*'false'/.test(gradle), 'cleartext placeholder defaults to false', 'cleartext manifest placeholder does not default to false');
check(/abiFilters/.test(gradle), 'ABI filter honours -PreactNativeArchitectures', 'no ABI filter: the APK would carry every ABI');
const manifest = read('android', 'app', 'src', 'main', 'AndroidManifest.xml');
check(/android:allowBackup="false"/.test(manifest), 'allowBackup is false', 'allowBackup is not false');
check(/android:usesCleartextTraffic="\$\{usesCleartextTraffic\}"/.test(manifest), 'main manifest uses the cleartext placeholder', 'main manifest does not use the cleartext placeholder');
check(!/android:debuggable/.test(manifest), 'manifest does not set debuggable', 'manifest sets android:debuggable');
check(!fs.existsSync(path.join(root, 'android', 'app', 'src', 'release', 'AndroidManifest.xml')), 'no src/release manifest overlay (temporary cleartext overlays are removed)', 'android/app/src/release/AndroidManifest.xml exists: a test overlay may enable cleartext HTTP');
const gp = read('android', 'gradle.properties');
check(/hermesEnabled=true/.test(gp), 'Hermes enabled', 'Hermes is not enabled');

/* ---- source: hard-coded development URLs ---- */
const offenders = [];
const walk = (dir) => {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, f.name);
    if (f.isDirectory()) { if (!['__tests__', 'node_modules'].includes(f.name)) walk(full); continue; }
    if (!/\.(ts|tsx|js)$/.test(f.name) || /\.test\./.test(f.name)) continue;
    fs.readFileSync(full, 'utf8').split('\n').forEach((line, i) => {
      if (/(localhost|127\.0\.0\.1|10\.0\.2\.2|192\.168\.\d+\.\d+)/.test(line) && !/__DEV__/.test(line) && !/^\s*(\/\/|\*)/.test(line) && !/apiSecurity\.ts$/.test(full)) offenders.push(`${path.relative(root, full)}:${i + 1}: ${line.trim().slice(0, 100)}`);
    });
  }
};
walk(path.join(root, 'src'));
check(offenders.length === 0, 'no hard-coded development addresses in src/ outside __DEV__ guards', `hard-coded development addresses in source:\n    ${offenders.join('\n    ')}`);

/* ---- report ---- */
passed.forEach((m) => console.log(`  ok    ${m}`));
warnings.forEach((m) => console.log(`  warn  ${m}`));
failures.forEach((m) => console.error(`  FAIL  ${m}`));
if (failures.length) {
  console.error(`\nMobile release preflight FAILED (${failures.length} problem${failures.length === 1 ? '' : 's'}).`);
  process.exit(1);
}
console.log(`\nMobile release preflight passed (${passed.length} checks, ${warnings.length} warnings).`);
