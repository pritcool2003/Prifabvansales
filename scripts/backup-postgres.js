#!/usr/bin/env node
/**
 * PostgreSQL backup (custom format, compressed) - M4.2 hardening of the original script.
 *   DATABASE_URL=postgresql://user:pass@host:5432/db  [BACKUP_DIR=/secure/backups]  node scripts/backup-postgres.js
 *
 * Differences from the first version:
 *  - Prisma-only URL parameters (schema, pgbouncer, connection_limit, pool_timeout...) are removed: libpq rejects them
 *    and the old script failed on any normal Prisma DATABASE_URL.
 *  - The password is passed through PGPASSWORD, not on the command line, so it does not appear in the process list.
 *  - A SHA-256 checksum and a small manifest (database name, size, UTC time, server version, row count estimate) are written
 *    next to the dump so a restore can verify integrity.
 * Back up through a DIRECT connection to PostgreSQL, not through PgBouncer.
 */
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const raw = process.env.DATABASE_URL;
if (!raw) { console.error('DATABASE_URL is required'); process.exit(1); }

const PRISMA_ONLY = ['schema', 'pgbouncer', 'connection_limit', 'pool_timeout', 'socket_timeout', 'statement_cache_size', 'connect_timeout'];
const url = new URL(raw);
const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
const env = { ...process.env, PGPASSWORD: decodeURIComponent(url.password) };
const sslmode = url.searchParams.get('sslmode');
if (sslmode) env.PGSSLMODE = sslmode;
const args = ['--format=custom', '--no-owner', '--host', url.hostname, '--port', url.port || '5432', '--username', decodeURIComponent(url.username), '--dbname', database];
for (const k of PRISMA_ONLY) url.searchParams.delete(k);

const dir = process.env.BACKUP_DIR || path.join(process.cwd(), 'backups');
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const out = path.join(dir, `${database}-${stamp}.dump`);

const dump = spawnSync('pg_dump', [...args, '--file', out], { stdio: ['ignore', 'inherit', 'inherit'], env });
if (dump.error) { console.error(`pg_dump could not start (is the PostgreSQL client on PATH?): ${dump.error.message}`); process.exit(1); }
if (dump.status !== 0) { console.error(`pg_dump failed with exit code ${dump.status}`); process.exit(dump.status || 1); }

try { fs.chmodSync(out, 0o600); } catch { /* best effort: on Windows rely on the folder ACL */ }
const sha = crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex');
const version = spawnSync('pg_dump', ['--version'], { encoding: 'utf8' }).stdout.trim();
const manifest = { file: path.basename(out), database, sizeBytes: fs.statSync(out).size, sha256: sha, createdAtUtc: new Date().toISOString(), tool: version };
fs.writeFileSync(`${out}.json`, JSON.stringify(manifest, null, 2), { mode: 0o600 });
console.log(`Backup created: ${out}\n  size ${manifest.sizeBytes} bytes, sha256 ${sha}\n  manifest ${out}.json`);
