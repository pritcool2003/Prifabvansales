const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const E = require('./env');
const tsconfigGuard = require('./tsconfig-guard');
const PIDS_FILE = path.join(require('os').tmpdir(), 'vansales-e2e-pids.json');

module.exports = async () => {
  let pids = null;
  try { pids = JSON.parse(fs.readFileSync(PIDS_FILE, 'utf8')); } catch { /* nothing was started */ }
  if (pids) {
    for (const pid of pids.procs || []) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 1500));
    if (/^vansales_e2e_/.test(pids.db || '')) { // only ever drops the throw-away database this run created
      const conn = E.adminConnection();
      spawnSync(E.pgBin('psql'), ['-h', conn.host, '-p', conn.port, '-U', conn.user, '-d', 'postgres', '-c', `DROP DATABASE IF EXISTS ${pids.db} WITH (FORCE)`], { env: { ...process.env, PGPASSWORD: conn.password }, stdio: 'ignore' });
    }
    fs.rmSync(PIDS_FILE, { force: true });
  }
  fs.rmSync(path.join(__dirname, '..', '..', '.next-e2e'), { recursive: true, force: true }); // keeps tsc and the dev server clean
  fs.rmSync(E.STATE_FILE, { force: true });
  fs.rmSync(E.AUTH_DIR, { recursive: true, force: true });

  // Last step, after the Next.js process is gone: put tsconfig.json back. An unexpected difference is never overwritten:
  // everything above has already been cleaned up, then the run fails with the explanation.
  const result = tsconfigGuard.restore();
  console.log(`[e2e harness] tsconfig.json ${result.status}${result.sha ? ` (sha ${result.sha})` : ''}`);
};
