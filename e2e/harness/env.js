// Shared constants and safety checks for the Playwright harness (M4.4.3). No credentials live in this repository:
// the scratch cluster URL comes from TEST_ADMIN_URL (same variable as scripts/run-tests.js) and user passwords are generated per run.
const os = require('os');
const path = require('path');

const API_PORT = Number(process.env.E2E_API_PORT || 3101);
const WEB_PORT = Number(process.env.E2E_WEB_PORT || 3100);
const STATE_FILE = path.join(os.tmpdir(), 'vansales-e2e-state.json');
const AUTH_DIR = path.join(os.tmpdir(), 'vansales-e2e-auth');
const TEMPLATE = 'vansales_test_template';

function adminConnection() {
  const raw = process.env.TEST_ADMIN_URL;
  if (!raw) throw new Error('Set TEST_ADMIN_URL to a SCRATCH PostgreSQL superuser URL (same variable as scripts/run-tests.js).');
  const u = new URL(raw);
  const conn = { host: u.hostname, port: u.port || '5432', user: decodeURIComponent(u.username), password: decodeURIComponent(u.password) };
  if (!['localhost', '127.0.0.1', '::1'].includes(conn.host)) throw new Error('REFUSED: the browser harness only runs against a local scratch cluster.');
  if (['5432', '5433'].includes(conn.port)) throw new Error(`REFUSED: port ${conn.port} is a default/development cluster (vansales). Use the scratch cluster.`);
  return conn;
}
const urlFor = (conn, db) => `postgresql://${encodeURIComponent(conn.user)}:${encodeURIComponent(conn.password)}@${conn.host}:${conn.port}/${db}?schema=public`;
const pgBin = (name) => (require('fs').existsSync('C:/Program Files/PostgreSQL/18/bin') ? path.join('C:/Program Files/PostgreSQL/18/bin', name) : name);

module.exports = { API_PORT, WEB_PORT, STATE_FILE, AUTH_DIR, TEMPLATE, adminConnection, urlFor, pgBin, API_URL: `http://localhost:${API_PORT}`, WEB_URL: `http://localhost:${WEB_PORT}` };
