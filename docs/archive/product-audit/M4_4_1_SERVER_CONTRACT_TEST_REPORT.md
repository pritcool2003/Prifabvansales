# M4.4.1 Server contract tests and financial/inventory integrity: report

Date: 2026-11-20. Scope: server contract tests only (approved decisions D1-D5). **No web or mobile screen was modified, no migration or schema change, no Git, no production access. The real `vansales` database was not connected to, read or modified.** M4.4.2 has not been started.

## 1. Environment and safety
| Item | Value |
|---|---|
| Test cluster | Docker `vansales-m43a-pg15` (PostgreSQL 15.18), published on `127.0.0.1:55436` only; template database `vansales_test_template`; one database per test file (`vansales_t_<run>_<n>`), created from the template and dropped afterwards |
| Runner | `scripts/run-tests.js --serial --log-dir=...` via a wrapper outside the repository; it refuses port 5432 and non-local hosts. Serial: one file at a time, never several files against one database |
| Real database | `vansales` (port 5433) never targeted: the wrapper sets only `TEST_ADMIN_URL` (port 55436) and removes `DATABASE_URL`/`DIRECT_URL` |
| Scratch credential | The earlier scratch password file no longer existed, so a **new random password was set on the scratch cluster only** (via the container's local socket). It is stored in `%TEMP%\m43g_pw.txt`, outside the repository, with its ACL restricted to the current user. It is not in this report, in any script, or in the evidence archive (scanned: no match) |
| Stray process | The first smoke run (started before the password was repaired) hung on an empty password for ~20 minutes; it was an orphan of mine, not part of any evidence, and was stopped. The evidence loop was a single serial loop; no duplicate loops were run |
| Dev server | The already-running `npm run dev` API (port 3001) was not restarted and still runs the pre-fix code until restarted |

## 2. Tests added: 6 files, 62 tests
| File | Tests | What it proves (key assertions) |
|---|---|---|
| `server/m441-returns-credit.test.js` | 13 | Return approval is financial only: a "Pending Approval" credit note, **no stock, balance unchanged (D5)**. Approving the note settles the invoice once: 105.00 -> 73.50 (not 42.00); replays 409; 6 concurrent approvals of return and of note: exactly one wins, one allocation. Surplus credit stays unapplied then moves once with the net balance unchanged. Application refusals (pending, over-applied, duplicate, foreign customer, invalid) leave the balance untouched; 10 concurrent applications against a 40.00 note: exactly 4 succeed. Cancelled/Rejected transitions and ledger consistency (Approved unapplied -> Cancelled restores; applied -> Cancelled refused; terminal states terminal). Role and invalid-status refusals. Return rejection. Inspection: buckets saleable/damaged/expired, rejected creates no stock, wrong totals refused, replays and 6 concurrent inspections post stock once, balance untouched, expired batch refused as saleable. Legacy `PUT/PATCH /api/returns` rules |
| `server/m441-wt-partial.test.js` | 11 | Dispatch to transit; partial receipt (status, shortage report); cumulative receipts post only deltas (4+3+3); replays and 8 concurrent receipts post once; empty body receives the remainder; **over-receipt 409 `OVER_RECEIPT` and atomic**; decrease and bad quantities refused; receipt before dispatch/after cancel/for wrong roles refused; **unknown item 400 `UNKNOWN_ITEM`**; resolution `RETURN_TO_SOURCE` and `WRITE_OFF` with conservation (every unit accounted for), role and reason rules, replay and concurrent resolutions refused |
| `server/m441-ob-align.test.js` | 9 | ALIGN: any maker may create/submit, **only ADMIN may post (403 `ADMIN_REQUIRED`)**; difference posting (increase, decrease, unchanged = no entry, new product) with previous/counted metadata; exactly-once approval (6 concurrent); **advisory-lock chain consistency over 5 rounds**; NEW_ONLY contrast (409 `OPENING_EXISTS`, nothing posted, stays SUBMITTED; posts full quantity on an empty warehouse; concurrent NEW_ONLY documents: one wins); maker-checker; reject/resubmit; DRAFT and invalid mode |
| `server/m441-pdc.test.js` | 14 | Capture (salesman, D3), validation, idempotent capture; no balance effect while in hand; due-date rule (409 `PDC_NOT_DUE`); role refusals; **full 5x4 transition matrix**; realization posts the receipt once (6 concurrent), plan clipped to what is outstanding; bounce before/after realization (receipt reversed once, one debit note), no-charge bounce; cancellation and re-registration; list/get scoping; post-dated cheque refused as a plain collection (`PDC_REQUIRED`) and the retired clear endpoint (410) |
| `server/m441-notes.test.js` | 8 | Credit/debit note creation and D5 for debit notes; debit approval/cancellation/NOTE_IN_USE; application of on-account receipts to debit notes (bounds, no partial allocation, net unchanged); status endpoint validation/roles; creation validation; **negative/zero/empty/non-numeric notes refused**; read contract (list, detail, print) |
| `server/m441-collection-put.test.js` | 7 | Accepted fields and audit before/after; `COLLECTION_IMMUTABLE` for amount/method; identity fields ignored; empty refNo never erases; **status/depositReference refused, reference intact**; **invalid date 400**; access rules and reversed collections |
Shared fixtures: `server/m441-helpers.js` (not a test file). Suite size: **28 files / 246 tests** (was 22 / 184).

### D5 outcome
The server already behaved as the policy requires: `getCustomerBalance` counts only `Approved` credit notes. No financial logic change was needed for D5. Approval auto-applies the credit to the original invoice; cancelling an Approved note that has allocations is refused (`NOTE_IN_USE`).

## 3. Defects found, original-code evidence and fixes
Each defect was demonstrated by a new test **failing on the original code** (logs archived in `D:\vsNG1\backups\m441-20261119\evidence\*-original-code-failure`) before the fix.
| # | Defect (before) | After | File |
|---|---|---|---|
| 1 | Warehouse receipt naming an unknown `itemId` returned 201 and flipped IN_TRANSIT to PARTIALLY_RECEIVED with nothing received (stamping receivedBy/At) | 400 `UNKNOWN_ITEM` (details: `itemIds`), thrown inside the transaction before any write | `server/services/inventoryService.js` (`receiveWarehouseTransfer`, +5 lines) |
| 2 | Credit and debit notes accepted empty, zero-value and **negative** lines (201); a non-numeric price answered 500. A negative credit note would increase the customer's debt | 400 for: no lines, non-finite values, quantity <= 0, negative price/VAT/line totals, total <= 0. Checked before the number is reserved, so no number is consumed and nothing is created | `server/services/noteService.js` (`createNote`, +9 lines) |
| 3 | `PUT /api/collections/:id`: `status` silently ignored (200); `depositReference` was copied into `refNo`, overwriting the cheque reference (evidence: `"CHQ-...-N33" -> "X"`); an invalid `collectedAt` answered 500 | 409 `COLLECTION_STATE_NOT_SUPPORTED` for `status`/`depositReference` (no change, no audit entry); 400 `INVALID_DATE` | `server/index.js` (route `PUT /api/collections/:id`, +10/-3 lines) |
Documented contract change (3): the mobile Verify/Deposit buttons (`CollectionsScreen.tsx`) now receive 409 and show "Failed to deposit collection" instead of corrupting the reference. The screen is intentionally unchanged until M4.4.2 (D1). Nothing else in `app`, `lib` or `mobile-app` uses `status`/`depositReference` on this route. Existing supported behaviour (refNo, ref_no, collectedAt, COLLECTION_IMMUTABLE, 404/403) is unchanged and tested.
Backups of the three originals: `D:\vsNG1\backups\m441-20261119\{inventoryService.js,noteService.js,index.js}.orig`.
Test-side corrections (not weakening): the credit-note status route returns no error `code`, so those assertions match the message (contract preserved); one ALIGN expectation was my arithmetic error (13, not 3).

### Fix review (diffs inspected, plus one ad-hoc run)
- **Receipt:** rejection happens before any stock/ledger/status write; the same request with a valid line plus an unknown one is rejected whole (stock 0, status IN_TRANSIT, receivedQty 0, no ledger rows); the valid request then works (partial 4, remainder received to RECEIVED); over-receipt still 409. Callers: web sends `{}` and the sync handler sends `items` possibly undefined: both unaffected.
- **Notes:** the only callers are `POST /api/credit-notes` and `POST /api/debit-notes`; the web add pages already send positive quantities. VAT unchanged (default 5%: 10.00 -> 10.50; explicit `vatAmount: 0` respected; multi-line 26.25). Rejected requests consume no document number (consecutive numbers verified for both families) and create no rows. Credit and debit note rules stay distinct (approval, auto-application, debit allocation untouched).
- **Collections PUT:** the new branch precedes any write; refNo/ref_no/collectedAt handling is unchanged; `depositReference` is no longer an alias.
- The ad-hoc review file (2 tests, passed) is archived outside the suite (`evidence\zz-adhoc-m441-review.test.js.txt`); it is deliberately **not** part of the 62 tests.

## 4. Repeatability (single serial loop, scratch cluster)
| Gate | Result |
|---|---|
| Each of the six new suites, 10 consecutive runs | **10 of 10** for every file (60 file-runs, 0 failures; each run 62/62 tests; 42-66 s per run) |
| Full isolated suite, 5 consecutive runs | **5 of 5**: 28 files, 246/246 tests each (179-202 s) |
| Failures / timeouts / retries / skipped tests | none (0 lines with failures; no retries; no skips) |
Log: `evidence\repeatability-runs.txt`. Earlier during development: individual failures were the three defect guards and two test mistakes described above; none was discarded silently.

## 5. Mutation checks (isolated copy `server_mut`, fresh copy per mutation)
Method: copy `server/` (excluding `node_modules`) to `server_mut`, apply one change, run the relevant test files with the same runner and scratch cluster, delete the copy. The working source was never edited; SHA-256 prefixes of all six touched source files were identical before and after. A **first pass was discarded**: a variable-name clash in my script (`$m` vs `$M`) stopped the restore step, making that pass cumulative, and mutation M4 had not applied; all mutations were then re-run from fresh copies (`evidence\mutation-first-pass-DISCARDED.txt` kept for the record).
| Mutation (behaviour changed) | Tests that failed |
|---|---|
| M1 unknown-item check removed (`inventoryService.js`) | wt-partial: DEFECT GUARD unknown line |
| M2 over-receipt check removed | wt-partial: over-receipt is refused ... atomic |
| M2b cumulative "cannot decrease" check removed | wt-partial: same test (it also covers decreases) |
| M3 OB advisory lock removed (`openingBalanceService.js`) | ob-align: advisory-lock chain consistency; NEW_ONLY concurrency (2 failures) |
| M4 D5: Pending Approval credit notes counted in `getCustomerBalance` (`receivables.js`) | returns-credit: D5 approval test, surplus/apply test, legacy return routes test; notes: creating a credit note (4 failures) |
| M5 collections PUT state/deposit guard removed and `depositReference` alias restored (`index.js`) | collection-put: DEFECT GUARD |
| M6 note total > 0 check removed (`noteService.js`) | notes: DEFECT GUARD |
Limits: each mutation was run once (M3 is concurrency-based and failed in that run; it is not claimed to fail on every run). The invalid-date branch was not separately mutated; its evidence is the original-code failure. Logs: `evidence\mutation-logs-*`, results `evidence\mutation-results.txt`.

## 6. Typechecks and other checks (what each is)
| Check | Kind | Result |
|---|---|---|
| `node --check server/index.js`; `tsc -p server/tsconfig.json --noEmit` | static | exit 0 / exit 0 |
| `npm run typecheck` (web) | static | exit 0 |
| `npm run typecheck:mobile` | static | exit 0 |
| `npm run lint` (`next lint`) | static | exit 0 (pre-existing warnings only; no web file changed) |
| Server integration/HTTP tests (real API process, scratch PostgreSQL) | automated | see section 4 |
| `npm run test:smoke`, `audit:prod`, `audit:mobile` (rest of `verify`) | - | **NOT RUN** (need running servers/network; not part of this gate) |
| Browser, emulator or physical device | - | **NOT RUN**. No UI behaviour is claimed |

## 7. Remaining limitations and deferred work
- The explicit `refNo` edit on a collection is still allowed (audited with before/after); a policy to freeze cheque references is not decided.
- A credit note may exceed its original invoice's total (the automatic application is clipped); no cap is enforced.
- Not covered: OB `ALIGN` for VAN kind; transfers with batches/expiry; PDC with settlements; credit-note allocation reversal; idempotency of `POST /api/customers` and `/api/van-transfers` (M4.3G finding B).
- Mutation coverage is the seven listed changes only.
- Mobile Verify/Deposit buttons now show an error until M4.4.2 removes them (decision D1). The running dev API must be restarted to pick up the fixes.
- No test runner for browser/mobile UI yet (D4 work comes later).

## 8. M4.3 production-gating list (still open, unchanged by M4.4.1)
Node 18 EOL Docker base image; Compose/PgBouncer untested; non-Windows hosts and arm64 untested; reconciliation FK `NOT VALID` and 84 missing FKs/schema drift; one unexplained earlier test failure (no recurrence in 15 full/affected-suite repetitions of this milestone, but not explained); carried over: `.env` permissions, old JWT secret elsewhere, demo accounts' default password, physical-device testing, HTTPS/signing, production secret manager, production-size backup drills. OB ALIGN, partial-receipt transfers and return approval/inspection/restock now have dedicated tests (item 5a is addressed at the server level; it remains open for UI and device level). Known limitations: non-transactional PO/EXP/CUST-generator/RT reservations; non-idempotent customer and van-transfer creation; manual customer-code collision blocks automatic creation.

## 9. Recommendation for M4.4.2
Proceed with the approved D1 collections integrity change: remove the mobile Verify/Deposit actions (no new deposit lifecycle), show the server's 409 where relevant, add a mobile typecheck and an emulator checklist item, and keep the server contract tests above as the regression net. Wait for your approval first.
