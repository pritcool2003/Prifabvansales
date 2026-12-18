# M4.2 Release readiness report

Date: 2026-11-07. Scope: release validation and operational readiness. M5 was not started. No Git was initialised. Backups were taken before changes (`D:\vsNG1\backups\m42-*`, `m42-hand-fixes-*`). Only scratch databases were used (`vansales_test`, `_browser`, `_perf`, `_driftcopy`, `_driftbase`, `_restore_test`, `_restore_perf`); the user's local database and any production database were not touched. No drift SQL was applied outside the isolated copy. No production keys or secrets were created; the build used an external **test** key. Cleartext is not enabled in any distributable build. No claim of physical-device testing is made: **none was possible**.

## 1. Release decision
**Ready after specified conditions. Not ready for a pilot today.**

None of the conditions below is met yet. The controlled pilot may start when conditions 1-6 are closed; 7-10 can follow during the pilot.

1. **Physical ARM64 device validation** (checklist in `M4_2_ANDROID_TEST_MATRIX.md` section 2) on at least two devices. Not done: no device.
2. **Re-verify defect D1 on a rebuilt app.** A hand test found that orders created on the phone from a synced customer would be rejected by the server (`CUSTOMER_NOT_FOUND`), because the screen sent the local database id. The code is fixed and type-checked, with a regression test, but the fixed app has not been run. Until it is, assume the order workflow does not work on a phone.
3. **Hand-run the remaining priority workflows** (Collections, Returns, Van Unload, Stock Count, End-of-Day, image upload) on the emulator and then on devices. The D1 discovery shows that automated API tests alone do not catch screen-level mistakes.
4. **Production HTTPS API**: domain, certificate, reverse proxy (`M4_2_PRODUCTION_DEPLOYMENT_GUIDE.md`), `TRUST_PROXY`, CORS allowlist, then build with the real `EXPO_PUBLIC_API_URL`. Needs your approval and infrastructure; nothing was deployed and no DNS was changed.
5. **Production signing**: Play App Signing enrolment, upload keystore created by the owner and stored outside the project (the build refuses to run without it).
6. **Database safety**: scheduled backups plus off-site copy and the restore drill on production-size data; decision on WAL archiving / point-in-time recovery (a nightly dump alone can lose a day of orders).
7. **Bluetooth printing**: spike with real printers (recommendation in `BLUETOOTH_PRINTING_PROPOSAL.md` section 10). Printing is not implemented.
8. **Migration drift**: approval of the plan in `M4_2_MIGRATION_DRIFT_ASSESSMENT.md`; read-only orphan check on the real database first.
9. Fix the `deletePendingReconciliation` orphan-row bug (needs your approval).
10. Open low/medium findings D2, D3, D5.

## 2. Classification of every item
Columns: I = Implemented, A = Automated-tested, B = Browser-tested, E = Emulator-tested, P = Physical-device-tested, C = Production-configured, R = Production-ready. "Blocked" explains the reason.

| Item | I | A | B | E | P | C | R | Notes / Blocked by |
|---|---|---|---|---|---|---|---|---|
| WS1 ARM64 release build procedure (`release-android.js`, preflight) | yes | yes (negative tests) | n/a | n/a (arm64 cannot run on x86_64) | **no** | no | no | Blocked: no device, no production keystore |
| Signing fails closed; no debug signing | yes | yes | n/a | yes | no | no | no | Blocked: production key not created (by design) |
| HTTPS enforced; cleartext off; backup off; no dev URL in bundle | yes | yes (manifest + bundle inspected) | n/a | partly | no | no | no | Blocked: no HTTPS endpoint |
| WS2 reverse proxy / TLS / HSTS / CORS / `TRUST_PROXY` | yes (code + config examples) | yes (CORS allowlist, HSTS header, proxy-aware rate limiting on throwaway instances) | n/a | n/a | n/a | **no** | no | Blocked: not deployed, approval needed. Existing `docker-compose.yml` publishes DB/pgbouncer/backend ports on all interfaces and uses EOL `node:18`; fixes are listed, not applied |
| WS3 New Order (screens, totals, VAT, projected balance) | yes | yes | yes (web) | **yes, up to local save** | no | no | no | D1 prevents sync; fixed, not re-verified |
| WS3 Collections / Returns / Van Unload / Stock Count / End-of-Day | yes | yes | yes | **no hand test** | no | no | no | See matrix |
| WS3 Image upload | yes | yes (storage) | n/a | no | no | no | no | |
| WS3 Pending stock-conflict banner | yes | yes (service) | **no** | n/a | n/a | n/a | no | No pending conflict was created in the browser this milestone |
| WS3 Sync Center / conflict handling | yes | yes | n/a | yes | no | n/a | no | D3, D5 |
| WS4 Bluetooth printing | **no** (proposal only) | no | no | no | no | no | no | Library recommended, not installed; needs real printers |
| WS5 Concurrency / performance | yes (fixes) | **yes** (scenarios S1-S10) | n/a | n/a | n/a | n/a | server logic: yes | Section 3 |
| WS6 Backup / restore | yes | **yes** (real restore, 443,986 rows) | n/a | n/a | n/a | no | no | Blocked: schedule, off-site, WAL not provisioned |
| WS7 Migration drift | assessment | scratch only | n/a | n/a | n/a | no | no | Blocked: awaiting approval |
| Defect D1 fix | yes | regression test (source-level) | n/a | **not re-run** | no | n/a | no | |

## 3. WS5 results (scratch performance database: 10,776 products, 5.3k customers, 40k+ orders/invoices, 100k+ ledger rows; API on one Node process on a development PC, so figures are relative, not capacity promises)
| Scenario | Result |
|---|---|
| S1 GRN posting, 200 requests, 40 workers | p50 455 ms, p95 785, p99 975; 74 req/s; 0 errors; stock exactly +200 |
| S2 duplicate request id, 100 posts | exactly 1 GRN. **Bug found and fixed**: 8 of 100 returned HTTP 500 (lost unique-key race); now the existing GRN is returned |
| S3 order creation, 30 workers, 30 s | 5,492 orders, 0 errors, p50 154.5 ms, p95 231, p99 302; 182 req/s |
| S4 allocation race (80 orders, 25 units) | exactly 25 approved, reserved 50/50, no oversell |
| S5 transfer approval race | **Bug found and fixed**: 9 approvals accepted against stock for 6 (source row now locked); after fix exactly 6 approved, 6 dispatched |
| S6 offline sync replay, 10 devices x 20 orders replayed | exactly 20 orders (idempotent) |
| S7a 50 concurrent collections on one 100-AED invoice | 10 succeed, 40 rejected `DUPLICATE_PAYMENT`, never above the invoice total |
| S7b 100 collections, 30 workers | p50 407 ms, p95 764, p99 1065; 57.7 req/s |
| S8 customers walk p50 13.6 ms; products p50 39.5 ms; salesman bootstrap 22 pages p50 45 ms (single device); 10 devices in parallel p50 207, p95 283, p99 409 ms | **Fix**: first bootstrap now limited to the last 90 days of orders (`BOOTSTRAP_ORDER_DAYS`) |
| S9 statement of a 600-invoice customer p50 477 ms, p95 724, p99 878; ordinary customers p50 47.6 ms, p95 57, p99 64 | correct totals (600 invoices, 63,000) |
| S10 inventory integrity p50 515 ms, p95 639 (4 workers); receivables reconciliation p50 130 ms, p95 154 | |
Not measured: multi-process/multi-host API behind a load balancer, database on separate hardware, real mobile networks, a database over ten times larger.

## 4. Changes made in M4.2
- Mobile: `apiSecurity.ts` (no empty or http URL in release), `app.json` cleartext off (a prebuild would have switched it on), `eas.json` without LAN URL, rewritten `release-preflight.js`, new `release-android.js`, **D1 fix in `CreateOrderScreen.tsx`**.
- Server: `TRUST_PROXY`; GRN duplicate race wrapper; transfer-approval row lock; 90-day order window on first sync; concurrency suite `scripts/m42-concurrency.js`.
- Operations: hardened `backup-postgres.js` (the old one failed on every Prisma URL and exposed the password in the process list), new `restore-postgres.js`, `verify-restore.js`, `backup-uploads.js`.
- Tests: new regression test for D1 (`security-regression.test.js`).
- Documents: this report, the Android test matrix, deployment guide, backup/restore guide, migration drift assessment, Bluetooth update.

## 5. Final verification (this session)
| Check | Result |
|---|---|
| Server automated tests, 13 files, run serially (`node --test --test-concurrency=1 server/*.test.js`) | **101 / 101 pass** |
| Same suite run in parallel against one database | 3 failures in `m41.test.js` (`INSUFFICIENT_STOCK`), caused by files sharing one scratch database; pass when serial. Known test-isolation limitation, not a product defect |
| Web TypeScript check | clean |
| Mobile TypeScript check | clean |
| Mobile release preflight (`--no-signing`) | passed, 19 checks, 3 warnings (placeholder URLs in `eas.json`, by design) |
| Environment | API restored to port 3001 on `vansales_test`; performance API on 3002 stopped; no `src/release` overlay left |

## 6. Residual risks and honest limits
- Everything on a phone is **emulator or automated** evidence only. The only hand-tapped workflow found a blocking bug within minutes; expect more until each screen is exercised by hand on a device.
- The ARM64 build was produced and inspected but has never been run anywhere.
- The test key signing the built APK is not a release key.
- Restore was proven at 8.8 MB / 0.44 million rows, not production size.
- `Collections`, `Returns` and similar screens take their customer from invoice records (server ids), so they are less likely to share D1, but this is reasoning, not a test.
- Drift SQL, destructive items and the orphan-row code fix are waiting for your approval.

## 7. Approvals and decisions requested
1. Accept or reject this report and the decision "Ready after specified conditions". M5 will not start until you accept it.
2. Approve rebuilding the test APK with the D1 fix and a hand test of the remaining six workflows on the emulator.
3. Provide a physical ARM64 device (or confirm a testing partner) and the Bluetooth printer models.
4. Approve infrastructure work (domain, TLS, reverse proxy, backups) and the migration drift plan.
