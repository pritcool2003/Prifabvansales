# M4.4.5A Report: contract and offline-safety tests for mobile collections

Date: 2026-11-20. Scope: **tests only.** No application code, schema, migration, mobile screen, sync engine or API behaviour was changed. M4.4.5B was **not started**; it waits for your review of this report.

## 1. Result
- 2 new test files, **42 tests, all passing**: `server/m445a-collection-sync-contract.test.js` (31, real API on scratch databases) and `server/m445a-mobile-collection-guards.test.js` (11, static, no database).
- Reliability: affected files **10 of 10** (6 files, 86 tests each), full isolated server suite **5 of 5** (35 files, 331 tests each), mobile and server typechecks exit 0. Frozen test files and `tsconfig.json` unchanged after the loop; application files hash-identical before and after.
- The tests exposed **no data-corrupting defect**. They pinned down one mobile defect (D-A1), two low-risk server observations (D-A2, D-A3) and four contract facts B/C must respect (section 8).
- First run of the new server file failed 2 of 30 for **wrong assumptions in my tests** (receipt number format, response types on replay); corrected in the tests only and preserved (section 6).

## 2. Files
Created: `server/m445a-collection-sync-contract.test.js`, `server/m445a-mobile-collection-guards.test.js`, this report.
Modified (documentation only, backups in `D:\vsNG1\backups\m445a-20261120\before\`): `docs/product-audit/TESTING_STRATEGY.md`, `docs/product-audit/DEVELOPMENT_CHANGELOG.md`.
Not modified (hash comparison before and after, `evidence\app-code-hashes-before.txt`): `server/services/collectionService.js`, `server/routes/sync.js`, `server/services/idempotencyService.js`, `mobile-app/src/services/api.ts`, `mobile-app/src/services/syncEngine.ts`, `mobile-app/src/screens/collections/*`, the four existing collection/PDC test files, `tsconfig.json`.

## 3. Tests added
### `server/m445a-collection-sync-contract.test.js` (real API through `/api/sync/push`, scratch DB, asserts database rows)
| Test | What it proves (database effects unless stated) |
|---|---|
| S0 negative control | the "nothing changed" snapshot really detects a created receipt, a status change, a balance change and an audit row |
| S1 multi-invoice receipt | 2 collection rows (100 + 50), receipt number and `-2` suffix, key only on first line, invoices PAID / PARTIALLY_PAID / OPEN, balance 60, one audit row with allocations, 2 outbox events; response mapping (`resource.id` = first line, `receipt.{allocations,onAccount,lines}`, no `status` field) |
| S2 partial + `allow_on_account` | invoice row 30 and on-account row 50 (null invoice), balance invoice 70 / unapplied 50 / net 20 |
| S3 partial without `allow_on_account` | 409 `UNALLOCATED_REMAINDER`; no row, status, balance or audit change; same key re-executes and fails the same way |
| S4 auto_allocate | FIFO by invoice date, three rows (100, 60, on-account 10), both invoices PAID, net -10 |
| S5 pure on-account | one row with null invoice, invoice untouched, balance 100 / 75 / 25, no `outstandingBalance` in the response |
| S6 x16 rejections | over-outstanding allocation; allocations above receipt; duplicate invoice; zero and negative allocation; zero amount; missing customer; unknown invoice; other customer's invoice; other salesman's invoice; valid + invalid line (whole receipt refused); invalid method; CHEQUE dated +3 days (`PDC_REQUIRED`); unknown customer; customer outside territory; legacy single above outstanding. Each: exact status and code, **no row, no status change, no balance change, no audit** |
| S7 settled / duplicate reference | 409 `INVOICE_ALREADY_SETTLED`, 409 `DUPLICATE_PAYMENT`; only the two accepted receipts exist |
| S8 precision | duplicate invoice refused even when the sum is exact; 0.10 + 0.20 split accepted and sums exactly; server rounds 10.005 to 10.01 |
| S9 replay x3 | no new row, no receipt number consumed (next receipt is exactly +1), no audit, no outbox event, no status or balance change; stored response returned (values equal) |
| S10 same key via `POST /api/collections` | replays the push result: same id and receipt number, nothing created |
| S11 mobile single-invoice request | request exactly as `api.ts` builds it: created once, replayed safely, `outstandingBalance` returned; a regenerated `deviceTimestamp` is a different payload (409 `IDEMPOTENCY_KEY_REUSED`) |
| S12 same key, different payload | amount, split, method, reference each change: 409 `IDEMPOTENCY_KEY_REUSED`, nothing changes |
| S13 same key, other user (characterisation) | no second financial record (see D-A2) |
| S14 key left IN_PROGRESS | 409 `IDEMPOTENCY_IN_PROGRESS` on three retries and on a direct POST; record stays IN_PROGRESS; nothing created |
| S15 key whose record is FAILED | executes again with the same key, one receipt, record becomes COMPLETED, next replay is a replay |

### `server/m445a-mobile-collection-guards.test.js` (static, reads `mobile-app/src`; executes the real classifier code)
| Test | What it proves |
|---|---|
| BASELINE queued payload | the queued payload keys are exactly the single-invoice contract; no allocations, `allow_on_account`, `auto_allocate` (changes in C) |
| BASELINE creation screen | sends one invoice, customer, amount; both required; `Number(amount)` with no precision or outstanding check; free-text invoice id accepted (changes in B/C) |
| idempotency key created once | one `createClientRequestId('collections')`, stored with the queued payload, reused by every retry, `retries: 0` on the push |
| sync processing facts | only pending and failed are retried; conflicts never get a retry time and are not picked up; the operation's HTTP status is kept on the error |
| BASELINE reconciliation | local update reads only `id`, `receiptNo`, `status` (missing status becomes SYNCED); allocations, lines and `onAccount` ignored (changes in C) |
| classification today | classifier methods extracted from `syncEngine.ts` and executed: 400/404/409/422 and known codes are terminal; 5xx and network errors retried |
| BASELINE D-A1 | `IDEMPOTENCY_IN_PROGRESS` (409) is terminal today (changes in B; the test must be flipped in B) |
| no PDC lifecycle from mobile | no deposit, realize, bounce, cancel or `collections/pdc` call anywhere; no screen captures a PDC (D3) |
| BASELINE PDC helper | the only PDC code is the unused `registerPDC` in `api.ts` (legacy endpoint, no key) (changes in D) |
| BASELINE PDC sync | no PDC sync entity and no local PDC table (changes in D) |
| M4.4.2 protections | no Verify/Deposit handlers or buttons, no write to `/collections/<id>` from any mobile file |

## 4. Isolation evidence (databases)
- **Runner**: `scripts/run-tests.js --serial` creates one **new database per test file** from the template, named `vansales_t_<runid>_<n>`, and drops it afterwards. It refuses port 5432 and any non-local host. Target cluster: the scratch Docker container `vansales-m43a-pg15` (`127.0.0.1:55436`), separate from the other PostgreSQL container on port 5433. `TEST_ADMIN_URL` pointed only at the scratch cluster; `DATABASE_URL` and `DIRECT_URL` were removed from the environment before every run.
- **In the test itself**: `test.before` asserts the connected database name matches `^vansales_t_`, the port is not 5432 and the host is local. If it failed, every test in the file would fail; all 31 passed in each of 16 runs.
- **After the runs**: databases on the scratch cluster (`evidence\scratch-cluster-databases-after.txt`): `postgres`, `vansales_deploycheck`, `vansales_rehearsal`, `vansales_test_template`. No `vansales_t_*` leftovers. The two named `vansales_*` databases already existed; I did not use them. The listing connected to the scratch cluster's `postgres` database only (as the runner does).
- **Not used or touched**: the real `vansales` database, the M4.4.1 scratch database, production, any credential file other than the existing scratch password file read by the runner scripts. No migration or seed ran (the template was reused).
- One probe (below, D-A2) ran in the same per-file scratch mechanism from a throw-away file outside the repository.

## 5. Test outcomes (raw)
Runner outputs for every run are in `D:\vsNG1\backups\m445a-20261120\evidence\reliability\` (`output-*.txt`, `summary-verify.txt`, `summary-loop.txt`).
| Gate | Result |
|---|---|
| Runner self-check (`summary-verify.txt`) | each of 6 files OK (31, 11, 9, 7, 14, 14); all six together OK (86); negative control detected a wrong count (86 != 87); typed full-suite check OK |
| Affected files, 10 consecutive runs | 10 of 10 pass, `tests=86 pass=86 fail=0`, exit 0 each (10:14 to 10:23) |
| Full isolated server suite, 5 consecutive runs | 5 of 5 pass, `35 files, tests=331 pass=331 fail=0`, exit 0 each (10:23 to 10:44) |
| Mobile typecheck, server typecheck | exit 0, exit 0 |
| Frozen test files after the loop | 0 differences; `tsconfig.json` sha unchanged (`29ca81d6fb83a312`) |
| Lint, web typecheck, browser suite | not run: no web code changed in A |

Replay confirmation: S9 (and S10, S11, S15) show repeated pushes create **no additional collection rows, receipt numbers, audit rows, outbox events, invoice status changes or balance changes**; only the stored response is returned. Existing M4.4.2 protections: `m442-mobile-collections.test.js` (9) and `m441-collection-put.test.js` (7) stayed green in all 15 runs, and the new guard file repeats the Verify/Deposit and `/collections/<id>` checks.

## 6. Failed attempts (preserved)
First run of the server contract file, `evidence\m445a-collection-sync-contract.test.js.mwohron9.log`: **2 of 30 failed**, both wrong test assumptions, no application defect: (a) S1 expected receipt numbers like `RC-000012`; the real format is `RC-25-00009` (prefix, year, number); (b) S9 compared a first response with its replay by raw equality, but the first response carries Decimal values as strings and the replay (read back from the JSON column) as numbers. Corrected in the tests only (format regex; value comparison plus an explicit characterisation of the type difference). Counts were restarted: the frozen reliability loop above ran only on the corrected files. One earlier static run failed 2 tests because my key-extraction regex missed shorthand properties; fixed in the test.

## 7. Items not verified
Emulator or device behaviour; the mobile UI; the retry timing of the sync engine at runtime (only its classifier code is executed, the queue is not); mutation testing of the server (changing application code was not permitted, so the tests were not shown failing against a deliberately broken server; only S0 proves the snapshot detector); web typecheck, lint and browser suites (no web change).

## 8. Discovered defects and observations, with proposed milestone
| ID | Finding | Evidence | Severity | Proposed |
|---|---|---|---|---|
| D-A1 | `IDEMPOTENCY_IN_PROGRESS` (409) is a terminal `conflict` in the mobile sync engine, never retried | static guard BASELINE D-A1 (executes the real classifier) | medium | **B** (already approved scope) |
| D-A2 | The same key sent by a **different user** passes the per-user idempotency record and then hits `Collection.clientRequestId` global uniqueness: HTTP 500, `code: P2002`, a raw Prisma message. Nothing duplicated (probe: first synced, second failed 500, 1 collection row). Unreachable with random mobile keys | S13 plus probe `evidence\probe\` | low | later hardening, report only |
| D-A3 | A key left `IN_PROGRESS` (for example by a crash) is never cleared by the server; every retry returns 409 forever | S14 | low-medium (likelihood not verified) | decision: with D-A1 the mobile retries until exhausted; a server-side expiry is a separate server change, not scheduled |
| F-A4 | Replay returns Decimal fields as numbers; the first response returns strings | S9 | info | B/C must coerce with `Number()`; never compare raw responses |
| F-A5 | The server silently rounds a 3-decimal amount (10.005 becomes 10.01) | S8 | info | **B**: the client must reject more than 2 decimals, not round |
| F-A6 | A multi-line receipt's response describes the first line only (`id`, `amount`, `invoiceId`, `outstandingBalance`); totals are in `receipt` | S1, S2 | info | **C** reconciliation |
| F-A7 | "Exceeds outstanding" is returned with the code `DUPLICATE_PAYMENT`, and the mobile conflict text for it says "already settled or reference exists" | S6 | low | **B** messages (server code unchanged) |
No financial-integrity defect was found in the paths covered: no duplicate record, no over-allocation, no partial application of a rejected receipt.

## 9. Expected test design for M4.4.5C (not added; documentation only)
Salesman on-account visibility (decision 1): in a scratch DB, a salesman pushes a pure on-account receipt for a customer in their territory; assert that `GET /api/collections`, `GET /api/collections/:id`, `GET /api/mobile/collections` and the mobile dashboard collection total include it, that a salesman of another territory and a salesman who did not receive it do not see it, that an accountant sees it, and that no invoice or customer balance changes. Today this is expected to **fail** (the filter goes through `invoice.order.salesmanId`), which is why it is not added to A.

## 10. Safety confirmations
No Git command. No production access. The real `vansales` database and the M4.4.1 scratch database were not used. Only per-file scratch databases on the scratch cluster were used. No schema or migration change. No application source changed (hash comparison). M4.1 to M4.4.4 untouched. D1 to D5 and the M4.3 production-gating list unchanged.

## 11. Stop
M4.4.5A is complete. Waiting for your review before any M4.4.5B work.
