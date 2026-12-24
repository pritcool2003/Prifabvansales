# MOBILE OFFLINE & SYNC REPORT (takeover, 2026-12-18)

## What exists (verified in code)
- Expo 54 / React Native app (`mobile-app/`), WatermelonDB on SQLite for native builds, account-stamped sync queue (`atomicQueue`, `queueOwnership`), sync engine with bounded retry/backoff, `clientRequestId` idempotency per operation, transient vs terminal conflict classification, session/account binding of every sync run, offline session persistence, statement cache keyed by account, offline document-number ranges, printing framework (`services/printing`, vendor-independent ESC/POS adapter, print queue), device and ops frameworks.
- Server side: `/api/sync/manifest`, `/bootstrap` (keyset-paged full pull, `since` incremental pull), `/push` (per-operation idempotent execution, stock conflicts parked for supervisors), server-authoritative prices, stock and balances.

## Changes in this takeover
| Change | Why |
|---|---|
| New Order sends `discount: 0` | The special price is already the unit price; the old discount charged the difference twice |
| (first handover; superseded by server-side promotions in `7670073`) Promotions were shown as "eligible, not deducted" | The server refuses field discounts and invoices at qty × price; the device document disagreed with the invoice |
| Deliveries status update uses PATCH | The API has no PUT for deliveries; the call always failed |
| Server: incremental pulls also carry deactivated special prices; full pulls only the salesman's customers' prices | Devices kept offering prices that were switched off, and received other customers' contract prices |
| Server: stale `IN_PROGRESS` idempotency keys are taken over after 5 min | A crash during a push blocked that queued operation forever |
| Server: retried order whose write had committed is replayed from the order row | No duplicate, no stuck item |

## Verified here (automated, no device)
| Check | Result |
|---|---|
| Mobile TypeScript typecheck | pass |
| Android JavaScript bundle (`npx expo export --platform android`, Hermes) | pass — 6.17 MB bundle |
| Device framework smoke / ops framework smoke | pass / pass |
| Sync-engine and session logic tests run by the server suite on the real mobile source in a VM harness (`m445a-*`, `m445b-*`, `m445s1-*`, `m445s2-*`) | ≈350 tests pass: account binding, logout during sync, restore, presence sync, request integration, transient vs terminal errors, idempotent replay |
| Server contracts used by the app (push replay, conflicts, collections, statements, pricing) | covered by `m445a-collection-sync-contract`, `vs-pricing-1-*`, `e2e-business-journey`, `idempotency-lease` |
| Duplicate protection | replayed push returns the stored result; stock and numbers unchanged (E2E step 6, perf write bench: 10/10 replays) |
| Oversell while offline | refused, parked as `STOCK_CONFLICT`, supervisor approve/reject (E2E step 11) |

## Not verified (requires hardware or credentials) — do not treat as working until done
- Real WatermelonDB/SQLite persistence and batch atomicity on Android, app restart/crash recovery with a non-empty queue, background sync timing, offline login, connectivity flapping.
- Bluetooth/ESC-POS printing on physical printers (paper width, code pages for Arabic, reconnect/retry, duplicate-print guard on a real device).
- Release build: `release:preflight` needs the generated `android/` project (`expo prebuild`) and EAS credentials; APK/AAB signing; HTTPS API URL.
- Execute `mobile-app/MOBILE_RELEASE_CHECKLIST.md` and `docs/archive/product-audit/M4_2_1_MOBILE_REGRESSION_MATRIX.md` §6 on at least two physical Android devices with the production-like API.

## Known mobile limitations
- Deleted (not deactivated) special prices stay on devices until a full re-sync; the server refuses them after the grace window, so the effect is a `PRICE_CHANGED` at sync (prefer deactivation; the web asks for confirmation and says so).
- Soft-deleted customers/products stay in a device cache until a full re-sync (accepted earlier, unchanged).
- Promotions: superseded by commit `7670073`. The server applies the same promotion rules as the device when the order syncs, and its invoice is final.
- Added 2026-12-19: a 30-second foreground sync loop (`foregroundSyncLoop.ts`), a biometric lock and 72-hour offline session (`appLockPolicy.ts`), and the Arabic UI. See SPEC_COVERAGE.md.
- Deliveries "add proof" calls an endpoint that does not exist (`POST /deliveries/:id/proof`); it reports an error, nothing is lost.
