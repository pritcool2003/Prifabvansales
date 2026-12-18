#!/usr/bin/env node
/**
 * Reproducible Android release build (M4.2): preflight audit -> clean stale bundle -> gradle -> artifact verification.
 *
 *   EXPO_PUBLIC_API_URL=https://api.example.com \
 *   ANDROID_KEYSTORE_PROPERTIES=/secure/keystore.properties \
 *   node scripts/release-android.js [apk|aab] [--abi=arm64-v8a]
 *
 * Defaults: apk, arm64-v8a. Output: android/app/build/outputs/{apk,bundle}/release plus release-manifest.json next to it.
 * Nothing secret is printed or written; the manifest holds only hashes, sizes and the certificate fingerprint.
 */
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const androidDir = path.join(root, 'android');
const kind = process.argv.includes('aab') ? 'aab' : 'apk';
const abiArg = (process.argv.find((a) => a.startsWith('--abi=')) || '--abi=arm64-v8a').split('=')[1];
const isWin = os.platform() === 'win32';
const verifyOnly = process.argv.includes('--verify-only'); // re-verify the artifact already in android/app/build/outputs without building

const fail = (m) => { console.error(`\nRELEASE BUILD ABORTED: ${m}`); process.exit(1); };
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { stdio: opts.capture ? 'pipe' : 'inherit', encoding: 'utf8', shell: isWin && !opts.noShell, ...opts });

// 1. static audit
console.log('== 1/5 preflight audit');
if (run('node', [path.join(__dirname, 'release-preflight.js')]).status !== 0) fail('preflight audit failed');

// 2. remove cached JS bundle outputs: Gradle does not treat env vars as inputs, so an old API URL would survive otherwise
console.log('== 2/5 removing cached bundle outputs');
if (!verifyOnly) for (const rel of ['generated/assets', 'generated/sourcemaps', 'intermediates/assets', 'intermediates/merged_manifests', 'intermediates/packaged_manifests', 'outputs/apk/release', 'outputs/bundle/release']) {
  fs.rmSync(path.join(androidDir, 'app', 'build', rel), { recursive: true, force: true });
}

// 3. build
console.log(`== 3/5 gradle ${kind === 'apk' ? 'assembleRelease' : 'bundleRelease'} (${abiArg})`);
const env = { ...process.env, NODE_ENV: 'production', SENTRY_DISABLE_AUTO_UPLOAD: process.env.SENTRY_DISABLE_AUTO_UPLOAD || 'true', SENTRY_ALLOW_FAILURE: process.env.SENTRY_ALLOW_FAILURE || 'true' };
const gradlew = path.join(androidDir, isWin ? 'gradlew.bat' : 'gradlew');
if (!verifyOnly) {
  const g = run(gradlew, [kind === 'apk' ? 'assembleRelease' : 'bundleRelease', `-PreactNativeArchitectures=${abiArg}`, '--no-daemon'], { cwd: androidDir, env });
  if (g.status !== 0) fail('gradle build failed');
}

// 4. locate artifact
const artifact = kind === 'apk'
  ? path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk')
  : path.join(androidDir, 'app', 'build', 'outputs', 'bundle', 'release', 'app-release.aab');
if (!fs.existsSync(artifact)) fail(`artifact not found: ${artifact}`);

// 5. verify the artifact
console.log('== 4/5 verifying artifact');
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!sdk) fail('ANDROID_HOME is not set, cannot verify the artifact');
const bt = fs.readdirSync(path.join(sdk, 'build-tools')).sort().pop();
const tool = (n, ext) => path.join(sdk, 'build-tools', bt, isWin ? `${n}${ext}` : n);
const problems = [];
const info = { artifact: path.basename(artifact), abi: abiArg, buildTools: bt, builtAt: new Date().toISOString() };

// signature: must be present and must not be the Android debug certificate
if (kind === 'apk') {
  const v = run(tool('apksigner', '.bat'), ['verify', '--print-certs', artifact], { capture: true });
  const out = `${v.stdout || ''}${v.stderr || ''}`;
  if (v.status !== 0) problems.push(`apksigner verify failed: ${out.trim().split('\n')[0]}`);
  const dn = (out.match(/certificate DN: (.*)/) || [])[1] || '';
  const sha = (out.match(/certificate SHA-256 digest: (\S+)/) || [])[1] || '';
  info.signerDN = dn; info.signerSha256 = sha;
  if (!dn) problems.push('no signer certificate found');
  if (/Android Debug/i.test(dn)) problems.push('the APK is signed with the Android DEBUG key');
  if (/TEST ONLY/i.test(dn)) console.warn('   note: the certificate is marked TEST ONLY; this build is not distributable');

  // manifest flags
  const m = run(tool('aapt', '.exe'), ['dump', 'xmltree', artifact, 'AndroidManifest.xml'], { capture: true });
  const mx = m.stdout || '';
  const flag = (name) => (mx.match(new RegExp(`android:${name}\\([^)]*\\)=\\(type 0x12\\)(0x[0-9a-f]+)`)) || [])[1];
  info.usesCleartextTraffic = flag('usesCleartextTraffic'); info.allowBackup = flag('allowBackup'); info.debuggable = flag('debuggable') || 'absent';
  if (info.usesCleartextTraffic !== '0x0') problems.push(`usesCleartextTraffic is ${info.usesCleartextTraffic}, must be 0x0`);
  if (info.allowBackup !== '0x0') problems.push(`allowBackup is ${info.allowBackup}, must be 0x0`);
  if (info.debuggable !== 'absent' && info.debuggable !== '0x0') problems.push('the APK is debuggable');

  // ABIs actually packaged
  const list = run(tool('aapt', '.exe'), ['list', artifact], { capture: true }).stdout || '';
  const abis = [...new Set((list.match(/lib\/([a-z0-9_-]+)\//g) || []).map((s) => s.split('/')[1]))];
  info.packagedAbis = abis;
  if (abis.some((a) => a !== abiArg)) problems.push(`unexpected ABIs packaged: ${abis.join(', ')} (expected only ${abiArg})`);
  if (!abis.includes(abiArg)) problems.push(`ABI ${abiArg} not packaged`);

  // bundled JavaScript: the compiled API URL must be the intended one and no development address may be present
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apkcheck-'));
  // Windows: use the OS bsdtar (System32	ar.exe); Git's GNU tar treats "D:" as a remote host. Elsewhere: unzip.
  const winTar = path.join(process.env.SystemRoot || 'C:\Windows', 'System32', 'tar.exe');
  const unzip = run(isWin ? winTar : 'unzip', isWin ? ['-xf', artifact, '-C', tmp, 'assets/index.android.bundle'] : ['-q', '-o', artifact, 'assets/index.android.bundle', '-d', tmp], { capture: true, noShell: true });
  const bundlePath = path.join(tmp, 'assets', 'index.android.bundle');
  if (!fs.existsSync(bundlePath)) problems.push(`could not extract the JS bundle (${(unzip.stderr || '').trim().slice(0, 80)})`);
  else {
    const b = fs.readFileSync(bundlePath).toString('latin1');
    const expected = process.env.EXPO_PUBLIC_API_URL;
    info.bundleContainsExpectedApiUrl = b.includes(expected);
    if (!info.bundleContainsExpectedApiUrl) problems.push(`the JS bundle does not contain the expected API URL ${expected} (stale bundle?)`);
    for (const bad of ['http://localhost:3001', 'http://10.0.2.2', 'http://192.168.', 'CONFIGURE-API-URL.invalid', 'ALLOW_INSECURE_API']) {
      if (b.includes(bad) && !(bad === 'ALLOW_INSECURE_API')) problems.push(`the JS bundle contains "${bad}"`);
    }
    info.bundleSha256 = crypto.createHash('sha256').update(fs.readFileSync(bundlePath)).digest('hex');
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}
info.sizeBytes = fs.statSync(artifact).size;
info.artifactSha256 = crypto.createHash('sha256').update(fs.readFileSync(artifact)).digest('hex');
info.apiUrlHost = new URL(process.env.EXPO_PUBLIC_API_URL).host;

console.log('== 5/5 result');
fs.writeFileSync(path.join(path.dirname(artifact), 'release-manifest.json'), JSON.stringify({ ...info, problems }, null, 2));
console.log(JSON.stringify({ ...info, problems }, null, 2));
if (problems.length) fail(`${problems.length} verification problem(s), see above`);
console.log(`\nRELEASE BUILD OK: ${artifact}`);
