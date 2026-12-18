# KNOWN LIMITATIONS AND OPEN ISSUES (takeover, 2026-12-18)

Classification: P0 release blocker / critical security or data integrity; P1 major functionality or a required verification not yet done; P2 moderate; P3 minor.
**No open P0 code defect is known.** The P1 items below are verification gaps or business decisions; they block a production release until closed.

## P1
| # | Item | What is needed |
|---|---|---|
| 1 | Mobile offline behaviour, background sync, crash/restart recovery and WatermelonDB persistence not tested on a physical device | Run `mobile-app/MOBILE_RELEASE_CHECKLIST.md` + M4_2_1 regression matrix §6 on ≥2 Android devices against a staging API |
| 2 | Bluetooth printing not tested on hardware | Printer UAT (`docs/UAT/` device/printer matrix) |
| 3 | Docker images not built after the Node 22 / Prisma-client changes (no Docker daemon here) | `docker compose build && docker compose up`, then `/health`, `/ready`, a login and one order |
| 4 | PgBouncer (transaction pooling) not tested with interactive transactions, `FOR UPDATE` and advisory locks | Run the server suite or the E2E file against the compose stack through PgBouncer |
| 5 | Playwright browser suite not completed here (dev-server timeout in the sandbox) | `npx playwright test` on a developer machine/CI |
| 6 | Promotions: the device shows eligible promotions but no discount is applied to documents (server refuses field discounts by design). Business must decide: apply promotions on the server (office approval or rule engine) or keep them informational | Business decision; then implement |
| 7 | Production database: run the new migration on a restored copy first; any FK left NOT VALID needs the orphan quarantine procedure | DATABASE_MIGRATION_REPORT.md checklist |

## P2
| # | Item |
|---|---|
| 8 | `orders.total_amount` is client-supplied and inconsistent (mobile sends VAT-inclusive, office pre-VAT); dashboards/analytics that sum it are approximate. Invoices, ledgers and receivables are computed from lines and are correct. Decide the definition, then recompute server-side and backfill |
| 9 | Credit limit 0 means "unlimited" (existing semantics); new customers created by salesmen get 0. Consider a default limit or approval for new customers |
| 10 | `GET /api/files/:filename` serves any stored file to any authenticated user (names are random; no ownership check) |
| 11 | Web navigation is not filtered by role; forbidden actions show the API's 403 |
| 12 | Mobile "Add delivery proof" calls `POST /deliveries/:id/proof`, which does not exist (error shown; nothing lost) |
| 13 | Deleted special-price rules are not propagated to devices (deactivation is; the UI recommends deactivation) |
| 14 | Route details cannot be edited (no API); multi-currency, route groups, free-form invoices and self-service profile are not implemented (screens say so) |
| 15 | Number reservations for PO, EXP, CUST (generate-code) and RT happen outside the document transaction: a failure leaves a gap, never a duplicate (accepted earlier) |
| 16 | PostgreSQL must run with `timezone = 'UTC'`; reports or scripts that write `now()` into `timestamp without time zone` would otherwise be shifted |
| 17 | `typescript`, `nodemon`, `concurrently` are runtime dependencies (larger image); cleanup deferred |

## P3
| # | Item |
|---|---|
| 18 | Account deletion/role change takes effect within `ACCOUNT_CHECK_TTL_MS` (default 10 s) for already-issued tokens |
| 19 | Pre-existing React hook dependency lint warnings |
| 20 | 13 unused `prisma/schema_*.prisma` fragment files (not read by Prisma) could confuse maintainers |
| 21 | Earlier documented: one unexplained intermittent failure in M4.3F (not seen in this takeover's runs) |

## Earlier non-goals still not implemented (unchanged)
Biometric/72-hour offline session, guaranteed 30-second background sync, mPOS SDK, voice ordering/on-device AI, full Arabic mobile UI, e-invoicing submission to a real authority (foundations only).
