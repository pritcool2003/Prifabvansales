# PRODUCTION RELEASE CHECKLIST (takeover, 2026-12-18)

Tick every line with evidence (link, log, screenshot, signature). Do not release while any P0/P1 in KNOWN_LIMITATIONS.md is open or a line below is unticked. Existing detailed checklists remain valid: `GO_LIVE_CHECKLIST.md`, `docs/Production/GO_LIVE_PACKAGE.md`, `docs/Security/PRODUCTION_SECURITY_CHECKLIST.md`, `mobile-app/MOBILE_RELEASE_CHECKLIST.md`.

## 1. Code gate (engineering)
- [ ] CI `Verify` and `Release Gate` green on the release commit (full server suite, drift check, typechecks, storage test, web build).
- [ ] `npx playwright test` green on CI or a developer machine.
- [ ] `docker compose build` and `up`: all four services healthy; `/health` and `/ready` 200; login; one order; one collection.
- [ ] Run `server/e2e-business-journey.test.js` against the compose stack **through PgBouncer**.
- [ ] Tag the release (`docs/Release/VERSIONING_AND_BRANCHING.md`), changelog updated.

## 2. Configuration (operations)
- [ ] `docker-compose.production.yml` with `.env.production` filled in; `node scripts/production-preflight.js` in the API container ends without a STOP line.
- [ ] One backup made with `docker compose ... exec backup sh /backup.sh now`, copied off the server and restored into an empty database.
- [ ] Secrets from a secret manager, never in `.env` on disk: `JWT_SECRET` (≥32 random chars, new), DB passwords, S3 keys, Sentry DSN.
- [ ] Rotate every credential that has ever been in a `.env` file or shared during development.
- [ ] `NODE_ENV=production`, `CORS_ORIGINS` = exact HTTPS origins (no `*`), `TRUST_PROXY` set for the load balancer, `NEXT_PUBLIC_API_URL`/`INTERNAL_API_URL`, `NEXT_PUBLIC_SITE_URL`.
- [ ] PostgreSQL `timezone = 'UTC'`; `DATABASE_URL` via PgBouncer with `pgbouncer=true`; `DIRECT_URL` for migrations.
- [ ] Private upload storage durable (S3 bucket private) and backed up (`scripts/backup-uploads.js`).
- [ ] Optional tuning reviewed: `IDEMPOTENCY_LEASE_MS` (default 300000), `ACCOUNT_CHECK_TTL_MS` (10000), `BOOTSTRAP_ORDER_DAYS` (90), rate limits.
- [ ] HTTPS everywhere; HSTS at the edge.
- [ ] No demo/seed users (`ensure-demo-users`, UAT accounts) exist; `ENABLE_PUBLIC_REGISTRATION` unset.
- [ ] Demo Data page shows no demo data loaded (removed, or kept on purpose with the demo users' passwords changed or the users deleted); `ALLOW_DEMO_DATA` unset.

## 3. Data gate
- [ ] Verified backup + restore drill at production size (`npm run db:backup`, `scripts/restore-postgres.js`, `scripts/verify-restore.js`); checksum recorded.
- [ ] Migration rehearsed on the restored copy (DATABASE_MIGRATION_REPORT.md checklist); drift check result recorded; orphans (if any) quarantined with sign-off.
- [ ] `prisma migrate deploy` in the release window; `seedDocumentSeries.js --dry-run` then `--apply` as the last step before opening traffic.
- [ ] Order totals backfill: on the restored copy run `node scripts/recalculate-order-totals.js --report totals.json`, and have finance review the changed orders and the before/after sums. In the window, run `--apply --confirm-database=<name>` once. A second dry run must report `changed: 0`.
- [ ] Tell report users that order totals now include VAT for every channel; office orders used to be stored pre-VAT.
- [ ] Competitor-coverage settings: set `APPROVAL_CODE_SECRET`; SMTP and SMS/WhatsApp provider variables if those channels are wanted; `JWT_SECRET` on the Next.js server (same value as the API).
- [ ] Record customer consent before turning on SMS/WhatsApp notices (Customer Contacts page, opt-in checkbox).
- [ ] Portal: create portal accounts only for customers who asked for one. Hand over temporary passwords through a secure channel. Check that `/portal` is reachable over HTTPS.
- [ ] Device UAT for the new phone screens: visit tools (surveys, assets, shelf audit, contacts), signature, approval codes, messages, suggested order.
- [ ] Opening balances (warehouse and van) loaded through the opening-balance workflow (maker-checker), not by editing products.
- [ ] Special-price rules reviewed: no overlapping active rules (orders for such products will be refused with PRICE_RULE_CONFLICT).

## 4. Mobile gate
- [ ] `EXPO_PUBLIC_API_URL` = production HTTPS API; `npm --prefix mobile-app run release:preflight` passes.
- [ ] Signed release build (EAS) with the production signing key held by the owner.
- [ ] Physical-device test (≥2 devices): login, initial sync, offline order/collection/return, airplane-mode queue, app kill and restart with queued items, reconnection sync, duplicate prevention, settlement, printing on the chosen printer model.
- [ ] Active promotion rules reviewed by the business (the server applies them to field orders).
- [ ] Biometric unlock, 72-hour expiry, 30-second sync and Arabic/RTL verified on at least 2 Android devices and 1 iPhone.
- [ ] Printer UAT on the target Bluetooth printer models (EAS build, not Expo Go).
- [ ] E-invoicing ASP contracted and configured; a test invoice was accepted by the ASP validator.
- [ ] EAS production build created and store listings prepared (with explicit authorization).

## 5. UAT gate (business)
- [ ] `CLIENT_UAT_GUIDE.md` and `docs/UAT/EnterpriseVanSales/` executed for Admin, Accountant, Supervisor, Warehouse, Salesman; defects triaged.
- [ ] Role matrix (SECURITY_AUDIT_FINAL.md) accepted by the business (who may create credit notes, beat plans, special prices…).
- [ ] UAT sign-off form signed.

## 6. Go-live and after
- [ ] Monitoring: Sentry receiving events, `/ready` probe, DB and disk alerts (`docs/Operations/`).
- [ ] Pilot with a limited number of salesmen first (`docs/Pilot/PILOT_ROLLOUT_PLAN.md`), daily reconciliation review (`/api/inventory/integrity`, `/api/receivables/reconciliation`).
- [ ] Rollback plan rehearsed: previous images, DB restore, FK rollback script.

## UAE data rules and AI (before go-live)
- [ ] Privacy notice texts and contact email reviewed by a lawyer (Privacy & Data (UAE))
- [ ] Data locations recorded; no warnings on the Privacy & Data page
- [ ] Retention periods agreed with the customer
- [ ] Arabic company name and address correct in Settings → Company
- [ ] If AI is sold: provider contract (no training, data location) signed, `AI_API_KEY` set, PDPL facts recorded, each feature tested with real photos before switching it on

## Licensing (before the first customer build)
- [ ] Vendor key pair created with `scripts/licence-keygen.js`; private key stored outside the repository and backed up
- [ ] Public key committed in `server/licensing/vendorPublicKey.js`
- [ ] Licence issued for the customer (`scripts/issue-licence.js`) and installed; Licence & Modules shows status Valid

| Gate | Owner | Date | Evidence |
|---|---|---|---|
| Engineering | | | |
| Operations | | | |
| Data | | | |
| Mobile | | | |
| Business/UAT | | | |
