#!/usr/bin/env node
/**
 * Backup and verify the private file storage (the local `private_uploads` volume, M4.2). With S3/R2/MinIO use the
 * bucket's own versioning and replication instead (see docs/product-audit/M4_2_BACKUP_RESTORE_GUIDE.md).
 *   node scripts/backup-uploads.js backup [SOURCE_DIR] [BACKUP_DIR]      copies the tree and writes manifest.json (path, size, sha256)
 *   node scripts/backup-uploads.js verify <backup-dir> [LIVE_DIR]        re-hashes the backup (and compares with LIVE_DIR when given)
 *   node scripts/backup-uploads.js restore <backup-dir> <TARGET_DIR>     restores into an EMPTY target directory, then verifies it
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const [cmd, a, b] = process.argv.slice(2);
const hash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const walk = (dir, base = dir, out = []) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f, base, out); else out.push(path.relative(base, f)); } return out; };
const manifestOf = (dir) => walk(dir).filter((f) => f !== 'manifest.json').map((f) => ({ path: f.split(path.sep).join('/'), size: fs.statSync(path.join(dir, f)).size, sha256: hash(path.join(dir, f)) }));

function verify(backupDir, liveDir) {
  const m = JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'));
  let bad = 0;
  for (const f of m.files) {
    const p = path.join(backupDir, f.path);
    if (!fs.existsSync(p)) { console.log(`  MISSING in backup: ${f.path}`); bad++; continue; }
    if (hash(p) !== f.sha256) { console.log(`  CORRUPT in backup: ${f.path}`); bad++; }
  }
  if (liveDir) {
    const live = new Map(manifestOf(liveDir).map((x) => [x.path, x.sha256]));
    for (const f of m.files) if (live.get(f.path) !== f.sha256) { console.log(`  differs from live: ${f.path}`); bad++; }
    for (const p of live.keys()) if (!m.files.find((f) => f.path === p)) { console.log(`  not in backup (new since): ${p}`); }
  }
  console.log(`${m.files.length} files checked, problems: ${bad}`);
  return bad === 0;
}

if (cmd === 'backup') {
  const src = path.resolve(a || 'private_uploads');
  const root = path.resolve(b || path.join(process.cwd(), 'backups'));
  if (!fs.existsSync(src)) { console.error(`source directory not found: ${src}`); process.exit(1); }
  const dest = path.join(root, `uploads-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
  const files = manifestOf(dest);
  fs.writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify({ source: src, createdAtUtc: new Date().toISOString(), files }, null, 2));
  console.log(`uploads backed up: ${dest} (${files.length} files)`);
  process.exit(verify(dest, src) ? 0 : 1);
} else if (cmd === 'verify') {
  process.exit(verify(path.resolve(a), b && path.resolve(b)) ? 0 : 1);
} else if (cmd === 'restore') {
  const backup = path.resolve(a); const target = path.resolve(b);
  if (fs.existsSync(target) && fs.readdirSync(target).length) { console.error(`REFUSED: ${target} is not empty`); process.exit(1); }
  if (!verify(backup)) { console.error('REFUSED: the backup does not verify'); process.exit(1); }
  fs.mkdirSync(target, { recursive: true });
  for (const f of walk(backup)) if (f !== 'manifest.json') { fs.mkdirSync(path.dirname(path.join(target, f)), { recursive: true }); fs.copyFileSync(path.join(backup, f), path.join(target, f)); }
  console.log(`restored into ${target}`);
  const m = JSON.parse(fs.readFileSync(path.join(backup, 'manifest.json'), 'utf8'));
  const live = new Map(manifestOf(target).map((x) => [x.path, x.sha256]));
  const bad = m.files.filter((f) => live.get(f.path) !== f.sha256).length;
  console.log(bad ? `restore verification FAILED for ${bad} files` : 'restore verified: every file matches its recorded hash');
  process.exit(bad ? 1 : 0);
} else { console.error('usage: backup-uploads.js backup|verify|restore ...'); process.exit(2); }
