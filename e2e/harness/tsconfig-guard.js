// Keeps the root tsconfig.json exactly as it was before a browser run.
//
// Why: `next dev` with a custom distDir (NEXT_DIST_DIR=.next-e2e) adds ".next-e2e/types/**/*.ts" to tsconfig.json "include".
// Contract:
//   snapshot()  before Next starts: remember the exact bytes (refuses to start if the file is already polluted).
//   restore()   after teardown: if the ONLY difference is that Next-added include entry, put the original bytes back.
//               Any other difference is unexpected (someone or something else changed the file): the file is left untouched and
//               the run fails visibly with a diff of the include/other keys. Nothing is ever silently replaced.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const TSCONFIG = path.join(__dirname, '..', '..', 'tsconfig.json');
const SNAPSHOT = path.join(os.tmpdir(), 'vansales-e2e-tsconfig.snapshot.json');
const E2E_ENTRY_RE = /^\.next-e2e\//; // the entries Next adds for the e2e build folder
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
const parse = (buf) => JSON.parse(buf.toString('utf8').replace(/^﻿/, ''));
const withoutE2e = (cfg) => ({ ...cfg, include: (cfg.include || []).filter((e) => !E2E_ENTRY_RE.test(e)) });

function snapshot(file = TSCONFIG, snapFile = SNAPSHOT) {
  const raw = fs.readFileSync(file);
  const polluted = (parse(raw).include || []).filter((e) => E2E_ENTRY_RE.test(e));
  if (polluted.length) throw new Error(`tsconfig.json already contains e2e entries (${polluted.join(', ')}) from an earlier run: restore it before running the browser tests.`);
  fs.writeFileSync(snapFile, JSON.stringify({ sha: sha(raw), b64: raw.toString('base64'), at: new Date().toISOString() }), { mode: 0o600 });
  return { sha: sha(raw) };
}

/** Returns { status: 'unchanged' | 'restored' | 'no-snapshot' }; throws on an unexpected difference (file left as found). */
function restore(file = TSCONFIG, snapFile = SNAPSHOT) {
  if (!fs.existsSync(snapFile)) return { status: 'no-snapshot' };
  const snap = JSON.parse(fs.readFileSync(snapFile, 'utf8'));
  const original = Buffer.from(snap.b64, 'base64');
  const current = fs.readFileSync(file);
  try {
    if (current.equals(original)) return { status: 'unchanged', sha: snap.sha };
    // Only the Next-added e2e include entries may differ: compare the parsed documents after removing exactly those entries.
    const expected = JSON.stringify(parse(original));
    const actual = JSON.stringify(withoutE2e(parse(current)));
    if (expected !== actual) {
      const a = parse(original); const b = withoutE2e(parse(current));
      const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
      throw new Error(`tsconfig.json was changed during the browser run by something other than the e2e include entry; it was NOT restored. Differing keys: ${keys.join(', ') || '(formatting only)'}. Original sha ${snap.sha}, current sha ${sha(current)}; the original bytes are kept in ${snapFile}.`);
    }
    fs.writeFileSync(file, original);
    const after = sha(fs.readFileSync(file));
    if (after !== snap.sha) throw new Error(`tsconfig.json restore verification failed (${after} != ${snap.sha})`);
    return { status: 'restored', sha: snap.sha };
  } finally {
    // keep the snapshot only when a human must look at an unexpected difference
    if (fs.existsSync(snapFile) && fs.readFileSync(file).equals(original)) fs.rmSync(snapFile, { force: true });
  }
}

module.exports = { snapshot, restore, TSCONFIG, SNAPSHOT };
