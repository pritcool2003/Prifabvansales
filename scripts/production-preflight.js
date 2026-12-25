#!/usr/bin/env node
/**
 * Go-live preflight (2026-12-25). Read-only: checks the server settings and the database of the installation that is about to go
 * live and lists what must be fixed first. Run it where the API runs, with the same environment:
 *   NODE_ENV=production node scripts/production-preflight.js
 * Exit code 1 when anything is marked STOP. Values of secrets are never printed.
 */
const fs = require('fs');
const path = require('path');

const SAMPLE_TRN = '100123456700003'; // the default in new databases; not a real registration
function checkEnv(env) {
  const out = []; const stop = (m) => out.push(['STOP', m]); const warn = (m) => out.push(['CHECK', m]); const ok = (m) => out.push(['OK', m]);
  env.NODE_ENV === 'production' ? ok('NODE_ENV is production') : stop('NODE_ENV is not "production"');
  const s = String(env.JWT_SECRET || '');
  if (s.length < 32) stop('JWT_SECRET is missing or shorter than 32 characters');
  else if (/your-|secret-key|change|example|smoke|test/i.test(s) || new Set(s).size < 12) stop('JWT_SECRET looks like a sample value. Generate one: openssl rand -hex 32');
  else ok('JWT_SECRET is set');
  const origins = String(env.CORS_ORIGINS || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!origins.length) stop('CORS_ORIGINS is not set'); else if (origins.some((o) => o === '*' || !/^https:\/\//.test(o) || /localhost|127\.0\.0\.1/.test(o))) stop('CORS_ORIGINS must list only your https:// addresses'); else ok('CORS_ORIGINS uses https');
  env.COOKIE_SECURE === 'false' ? stop('COOKIE_SECURE is "false": sign-in cookies would travel without encryption') : ok('Sign-in cookies need https');
  env.TRUST_PROXY ? ok('TRUST_PROXY is set') : warn('TRUST_PROXY is not set. Behind a web server set TRUST_PROXY=1 (2 when the web app also forwards), or sign-in limits count everybody as one person');
  if (env.ALLOW_DEMO_DATA === 'true') stop('ALLOW_DEMO_DATA is on. It is for training servers only');
  if (env.SEED_ADMIN === 'true' || env.ADMIN_PASSWORD) warn('Remove SEED_ADMIN, ADMIN_EMAIL and ADMIN_PASSWORD after the first start');
  if (env.ENABLE_PUBLIC_REGISTRATION === 'true') stop('ENABLE_PUBLIC_REGISTRATION is on: anybody could create an account');
  if (env.TZ && env.TZ !== 'Asia/Dubai') warn(`TZ is ${env.TZ}; "today" follows this clock. Use TZ=Asia/Dubai`); else if (!env.TZ && new Date().getTimezoneOffset() !== -240) stop('The server clock is not on UAE time. Set TZ=Asia/Dubai, or daily figures change at 4 in the morning'); else ok('Server time zone is UAE');
  env.SENTRY_DSN ? ok('Error tracking is on') : warn('SENTRY_DSN is not set: nobody is told about errors');
  env.SMTP_HOST ? ok('E-mail is set') : warn('SMTP_HOST is not set: invoices cannot be e-mailed');
  env.S3_BUCKET_NAME ? ok('Files are kept in object storage') : warn('Files (photos, signatures) are kept on this server. Back up private_uploads together with the database');
  return out;
}

async function checkDatabase(prisma, { migrationsDir = path.join(__dirname, '..', 'prisma', 'migrations'), now = new Date() } = {}) {
  const out = []; const stop = (m) => out.push(['STOP', m]); const warn = (m) => out.push(['CHECK', m]); const ok = (m) => out.push(['OK', m]);
  const wanted = fs.readdirSync(migrationsDir).filter((d) => fs.existsSync(path.join(migrationsDir, d, 'migration.sql')));
  const rows = await prisma.$queryRawUnsafe('SELECT migration_name AS name, finished_at AS done, rolled_back_at AS undone FROM _prisma_migrations').catch(() => null);
  if (!rows) stop('The migration history cannot be read'); else {
    const done = new Set(rows.filter((r) => r.done && !r.undone).map((r) => r.name)); const missing = wanted.filter((m) => !done.has(m));
    missing.length ? stop(`${missing.length} database change(s) are not applied: ${missing.join(', ')}. Back up first, then run: npx prisma migrate deploy`) : ok('Database structure is up to date');
  }
  const c = await prisma.settingsCompany.findUnique({ where: { id: 1 } });
  if (!c || !c.companyTrn || c.companyTrn === SAMPLE_TRN) stop('Company TRN is missing or still the sample number. Every tax invoice prints it (Company Settings)'); else ok(`Company TRN is ${c.companyTrn}`);
  if (!c || c.companyName === 'Vansales Distribution LLC') stop('Company name is still the sample name (Company Settings)');
  const series = await prisma.documentSeries.findMany({ where: { active: true } }); const yy = String(now.getFullYear()).slice(2);
  const old = series.filter((x) => /-\d\d-$/.test(x.prefix) && !x.prefix.endsWith(`-${yy}-`));
  if (old.length) warn(`Document numbers still start with another year (${old.map((x) => x.prefix).join(', ')}). Decide the start before the first live document (Company Settings, Document numbers)`);
  const missing = ['CUST', 'ST'].filter((t) => !series.some((x) => x.type === t));
  if (missing.length) stop(`Number series ${missing.join(' and ')} missing: customers and warehouse transfers cannot be created. Run: node server/scripts/seedDocumentSeries.js --apply`);
  const demo = await prisma.demoDataBatch.count({ where: { status: { not: 'REMOVED' } } }).catch(() => 0);
  const demoUsers = await prisma.user.count({ where: { deletedAt: null, email: { endsWith: '.test' } } });
  if (demo || demoUsers) stop('Demo data or demo sign-ins are still here. Remove them under Demo Data before going live'); else ok('No demo data');
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', deletedAt: null }, select: { email: true } });
  if (!admins.length) stop('There is no administrator'); else if (admins.some((a) => /@example\.|@test\.|\.example$/.test(a.email))) stop('An administrator account uses a sample e-mail address'); else ok(`${admins.length} administrator account(s)`);
  if (admins.length === 1) warn('Only one administrator. Keep a second one in case the first is not available');
  const vat = await prisma.product.count({ where: { deletedAt: null, OR: [{ vatClass: 'STANDARD5', vatPercentage: 0 }, { vatClass: { not: 'STANDARD5' }, vatPercentage: { gt: 0 } }] } });
  vat ? stop(`${vat} product(s) have a VAT type and percentage that disagree. Open each one and save its VAT`) : ok('Product VAT settings agree');
  const free = await prisma.product.count({ where: { deletedAt: null, status: 'active', price: 0 } }); if (free) warn(`${free} active product(s) have price 0`);
  const noPos = await prisma.customer.count({ where: { deletedAt: null, latitude: null } }); if (noPos) warn(`${noPos} customer(s) have no position, so check-ins there cannot be verified`);
  const noTerr = await prisma.user.count({ where: { deletedAt: null, role: 'SALESMAN', territoryId: null } }); if (noTerr) warn(`${noTerr} salesman/salesmen have no territory`);
  return out;
}

module.exports = { checkEnv, checkDatabase, SAMPLE_TRN };

if (require.main === module) {
  (async () => {
    const { PrismaClient } = require('@prisma/client'); const prisma = new PrismaClient();
    const lines = checkEnv(process.env);
    try { lines.push(...await checkDatabase(prisma)); } catch (e) { lines.push(['STOP', `The database could not be checked: ${String(e.message).split('\n').pop()}`]); }
    try { lines.push(...[(await require('../server/services/licenceService').state().catch(() => null))].map((s) => (s && ['ACTIVE', 'VALID', 'GRACE'].includes(String(s.status).toUpperCase()) ? ['OK', `Licence: ${s.status}`] : ['CHECK', `Licence: ${s?.status || 'not read'} (Licence & Modules)`]))); } catch { /* optional */ }
    for (const [level, text] of lines.sort((a, b) => ['STOP', 'CHECK', 'OK'].indexOf(a[0]) - ['STOP', 'CHECK', 'OK'].indexOf(b[0]))) console.log(`${level.padEnd(6)} ${text}`);
    const stops = lines.filter((l) => l[0] === 'STOP').length;
    console.log(stops ? `\nNot ready: ${stops} point(s) must be fixed.` : '\nReady, after you have looked at the CHECK lines.');
    await prisma.$disconnect(); process.exit(stops ? 1 : 0);
  })();
}
