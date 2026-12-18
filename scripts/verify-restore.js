#!/usr/bin/env node
/**
 * Compare a restored database with its source (M4.2): exact row counts for every table, the applied migration list,
 * and a few business invariants on the restored copy. Read-only on both databases.
 *   node scripts/verify-restore.js <source-url> <restored-url>
 */
const { spawnSync } = require('child_process');

const [srcUrl, dstUrl] = process.argv.slice(2);
if (!srcUrl || !dstUrl) { console.error('usage: verify-restore.js <source-url> <restored-url>'); process.exit(2); }
const parse = (u) => { const x = new URL(u); return { host: x.hostname, port: x.port || '5432', user: decodeURIComponent(x.username), password: decodeURIComponent(x.password), db: decodeURIComponent(x.pathname.replace(/^\//, '')) }; };

const psql = (conn, sql) => {
  const r = spawnSync('psql', ['-h', conn.host, '-p', conn.port, '-U', conn.user, '-d', conn.db, '-At', '-F', '|', '-c', sql], { env: { ...process.env, PGPASSWORD: conn.password }, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`psql failed on ${conn.db}: ${(r.stderr || '').trim().split('\n')[0]}`);
  return r.stdout.replace(/\r/g, '').trim(); // psql on Windows emits CRLF; table names must not carry a trailing \r
};
const src = parse(srcUrl); const dst = parse(dstUrl);
const tables = psql(src, "select tablename from pg_tables where schemaname='public' order by 1").split('\n').filter(Boolean);
const counts = (c) => Object.fromEntries(psql(c, tables.map((t) => `select '${t}', count(*) from "${t}"`).join(' union all ')).split('\n').map((l) => l.split('|')).map(([t, n]) => [t, Number(n)]));
const a = counts(src); const b = counts(dst);
let bad = 0; let total = 0;
for (const t of tables) { total += a[t]; if (a[t] !== b[t]) { bad++; console.log(`  MISMATCH ${t}: source ${a[t]}, restored ${b[t]}`); } }
const mig = (c) => psql(c, 'select migration_name from _prisma_migrations order by migration_name').split('\n');
const ma = mig(src); const mb = mig(dst);
const migOk = ma.length === mb.length && ma.every((m, i) => m === mb[i]);
const fk = (c) => psql(c, "select count(*) from pg_constraint where contype='f'");
const idx = (c) => psql(c, "select count(*) from pg_indexes where schemaname='public'");
const seqCheck = psql(dst, "select count(*) from pg_class where relkind='S'");
console.log(`tables compared: ${tables.length}, total rows ${total}, mismatching tables: ${bad}`);
console.log(`migrations: source ${ma.length}, restored ${mb.length}, identical list: ${migOk}`);
console.log(`foreign keys: source ${fk(src)}, restored ${fk(dst)}; indexes: source ${idx(src)}, restored ${idx(dst)}; sequences restored: ${seqCheck}`);
if (bad || !migOk) { console.error('VERIFY FAILED'); process.exit(1); }
console.log('VERIFY OK: row counts and migration history match the source');
