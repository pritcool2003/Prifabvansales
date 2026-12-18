# AUTOMATED TEST REPORT (takeover, 2026-12-18)

Environment: Linux sandbox, Node 22.23, PostgreSQL 16.15 scratch cluster; each server test file runs in its own database cloned from a template built from all 19 migrations (`scripts/run-tests.js`). Prisma ran with the WebAssembly query compiler + node-postgres adapter (native engines not downloadable here; see PROJECT_TAKEOVER.md §7).

## Server suite (final, two consecutive full runs)
| Run | Files | Tests | Passed | Failed |
|---|---|---|---|---|
| Baseline (received code, harness fixed) | 55 | 770 | 722 | 48 (46 VS-PRICING-1 + 2 IPv6) |
| Final run 1 | 60 | 797 | 795 | 2 |
| Final run 2 | 60 | 797 | 795 | 2 |

The 2 failures in every run are `test-api.test.js` TI-01 and TI-05, which bind to the IPv6 address `::`; this sandbox has no IPv6 (`EAFNOSUPPORT`). They test the test harness itself, not the product, and passed in the previous Windows environment. CI on GitHub runners is expected to run them.

### New test files in this takeover
| File | Tests | Purpose |
|---|---|---|
| `e2e-business-journey.test.js` | 11 | Full business journey over the real API incl. replays, oversell, maker-checker refusals, final stock/money reconciliation |
| `security-authz-matrix.test.js` | 4 | 64 routes × 7 roles, own-record rule, bootstrap price scoping, deleted-account and role-change revocation |
| `idempotency-lease.test.js` | 5 | Stuck-key takeover, concurrency of takeovers, committed-write recovery |
| `takeover-customers-transfers.test.js` | 3 | Salesman customer restrictions/territory, retry-safe customers and van transfers |
| `takeover-products-plans.test.js` | 4 | Product API whitelist/stock rule/audit, beat-plan permissions, PO list |
Pre-existing but previously failing and now passing: `vs-pricing-1-order-price` (49), `vs-pricing-1-pricing-routes` (7).
Updated deliberately (behaviour intentionally changed, assertions not weakened): `numbering-closure`, `seed-series`, `storage`.

### Coverage by area (file names abbreviated)
Inventory & ledger: inventory, stock-concurrency, m441-wt-partial, m441-ob-align, m444-*, e2e. Finance: receivables, m441-pdc, m441-notes, m441-returns-credit, m441-collection-put, m443-*, vat, e2e. Numbering & concurrency: series-*, *-numbering*, numbering-closure, seed-series. Sales & pricing: vs-pricing-1-*, m3, m4, m41. Mobile logic (real mobile source in a VM harness): m442, m445a/b/s1/s2 (≈350 tests). Security: security-regression, security-authz-matrix, middleware-jwt, m445b-access-*. Platform: db-init, launch-safety, storage, soft-delete, idempotency-lease.

## Other checks
| Check | Result |
|---|---|
| `node --check server/index.js` | pass |
| Web typecheck (`tsc --noEmit`) | pass |
| Server typecheck (`tsc -p server/tsconfig.json`) and compile (`npm run build:server`) | pass |
| Mobile typecheck | pass |
| ESLint (`next lint`) | pass (warnings only: pre-existing `react-hooks/exhaustive-deps`) |
| Web production build (`next build`) | pass |
| Login page rendered from the production build in headless Chrome | pass (`#email`, `#password` present) |
| Smoke scripts `npm run test:smoke` (phase 1 field, 5, 6, 7) | pass |
| Mobile device-framework and ops-framework smoke | pass |
| Mobile Android JS bundle (`expo export`, Hermes) | pass |
| Migrations: fresh, re-run, upgrade with orphans, rollback/re-apply; drift check | pass (DATABASE_MIGRATION_REPORT.md) |
| Performance benchmarks | DONE (PERFORMANCE_REPORT_FINAL.md) |

## Not run / not passing here
- **Playwright browser suite (`e2e/*.spec.js`, 18 specs)**: could not complete in this sandbox. Playwright's own Chromium could not be downloaded; with the installed Chrome (`PW_CHANNEL=chrome`, added to the config) the harness's `next dev` server did not render the login form within the 30 s fill timeout on this 2-core machine. The same login page renders correctly from the production build (checked above). Re-run on a developer machine or CI: `TEST_ADMIN_URL=... npx playwright test`.
- Docker image builds (no Docker daemon), Android native build/APK (no SDK/EAS credentials), physical devices and printers.
- Native Prisma engine and `prisma migrate deploy/status` (CI does this on every push).
