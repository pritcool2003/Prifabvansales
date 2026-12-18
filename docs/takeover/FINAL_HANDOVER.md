# FINAL HANDOVER — VanSales engineering takeover (2026-12-18)

## Recommendation
**NO-GO for production release today. GO for staging / client UAT and a controlled pilot preparation.**
Reason: no known P0 code defect remains and all automated evidence is green, but required production verifications could not be performed in this environment (physical devices and printers, Docker/PgBouncer stack, browser suite, production-size migration rehearsal) and one business decision (promotions) is open. These are P1 items in KNOWN_LIMITATIONS.md. Close them with PRODUCTION_RELEASE_CHECKLIST.md, then release.

## What was already working
A substantial, well-tested product: offline-first mobile app with idempotent sync, server-authoritative stock ledger, document numbering under concurrency, warehouse transfers with partial receipt, load requests, van unload, returns with financial approval and physical inspection, credit/debit notes, PDC lifecycle, receivables statements, end-of-day settlement, VAT invoicing, audit log, maker-checker approvals, backups and release scripts. Prior milestones (M1–M4.4.5) were preserved; no working module was rewritten.

## What was incomplete or broken (and is now fixed)
- Customer special prices were rejected on every order path; the mobile app's extra discount undercharged special-price sales (VS-PRICING-1 implemented to its pre-written 56-test specification).
- ≈60 API routes lacked role checks; deleted users could still sign in; salesmen could widen their own data scope via beat plans and received all customers' contract prices.
- Fresh installs lacked 85 foreign keys.
- Product create/update always failed and could overwrite stock outside the ledger.
- Ten web screens were fake or showed invented data.
- Mobile printed totals that did not match the invoice (promotions).
- Stuck idempotency keys; customers and van transfers not retry-safe; Docker image would pull an unpinned Prisma major; CI release gate always failed; web build needed Google Fonts.
Full list with root causes: BUG_FIX_REPORT.md (25 items). Feature view: COMPLETED_FEATURES.md.

## Refactored
Only where needed: product API (whitelist), customer-pricing router (validation/locking), journey-plan update (transaction), order checks (`pricingService`, `assertOrderCanSync`), idempotency service (lease), route guards (role groups, `methodRoles`).

## Tests performed and actual results
- Server suite: **795 / 797 passing, two consecutive full runs**; the 2 failures need IPv6, absent in this sandbox (test-harness tests). Baseline was 722/770 with 46 genuine failures.
- New: E2E business journey (11/11, 3 runs), authorization matrix, idempotency lease, customers/transfers, products/plans.
- Typechecks (web, server, mobile), lint, web production build, smoke scripts, mobile Android bundle: pass.
- Not completed: Playwright browser suite (sandbox dev-server timeout), Docker, device, printer. Details: AUTOMATED_TEST_REPORT.md.

## Performance (measured, 10k products / 5k customers / 40k orders / 100k ledger rows)
Common endpoints 8–37 ms p50; integrity check 121 ms; receivables reconciliation 48 ms; offline order push 23 ms sequential, 149 ms p50 with 10 concurrent; incremental sync 22 ms / 82 KB; full first-sync page 225 ms / 2.2 MB. Conditions and caveats: PERFORMANCE_REPORT_FINAL.md.

## Security improvements
Role guards on ≈60 routes (probe before/after in `docs/takeover/evidence/`), account revocation, scoped price sync, office-only beat plans, salesman customer restrictions, validated master-data writes, special-price writes audited. SECURITY_AUDIT_FINAL.md.

## Database migration status
19 migrations (1 new: `20261218100000_referential_integrity`, additive and idempotent). Fresh install: 0 drift against `schema.prisma`. Upgrade with legacy orphans: succeeds, leaves only affected FKs NOT VALID. Rollback tested. The customer's own databases were not available and were not touched. DATABASE_MIGRATION_REPORT.md.

## Remaining limitations
KNOWN_LIMITATIONS.md: 7 × P1 (verifications + promotions decision + production migration rehearsal), 10 × P2, 4 × P3.

## Production configuration requirements
`NODE_ENV=production`, strong new `JWT_SECRET`, exact `CORS_ORIGINS`, `TRUST_PROXY`, `DATABASE_URL` (PgBouncer) + `DIRECT_URL`, PostgreSQL `timezone=UTC`, private S3 bucket (`S3_*`), `NEXT_PUBLIC_API_URL`/`INTERNAL_API_URL`, `NEXT_PUBLIC_SITE_URL`, Sentry DSNs, mobile `EXPO_PUBLIC_API_URL` (HTTPS). Optional: `IDEMPOTENCY_LEASE_MS`, `ACCOUNT_CHECK_TTL_MS`, `BOOTSTRAP_ORDER_DAYS`.

## Deployment instructions (summary)
1. Backup and restore drill. 2. Build images (`Dockerfile`, `Dockerfile.backend`, Node 22). 3. Rehearse `prisma migrate deploy` on a restored copy, run the drift check. 4. Production window: backup → `prisma migrate deploy` → `seedDocumentSeries.js --apply` → start API (waits for DB initialization; `/ready`) → start web. 5. Smoke: `/health`, `/ready`, login per role, one order/invoice/collection. Detailed guides: `docs/Deployment/PRODUCTION_DEPLOYMENT_GUIDE.md`, `docs/product-audit/M4_2_PRODUCTION_DEPLOYMENT_GUIDE.md`, `DOCKER_SETUP.md`.

## Backup and recovery
`npm run db:backup` (pg_dump, checksum manifest, password never on the command line), `scripts/restore-postgres.js`, `scripts/verify-restore.js`, `scripts/backup-uploads.js`; FK rollback `docs/product-audit/migration-drift/06_rollback_foreign_keys.sql`; full guide `docs/product-audit/M4_2_BACKUP_RESTORE_GUIDE.md`. Keep pre-release dumps and never overwrite earlier release evidence.

## Tasks that genuinely require external access or human authorization
- Push to GitHub `pritcool2003/Prifabvansales` (Claude had no push access; the repository is delivered as a git bundle and ZIP).
- Production secrets, credential rotation, HTTPS/DNS, S3, Sentry.
- Running the migration on real databases; orphan quarantine sign-off.
- EAS/Android signing, physical devices, printer models.
- Business decisions: promotions on documents; default credit limit for new customers; definition of `orders.total_amount` for reporting; role matrix sign-off.
- Production deployment and APK distribution (not performed; requires explicit authorization).
