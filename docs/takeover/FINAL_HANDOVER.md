# FINAL HANDOVER — VanSales engineering takeover (updated 2026-12-24, competitor coverage)

## Recommendation
**NO-GO for production release today. GO for staging / client UAT and a controlled pilot preparation.**
Reason: no known P0 code defect remains and all automated evidence is green, and the stakeholder specification items 11–17 are now implemented except voice/AI (deferred, no specification) and an integrated mPOS SDK (needs an acquirer contract); see SPEC_COVERAGE.md. Production still needs verifications this environment cannot perform: physical devices for biometrics, offline use and printers; the Docker/PgBouncer stack; the browser suite; a production-size migration rehearsal; an e-invoicing ASP contract; and store accounts. These are P1 items in KNOWN_LIMITATIONS.md. Close them with PRODUCTION_RELEASE_CHECKLIST.md, then release.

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

## Added after the first handover (specification completion)
- Server-side promotions (line discounts, BOGO free goods) on invoices and the stock ledger.
- UAE e-invoicing in Peppol PINT AE, with an ASP transmission adapter.
- Arabic mobile UI with RTL.
- Biometric unlock with a 72-hour offline session.
- 30-second foreground sync.
- Bluetooth printer native transport.
- Card-terminal boundary.
- Store-build configuration.
Commits `7670073`, `4368925`, `491f127`, `e344a5a`, `a7c176f` and the documentation commit. Item-by-item status: SPEC_COVERAGE.md.

## Launch readiness group A "Recommended" items (2026-12-24)
- **Order totals**: the server now calculates them, VAT-inclusive and equal to the invoice grand total. Existing rows are fixed with `scripts/recalculate-order-totals.js` (dry run first, then a guarded apply).
- **File downloads**: limited to the uploader and back-office roles (`stored_files`).
- **Delivery proof**: `POST /api/deliveries/:id/proof` now exists, and the dialog works on Android.
- **Bug found and fixed while testing**: merchandising photo, return photo and shelf-analysis uploads had always failed with 400.

## Competitor coverage: Mirnah RoutePro, WINIT, UCS SalesWorx (2026-12-24)
Thirteen capabilities these products advertise were added, each with server tests and with web and phone screens where relevant:
- surveys and audits;
- customer assets (coolers, POSM) with service requests;
- customer and item targets with real achievement;
- suggested orders;
- supervisor approval codes that work offline;
- fake-GPS and geofence alerts, including offline visits;
- messaging and broadcasts;
- delivery e-signature;
- share of shelf and expiry checks;
- customer contacts and delivery windows;
- voucher collections;
- invoice PDF and email with SMS/WhatsApp delivery notices;
- a B2B customer ordering portal with templates and recurring orders.

The item-by-item matrix and the remaining gaps are in COMPETITOR_COVERAGE.md.

## Essential gaps round (2026-12-24)
Of the 12 items still open after the 16-module review, those listed by at least one of RoutePro, WINIT or SalesWorx were built: volume/slab and bundle pricing, return authorisation thresholds, unvisited-outlet alerts with skip reasons, planned vs actual route, target-progress and low-stock warnings, and an ERP import API. NFC tap-to-pay needs a payment provider. Details in COMPETITOR_COVERAGE.md.

## Licensed modules (2026-12-24)
Pre-sales, delivery, merchandising, surveys and assets, and the B2B portal can each be sold separately. A signed licence key per installation switches them on. The server enforces the switches; web and phone hide what is off. Setup and issuing: LICENSING.md. Until the vendor public key is added to `server/licensing/vendorPublicKey.js`, every module is on.

## UAE data rules and AI assistant (2026-12-24)
Privacy notices with recorded acceptance (web, phone, portal), GPS only during the working day, consent history, data requests with export and removal that keeps tax records, a retention schedule, a breach register, data-location warnings, an e-invoice archive export and stronger signature evidence. The AI shelf analysis no longer invents numbers; four AI features (shelf recognition, order from text, order from photo/PDF, cheque reading) run only with a licensed module, a configured provider and recorded PDPL facts, and every result is confirmed by a person. Details: PRIVACY_AND_AI.md.

## Refactored
Only where needed: product API (whitelist), customer-pricing router (validation/locking), journey-plan update (transaction), order checks (`pricingService`, `assertOrderCanSync`), idempotency service (lease), route guards (role groups, `methodRoles`).

## Tests performed and actual results
- Server suite (latest, 79 files): **906 / 908 passing**. Before the privacy and AI round: 894 / 896; before licensing: 883 / 885; before the essential-gaps round: 873 / 875; before competitor coverage: 836 / 838. Earlier on 2026-12-19: 827 / 829. The 2 failures need IPv6, which this sandbox lacks (test-harness tests TI-01/TI-05). Earlier runs were 795/797 twice. The baseline was 722/770, with 46 genuine failures.
- New since the first handover: promotions (9), PINT AE e-invoicing (5, mock ASP), mobile i18n (4), app lock and 72 h session (7), and sync loop/printer/payment terminal (7).
- Mobile typecheck passes, and the Android bundle exports (6.3 MB Hermes). A trial `expo prebuild -p android` passes; its manifest has the biometric and Bluetooth permissions and Arabic resources. `release:preflight` passes with 3 warnings: the placeholder API URL and the managed build.
- New: E2E business journey (11/11, 3 runs), authorization matrix, idempotency lease, customers/transfers, products/plans.
- Typechecks (web, server, mobile), lint, web production build, smoke scripts, mobile Android bundle: pass.
- Not completed: Playwright browser suite (sandbox dev-server timeout), Docker, device, printer. Details: AUTOMATED_TEST_REPORT.md.

## Performance (measured, 10k products / 5k customers / 40k orders / 100k ledger rows)
Common endpoints 8–37 ms p50; integrity check 121 ms; receivables reconciliation 48 ms; offline order push 23 ms sequential, 149 ms p50 with 10 concurrent; incremental sync 22 ms / 82 KB; full first-sync page 225 ms / 2.2 MB. Conditions and caveats: PERFORMANCE_REPORT_FINAL.md.

## Security improvements
Role guards on ≈60 routes (probe before/after in `docs/takeover/evidence/`), account revocation, scoped price sync, office-only beat plans, salesman customer restrictions, validated master-data writes, special-price writes audited. SECURITY_AUDIT_FINAL.md.

## Database migration status
28 migrations, all additive. The 10 new ones are `20261218100000_referential_integrity`, `20261218120000_promotion_rules`, `20261218130000_einvoicing_pint_ae`, `20261224100000_stored_files` and `20261224120000`–`20261224170000` (surveys/assets, target lines, approvals/alerts/messages, signature/shelf/contacts/voucher, notifications, B2B portal). The order totals backfill script is also included. Fresh install: 0 drift against `schema.prisma`. Upgrade with legacy orphans: succeeds, leaves only affected FKs NOT VALID. Rollback tested. The customer's own databases were not available and were not touched. DATABASE_MIGRATION_REPORT.md.

## Remaining limitations
KNOWN_LIMITATIONS.md has 10 P1 items (verifications, production migration rehearsal, e-invoicing ASP, store builds), 10 P2 items and 4 P3 items. Specification items not fully built are listed in SPEC_COVERAGE.md.

## Production configuration requirements
`NODE_ENV=production`, strong new `JWT_SECRET`, exact `CORS_ORIGINS`, `TRUST_PROXY`, `DATABASE_URL` (PgBouncer) + `DIRECT_URL`, PostgreSQL `timezone=UTC`, private S3 bucket (`S3_*`), `NEXT_PUBLIC_API_URL`/`INTERNAL_API_URL`, `NEXT_PUBLIC_SITE_URL`, Sentry DSNs, mobile `EXPO_PUBLIC_API_URL` (HTTPS). Optional: `IDEMPOTENCY_LEASE_MS`, `ACCOUNT_CHECK_TTL_MS`, `BOOTSTRAP_ORDER_DAYS`. Competitor-coverage features: `APPROVAL_CODE_SECRET` (falls back to JWT_SECRET; rotating it invalidates unused codes); `SMTP_HOST/PORT/SECURE/USER/PASS/FROM` (invoice email); `NOTIFY_SMS_URL/TOKEN`, `NOTIFY_WHATSAPP_URL/TOKEN` (delivery notices); `RECURRING_ORDERS_INTERVAL_MS` (default 1 h, `0` turns the scheduler off); `FIELD_WARNINGS_INTERVAL_MS` (automatic field warnings, default 1 h, `0` = off); `RETENTION_INTERVAL_MS` (privacy retention job, default 6 h, `0` = off); `AI_API_KEY`, `AI_MODEL`, `AI_TIMEOUT_MS` (AI provider). The Next.js web server also needs `JWT_SECRET`, the same value as the API, for its route middleware. E-invoicing: `EINVOICE_ASP_MODE` (`none`|`http`), `EINVOICE_ASP_URL`, `EINVOICE_ASP_TOKEN`, `EINVOICE_ASP_TIMEOUT_MS`; company TRN and emirate are set in Settings → Company.

## Deployment instructions (summary)
1. Backup and restore drill. 2. Build images (`Dockerfile`, `Dockerfile.backend`, Node 22). 3. Rehearse `prisma migrate deploy` on a restored copy, run the drift check. 4. Production window: backup → `prisma migrate deploy` → `seedDocumentSeries.js --apply` → start API (waits for DB initialization; `/ready`) → start web. 5. Smoke: `/health`, `/ready`, login per role, one order/invoice/collection. Detailed guides: `docs/Deployment/PRODUCTION_DEPLOYMENT_GUIDE.md`, `docs/product-audit/M4_2_PRODUCTION_DEPLOYMENT_GUIDE.md`, `DOCKER_SETUP.md`.

## Backup and recovery
`npm run db:backup` (pg_dump, checksum manifest, password never on the command line), `scripts/restore-postgres.js`, `scripts/verify-restore.js`, `scripts/backup-uploads.js`; FK rollback `docs/product-audit/migration-drift/06_rollback_foreign_keys.sql`; full guide `docs/product-audit/M4_2_BACKUP_RESTORE_GUIDE.md`. Keep pre-release dumps and never overwrite earlier release evidence.

## Tasks that genuinely require external access or human authorization
- Source is in GitHub `pritcool2003/Prifabvansales`, branch `main`, and all commits are pushed.
- The stakeholder PDF was never supplied. Coverage is measured against the repository's own spec-gap list; supply the PDF to check for further items.
- Production secrets, credential rotation, HTTPS/DNS, S3, Sentry.
- Running the migration on real databases; orphan quarantine sign-off.
- EAS project, Apple/Google developer accounts, signing, store submission; physical devices, biometrics, printer models.
- An accredited e-invoicing ASP contract; an acquirer contract for an integrated mPOS SDK.
- Business decisions: confirm the active promotion rules; voice/AI assistant scope; default credit limit for new customers; definition of `orders.total_amount` for reporting; role matrix sign-off.
- Production deployment and APK distribution (not performed; requires explicit authorization).
