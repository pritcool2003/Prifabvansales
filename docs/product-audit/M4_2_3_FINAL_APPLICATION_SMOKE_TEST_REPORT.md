# M4.2.3 Final application smoke test against `vansales`

Date: 2026-11-19. Supersedes the earlier BLOCKED report (`M4_2_3_APPLICATION_SMOKE_TEST_REPORT.md`): the missing-column (`P2022`) blocker is gone because the six pending migrations were applied in M4.3B.
**Result: 29 PASS, 2 BLOCKED (by design), 0 FAIL, 0 NOT TESTED among the planned checks.** No application code was changed, no migration was applied or resolved, `prisma db push` and `VALIDATE CONSTRAINT` were not run, no pre-existing reconciliation or settlement existed, no Git. Approval of the settlement was deliberately **not** performed (section 6).

## 1. Target and launch verification (before any test request)
| Item | Evidence |
|---|---|
| Database | Docker `vansales-db` (`postgres:15-alpine`, healthy), host port 5433, database `vansales`, PostgreSQL 15.18, system identifier 7668999167304208418 (the SQL verification session asserted these before every run and was read-only: `transaction_read_only = on`) |
| Migrations | 18 total, 18 finished, 0 rolled back; `prisma migrate status` (explicit URLs, `.env`-free workspace, Prisma printed `vansales` at `localhost:5433`): "Database schema is up to date!" |
| FK | `stock_reconciliation_items_reconciliation_id_fkey`, `ON DELETE CASCADE ON UPDATE CASCADE`, `NOT VALID` (before, during and after) |
| Starting state | 0 reconciliations (0 pending), 0 items, 0 settlements, 0 ledger rows, 2 van-stock rows (96 units), 0 orders, 7 users, 6 audit rows, 5 refresh tokens, document series `SET-25-` next number 1; 0 outside sessions; 0 ungranted locks. Nothing pre-existing could interfere |
| Launch | `npm run server` (the documented script, which runs `cd server && node index.js`), via a launcher that asserted `DATABASE_URL = DIRECT_URL = localhost:5433/vansales` and `PORT=3199`, with the real `JWT_SECRET` loaded from the DPAPI store (never printed). Process tree of the listener (PID 4544): `node index.js` <- `cmd /c cd server && node index.js` <- `npm run server`. **Not launched from the repository root.** The `preserver` hook (`clean-server-build.js`) ran and deleted nothing (0 "Cleaned compiled artifact" lines; no `.ts` file has a same-named `.js` beside it) |
| API's database target | from the database side: 1 outside session on `vansales` (client address 172.18.0.1, the Docker host) once the API was up; startup changed no row (comparison with the baseline: nothing changed); and the first API calls produced audit rows in `vansales` (LOGIN rows) that were read back through the independent SQL session |
| Existing processes | ports 3000 (PID 31220) and 3001 (PID 30488) never touched; port 3199 free before and after; PostgreSQL 18 on 5432 untouched |
| Credentials | The admin session used the existing demo admin `admin@vansales.ae` with the default demo password documented in the project's own seed script `scripts/ensure-demo-users.js` (no override in `.env`). No existing user's password or data was changed. All test records belong to two **disposable salesmen created through the admin API** (`POST /api/users`) |
| Identification | run tag `M423SMOKE20261119150939`; disposable users `m423smoke20261119150939-a@example.test` (A) and `-b@example.test` (B); test business date 2025-01-02 (far in the past so the one-settlement-per-salesman-and-date rule can never block real work) |
Before the first request I also took a row-hash snapshot of all 88 tables (55 rows) so that "no pre-existing data was modified" can be proven row by row (section 5).

## 2. Phase 2: application smoke test (HTTP API, database read independently)
Salesman A owns the direct reconciliation; salesman B owns the settlement. Product ids used (read only): `c9b0ee7a-7274-4d6e-8a0c-4e35db346d61`, `ec46002e-8b7f-46fc-bdde-07175ff8113a`.
| ID | Check | Result | HTTP response and database evidence |
|---|---|---|---|
| T01 | admin login | **PASS** | HTTP 200, role ADMIN |
| T00 | create two disposable SALESMAN users via `POST /api/users` | **PASS** | HTTP 201 each: A `0799cf23-3f75-4f6a-ba08-cfbba7ebcdfe`, B `d08c4d82-b1b6-4ed9-96d0-a20a802870cc` |
| T02 | salesman login (A and B) | **PASS** | HTTP 200 / 200, role SALESMAN |
| T03 | create a pending reconciliation with exactly two valid items | **PASS** | HTTP 201, id `6c52361f-0f80-4dd1-84cd-bc1f35d8384f`, `REC-20250101-6OLHS`, status PENDING, 2 items in the response |
| T04 | independent DB query: exactly two item rows | **PASS** | 2 rows: product `c9b0ee7a...` physical 3 / variance 3; product `ec46002e...` physical 5 / variance 5; parent PENDING, owned by A |
| T05 | retrieve through the API; both items returned; API count = DB count | **PASS** | `GET /api/stock-ledger/reconciliations?salesman_id=A`: HTTP 200, found, 2 items |
| T06 | second pending reconciliation for the same salesman refused | **PASS** | HTTP 409 `{"code":"RECONCILIATION_PENDING","details":{"reconciliationId":"6c52361f..."}}`; still exactly 1 reconciliation for A |
| T06b | empty item list refused | **PASS** | HTTP 400 `ITEMS_REQUIRED` |
| T06c | negative count refused, no row created | **PASS** | HTTP 400 `INVALID_QUANTITY`; 0 rows for B |
| T06d | a salesman cannot create a reconciliation for another user | **PASS** | HTTP 403 `Insufficient permissions` (`stock:adjust`, role SALESMAN); 0 rows for B |
| T07 | create an end-of-day settlement linked to a stock reconciliation | **PASS** | HTTP 201, settlement `530a0a9d-d005-46e4-80dc-186ddcdd5ef4` = `SET-25-00001`, status DRAFT, linked reconciliation `ad19c985-b6e8-4394-b8b8-d96d8fdada54` |
| T08 | retrieve the settlement; verify inventory lines | **PASS** | `GET /api/settlements/:id`: HTTP 200, 2 inventory lines; DB: linked reconciliation PENDING with 2 items |
| T09 | recount through the supported API (`PUT /api/settlements/:id`) | **PASS** | HTTP 200, new reconciliation `da73e874-f509-4385-be13-e45890056dbd` |
| T10 | old pending reconciliation and its items discarded | **PASS** | DB: old parent 0 rows, old items 0 rows, new items 2 (physical 7 for the first product, as recounted), orphans 0 |
| T11 | audit event recorded | **PASS** | for `ad19c985...`: `RECONCILIATION_CREATED > RECONCILIATION_DISCARDED`; discard details `{"status":"PENDING","itemsRemoved":2,"reconciliationNo":"REC-20250101-E6XK2"}` |
| T12a | submit | **PASS** | HTTP 200, SUBMITTED |
| T12b | reject | **PASS** | HTTP 200, REJECTED |
| T12c | recount the rejected settlement | **PASS** | HTTP 200, new reconciliation `dfb565af-6604-49b7-9861-2702757ec0f3`; previous `da73e874...` and its items gone; audit `RECONCILIATION_CREATED > RECONCILIATION_DISCARDED`; 2 items in the new one; orphans 0 |
| T13 | approve the final settlement | **BLOCKED** | **not called**: see section 6 |
| T14 | verify approved reconciliation, settlement and ledger effects | **BLOCKED** | depends on T13 |

## 3. Phase 3: integrity checks
| ID | Check | Result | Evidence |
|---|---|---|---|
| I01 | exactly two items stored for the initial reconciliation | **PASS** | 2 |
| I02 | API and database agree on item counts | **PASS** | direct reconciliation 2 (API) = 2 (DB); settlement reconciliations 2 = 2 |
| I03 | no orphan reconciliation items | **PASS** | 0 (also 0 foreign-key orphans across all 48 foreign keys in the final comparison) |
| I04 | discard/recount removes the previous pending reconciliation and its items | **PASS** | T10 and T12c, three discards in total, all audited (section 4) |
| I05 | audit entries correct | **PASS** | table in section 4 |
| I06 | no pre-existing business data modified | **PASS with one expected exception** | row-level proof in section 5; the only pre-existing row that changed is the `SET` document-number counter |
| I07 | FK present and NOT VALID | **PASS** | `CASCADE/CASCADE`, `convalidated = false` before, during and after |
| I08 | migration history 18 finished | **PASS** | 18 total, 18 finished; Prisma "up to date" after the test |
| I09 | no ledger rows created, van stock unchanged | **PASS** | ledger 0 rows, van stock 96 units (no approval was performed) |

## 4. Audit evidence (rows written by the test, 18 in total)
`USER LOGIN` x3 (admin, A, B), `USER CREATE` x2, `USER DELETE` x2 (soft delete), `Settlement SETTLEMENT_CREATED / SUBMITTED / REJECTED` x1 each, `StockReconciliation RECONCILIATION_CREATED` x4 (A's direct one plus three settlement counts), **`RECONCILIATION_DISCARDED` x3** (one per settlement recount; each `itemsRemoved = 2` where inspected), `RECONCILIATION_REJECTED` x1 (A's cleanup). The three discarded reconciliations (`ad19c985...`, `da73e874...`, `dfb565af...`) each show exactly `CREATED > DISCARDED`.

## 5. No pre-existing data modified (row-level comparison against the pre-test snapshot)
| Table | Baseline rows | Baseline rows unchanged | Baseline rows modified or deleted | Rows added |
|---|---|---|---|---|
| `audit_log` | 6 | 6 | 0 | 18 |
| `users` | 7 | 7 | 0 | 2 (disposable salesmen, soft-deleted) |
| `document_series` | 9 | 8 | **1** (`SET-25-`: next number 1 -> 2, consumed by the settlement number `SET-25-00001`) | 1 (see note) |
| `end_of_day_settlements` | 0 | | | 1 |
| `settlement_cash_denominations` | 0 | | | 1 |
| `stock_reconciliations` | 0 | | | 1 |
| `stock_reconciliation_items` | 0 | | | 2 |
All other tables (81 of 88), including `van_stocks`, `products`, `stock_ledger`, `orders`, `refresh_tokens` (5 before, 5 after, the three login tokens were removed again by logout) and the other 6 `document_series` rows, are byte-identical. (The `document_series` "rows added: 1" is the arithmetic of one baseline row hashing differently, not a new series.)

## 6. Why approval was not performed (T13 and T14: BLOCKED)
The task said to approve only if the test effects could be reversed or cleaned up through the supported workflow, and otherwise to stop before approval. Approval cannot be undone through the API: it locks the settlement and permanently approves the reconciliation (approved reconciliations cannot be deleted, approved settlements cannot be edited), and with a non-zero variance it posts stock-ledger adjustments, which are append-only. So I stopped before approval and called nothing. Approval behaviour (APPROVED, ledger adjustment, locked recount refused with 409, van stock equal to the physical count) was verified in M4.3A on a disposable copy of this database (31 of 31 checks), but **not on `vansales` itself**.

## 7. Phase 4: cleanup and what remains
| ID | Cleanup step (supported API only; no SQL write was used) | Result | Evidence |
|---|---|---|---|
| C01 | settlement recount with **no stock lines** discards the last pending reconciliation | **PASS** | HTTP 200, `stockReconciliationId = null`; 0 reconciliations and 0 items left for B; `dfb565af...` audit `CREATED > DISCARDED` (works because B holds no van stock and has no ledger movement, so no count is mandatory) |
| C02 | A's direct reconciliation moved out of PENDING through `PATCH .../reject` | **PASS** | HTTP 200, status REJECTED; it cannot be deleted through the API |
| C03 | no PENDING reconciliation remains anywhere | **PASS** | pending = 0 |
| C04 | disposable users soft-deleted (`DELETE /api/users/:id`) | **PASS** | HTTP 200 each; `deleted_at` set on both |
| C05 | refresh tokens created by the test removed through logout | **PASS** | HTTP 200 x3 (specific refresh tokens only, not "invalidate all"); refresh tokens 5 = pre-test 5 |
| C06 | dedicated test server stopped | **PASS** | only PID 4544's task stopped; 3199 free; 3000 and 3001 unchanged |
**Records that cannot be removed through the application and therefore remain (reported, not deleted by me):**
1. Reconciliation `6c52361f-0f80-4dd1-84cd-bc1f35d8384f` (`REC-20250101-6OLHS`), status REJECTED, with its 2 items, owned by disposable user A.
2. Settlement `530a0a9d-d005-46e4-80dc-186ddcdd5ef4` (`SET-25-00001`), status REJECTED, business date 2025-01-02, no linked reconciliation, with 1 cash-denomination row, owned by disposable user B.
3. Disposable users A and B (soft-deleted, so they cannot log in).
4. 18 audit rows (the audit log is append-only by design).
5. The `SET` document-number counter now reads 2: the next real settlement will be `SET-25-00002`. This is an unavoidable effect of creating any settlement through the workflow.
Final counts vs the pre-flight baseline: reconciliations 0 -> 1, items 0 -> 2, settlements 0 -> 1, cash denominations 0 -> 1, ledger 0 -> 0, van-stock rows 2 -> 2 (96 units, unchanged), orders 0 -> 0, users 7 -> 9, audit rows 6 -> 24, refresh tokens 5 -> 5, `SET` series 1 -> 2, pending reconciliations 0 -> 0.
Should you want a pristine database again, the supported application workflows cannot get there; the three options are restoring a backup (e.g. `backups\m43b-20261119\vansales-PRE-M43B-...dump` predates the migrations, so a post-migration dump would be needed), a separately approved SQL clean-up of exactly these ids, or leaving them as clearly tagged demo data. I did none of them.

## 8. Limitations and observations
- Approval of a settlement was not exercised on `vansales` (section 6).
- The test used non-zero counts on two products that no salesman holds, so variances are 3, 5, 7, 6, 8, 9 (found stock); that is fine for a test and was never approved, so no stock effect.
- Not covered: the mobile app, warehouse allocation and fulfilment, backorders, PDC and collection allocations, opening balances, credit-note allocation, and any web UI.
- Application behaviour worth knowing (not changed): `PUT /api/settlements/:id` replaces the settlement's `notes` with whatever the request carries, so my run tag and the "Rejection: ..." note written by the reject step were wiped by the later recounts (identification therefore relies on the ids above). Whether that is intended was not tested.
- The API ran in development mode, so Prisma logged every query to the server console; nothing credential-bearing was printed.
- The admin session used the demo admin's documented seed password; for any non-demo environment this must not exist (see `DEPLOYMENT_READINESS.md` / secrets work in M4.2.2).
- `vansales_audit_ro` still cannot read the 11 tables created by the six migrations (noted in M4.3B); the verification SQL used the database owner login in a read-only session instead.
- Artefacts: transcript `D:\vsNG1\backups\m423-20261119\smoke-run-transcript.log`; identifiers `smoke-run-ids.json` in the same folder.
