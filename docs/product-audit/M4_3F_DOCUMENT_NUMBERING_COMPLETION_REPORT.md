# M4.3F Document numbering completion and operational hardening: report

Date: 2026-11-19. M4.3E (`nextNumber()` first-use fix) was preserved untouched. **Result:** the remaining documented gaps are closed with 28 new end-to-end tests, a real Docker image build and run, and **four defects found by those tests and fixed**: an opening-balance double-posting race, a shared idempotency-service race that leaked `P2002` as HTTP 500, a shadowed `GET /api/customers/generate-code` route, and a missing-series error that gave no remedy. The full isolated server suite passed **5 of 5 consecutive runs (21 files, 174 tests)**. The affected-files loop passed 9 of 10 and then 20 of 20 (details and an unexplained single failure in section 7). `vansales` was only read; no migration, no production change, no Git, ports 3000 and 3001 untouched, M4.4 not started.

## 1. Initial findings (Phase 1, before any edit)
| Document | Numbering call | Transaction boundary |
|---|---|---|
| SO, SI, RC (collections, PDC receipts), SET, CN, APR | `db.reserveDocumentNumber(type,'MAIN',tx)` | inside the document's transaction (a rollback also rolls the number back) |
| WT, GRN, LR, OB, DN | `nextNumber(tx,...)` (M4.3E) | inside the transaction |
| **RT (returns)** | `nextNumber(root prisma,...)` then a separate `salesReturn.create` | **autocommit**: reservation is not atomic with the document |
| PO, EXP, CUST (generator) | `reserveDocumentNumber` with the root client | autocommit, same shape as RT |
| ST (van transfers), CUST (customer create) | `reserveDocumentNumber('ST'/'CUST',...)` | inside a transaction, but **the series must already exist** (seed script only) |
- **Warehouse transfers:** creation posts no stock; stock moves only at dispatch and receive (ledger keys `WTD:<id>:<item>`), each under a row lock.
- **Opening balances:** creation posts nothing; approval posts one ledger entry per line (key `OPENING:<doc>:<line>`), with maker-checker (creator cannot approve unless ADMIN) and `NEW_ONLY` (refuse lines whose location already holds stock).
- **Returns:** `sales_returns.client_request_id` is unique; the sync path wraps operations in `executeIdempotent` (record `(clientRequestId, userId)`, replay when completed, 409 while in progress); direct `POST /api/returns` has no wrapper.
- **Seed script:** dry run unless `--apply`; scans all existing `ST-` and `CUST-` documents; find-then-create; an existing series is only ever raised with `Math.max`.
- **Docker:** engine 29.6.2 available; no Node base image cached; registry reachable.
- **vansales today:** series APR, CN, DN, EXP, PO, RC, SET, SI, SO only: **no ST and no CUST** (0 customers, 0 van transfers), and none of GRN, LR, WT, OB, RT yet.

## 2. Changes made
| # | File | Change | Why (evidence) |
|---|---|---|---|
| 1 | `server/services/openingBalanceService.js` `approve()` | +5 lines: `pg_advisory_xact_lock(hashtext('opening:W:<warehouse>' or 'opening:V:<salesman>'))` before the stock is read | Two different NEW_ONLY documents for the same warehouse and product approved at the same moment **both posted** (stock 5 + 9 = 14, two ledger entries) in round 1 of the test, because the document-row lock only protects one document |
| 2 | `server/services/idempotencyService.js` | +14 lines: when creating the record loses the race with `P2002`, re-read the record under the same key (it must exist, else the original error is rethrown) and continue as an ordinary duplicate (replay if completed, 409 `IDEMPOTENCY_IN_PROGRESS` otherwise) | 5 simultaneous pushes of the same return: exactly one return was created (safe) but **3 of 5 callers got a raw `P2002` as HTTP 500** `SYNC_OPERATION_FAILED`. Shared by orders, collections, receivables and returns |
| 3 | `server/index.js` | `GET /api/customers/generate-code` moved above `GET /api/customers/:id` (pure relocation, +1 comment line) | It always answered **404 "Customer not found"** (`generate-code` was captured as an id); the web client (`lib/api.ts`) calls it |
| 4 | `server/database.js` | text of the "Active document series not configured" error now names the remedy (original wording kept as the prefix) | An operator saw only the bare message |
| 5 | `server/test-api.js` (new) | shared helper that starts the real API (`node index.js` from `server/`) and logs in | not a test file |
| 6 | four new test files | section 5 | |
**Deliberately not changed:** `inventoryService.nextNumber` (M4.3E), `returnService` (decision below), `seedDocumentSeries.js` (behaves correctly), `routes/series.js`, `Dockerfile.backend`, `.dockerignore`, `package.json`, migrations, schema, data.
**Decision on return numbering (Phase 4):** the gap-on-failure behaviour is **acceptable and left unchanged**. `RET-` is an internal reference, not a statutory sequence (the tax credit notes use the `CN` series, which is reserved inside the transaction). Validation runs before numbering, so a gap needs a database failure after reservation or a duplicate `clientRequestId` on the direct API. The consequence is a gap, never a duplicate or a reused number, and the mobile sync path replays without consuming a number. If a gap-free policy is ever required, `createSalesReturn` already accepts `options.prisma`, so callers could pass a transaction.

## 3. Files changed or created
Changed: `server/services/openingBalanceService.js`, `server/services/idempotencyService.js`, `server/index.js`, `server/database.js`. Created: `server/test-api.js`, `server/wt-numbering.test.js`, `server/ob-numbering.test.js`, `server/return-numbering.test.js`, `server/seed-series.test.js`. Documents: `DATA_OPERATIONS.md`, `DEVELOPMENT_CHANGELOG.md`, `TESTING_STRATEGY.md`, this report. All other inspected files are byte-identical to their backups (checked).

## 4. Backups
`D:\vsNG1\backups\m43f-20261119-221007` (originals of every file above that existed, plus the inspected services, scripts, routes, Dockerfile and the three documents; `index.js` and `idempotencyService.js` were added to the set immediately before they were edited; `openingBalanceService.js.after-m43f` is a copy of the modified version).

## 5. Tests created (28)
| File | Tests | Covers |
|---|---|---|
| `wt-numbering.test.js` | 5 | **Phase 2.** HTTP: 20 simultaneous first-use creations (all 201, `WT-00001..00020` unique, one series row with counter 21, one line each, no ledger movement, stock untouched, 20 audit rows); rejected requests leave no row and consume no number; rollback with injected failure under concurrency (every second creation fails after the document exists: exactly 10 committed, numbers exactly 1..10, no orphan lines); a failed first use leaves no series; lifecycle with maker-checker (creator cannot approve), 5 simultaneous dispatches and 5 simultaneous receipts move stock exactly once, ledger has exactly 2 entries with distinct keys, replays refused |
| `ob-numbering.test.js` | 8 | **Phase 3.** 20 simultaneous first-use creations (documents, lines, value, nothing posted); rejected requests (reference, kind, unknown product, duplicate line, unknown warehouse, negative quantity) leave nothing; rollback under concurrency and for a failed first use; maker-checker and posting (draft cannot be approved, self-approval 403, one ledger entry per line, replay refused); 5 simultaneous approvals of one document post once; a failing approval rolls back **all** lines; **two different documents approved at the same moment (10 rounds): only one may post** |
| `return-numbering.test.js` | 9 | **Phase 4.** 20 simultaneous first-use returns by service and by HTTP; validation before numbering; characterisation of the gap after a failure; duplicate `clientRequestId` on the direct path; sync idempotency (replay burns no number, reused key refused); 5 simultaneous identical pushes create one return; the shared idempotency service under 20-way concurrency (10 rounds); a `P2002` that is not this key is not hidden |
| `seed-series.test.js` | 6 | **Phase 5.** dry run by default; definitions (`ST-`, padding 5; `CUST-`, padding 4; start after the highest existing document); 5 repeated runs leave the same rows and never pull a counter back; a customised series is preserved and a counter is never lowered (but is raised if it would hand out an existing code); the error an operator sees; HTTP end to end: customer creation fails while `CUST` is missing, the documented remedy fixes it, the code continues the sequence, and the code generator works |

## 6. Before / after (the new tests run against the original versions of the four changed files, then against the fixed ones)
| Test file | Original code | Fixed code |
|---|---|---|
| `wt-numbering` | 5 of 5 pass (warehouse transfers were already correct; these are coverage) | 5 of 5 |
| `ob-numbering` | **7 of 8**: cross-document approval race (stock ended at 14, 2 entries) | 8 of 8 |
| `return-numbering` | **7 of 9**: concurrent sync push (3 of 5 got `P2002`/500) and the idempotency service (raw `P2002`) | 9 of 9 |
| `seed-series` | **4 of 6**: missing-series message without remedy; customer flow (generate-code 404 plus message) | 6 of 6 |
Three corrections of my own tests along the way (not product defects): every successful POST in the inventory routes answers 201, an unauthenticated POST is stopped by the CSRF guard with 403, and the sync endpoint answers 207 when an operation is told to retry later.

## 7. Consecutive runs
| Check | Result |
|---|---|
| Affected files (the four new ones), first loop of 10 | **9 of 10 fully passed.** Run 6 failed 3 tests (2 in `ob`, 1 in `wt`: HTTP 500s on the 20-way first-use tests and 12 instead of 10 rejections in an in-process rollback test) in a run that took 39 s instead of 12 to 20 s, i.e. the machine or database stalled. No `P2028` appeared in the logs and the cause was **not proven** |
| Same files, second loop of 20 (after adding diagnostics to name a cause if it recurs) | **20 of 20 fully passed** (28 of 28 tests each, 21 to 25 s) |
| Complete isolated server suite | **5 of 5 consecutive runs green: 21 files, 174 of 174 tests each** (146 previous plus 28 new; 86 to 89 s) |
| Web typecheck, mobile typecheck, `tsc -p server/tsconfig.json`, `node --check` of every changed server file | all pass |
Honest summary: 29 of 30 affected-files runs and 5 of 5 full-suite runs passed; the single failure coincided with a stall and did not recur.

## 8. Docker result (real build, not deployed)
- **Build:** `docker build -f Dockerfile.backend -t vansales-backend:m43f-verify .` succeeded (node:18-alpine pulled; `npm ci` 183 s and 186 s in the two stages; `prisma generate` ok; `tsc -p server/tsconfig.json` 4.4 s). Image 577 MB.
- **Inside the image:** `server/tsconfig.json` is the ES2022 one; **16 of 16** TypeScript sources have a compiled `.js` beside them; `launchGuard.js` and `index.js` present; the Prisma engine `linux-musl-openssl-3.0.x` loads; compiled output uses `const` and native modules (target above ES5).
- **Run (production container on a private network with a scratch PostgreSQL, host port 3399; `vansales` and ports 3000/3001 untouched):** ready (`/ready` 200) in 2.1 s; log `[launch-guard] ts-node not used (plain node); Map/Set iteration check passed (cwd=/app, NODE_ENV=production)`; **initialization created all 9 default series from a database with none**; "Database initialized and ready" appeared only after that; login worked; **20 simultaneous `POST /api/inventory/grn` on a database with no GRN series: all 201, `GRN-00001..00020` unique, GRN series provisioned at first use (prefix `GRN-`, padding 5, counter 21), 20 documents, 20 lines, 20 ledger rows**; `/ready` still 200; no error lines in the container log.
- **Failure path in the image:** against a database with no tables the container exited with **code 1** after 1.6 s, logged `FATAL: database initialization failed; the API will not start and is not ready.` with the underlying `settings_company does not exist`, and never listened.
- **Findings:** `typescript`, `nodemon` and `concurrently` are declared under `dependencies`, so `npm ci --omit=dev` ships them (and `ts-node` is present as a transitive dependency), although the Dockerfile comment says ts-node is not installed; harmless because production never registers ts-node. The image runs Node 18 (end of life) while development uses Node 24; the suites ran on 24, the container on 18. `docker compose` and PgBouncer were not exercised. Nothing was changed in the Dockerfile. The test container, network, scratch databases and the image tag were removed.

## 9. Known limitations
- `PO`, `EXP`, `CUST` (generator) and `RT` still reserve with the root client: a failure after reservation leaves a gap, never a duplicate.
- The OB advisory lock serialises opening-balance approvals per warehouse or van only; other flows that change the same stock concurrently (for example a GRN) are not serialised with it.
- The idempotency fix makes a concurrent duplicate answer 409 `IDEMPOTENCY_IN_PROGRESS` until the first request completes (then it replays); clients must retry, which the sync contract already assumes.
- Not covered: OB `ALIGN` mode, multi-line and partial-receipt warehouse transfers, return approval and credit-note flows, mobile sync end to end, `docker compose`/PgBouncer, non-Windows hosts, linux/arm64 images.
- Test infrastructure needs a scratch PostgreSQL. One unexplained transient failure (section 7).

## 10. Production readiness assessment
- **Document numbering:** for the local development database and a pilot, **ready, with conditions.** (1) `vansales` has no `ST` or `CUST` series, so creating a customer without a code and starting a van transfer currently fail; run the seed script on it once, after your approval (section 11). (2) The four source fixes above are small and tested but touch inventory, idempotency and routing code, so please review them before they leave the development database. (3) GRN, LR, WT, OB and RT series are created automatically at first use and need no action.
- **Not yet production-ready overall** (unchanged from earlier milestones): HTTPS and signing for the mobile app, production secret manager and the `.env` permissions fix, other places where the old JWT secret may live, physical-device testing, Node 18 base image, backup/restore drills at production size, and a rehearsal of any migration on production-sized data.

## 11. Operational instruction (needs your approval before it touches `vansales`)
```powershell
# preview only, writes nothing (default is a dry run)
$env:DATABASE_URL="<explicit URL of localhost:5433/vansales>"; $env:DIRECT_URL=$env:DATABASE_URL; node server/scripts/seedDocumentSeries.js
# apply
node server/scripts/seedDocumentSeries.js --apply
```
On `vansales` (0 customers, 0 van transfers) it would create `ST` (prefix `ST-`, padding 5, next 1) and `CUST` (prefix `CUST-`, padding 4, next 1). It is idempotent and never lowers or reformats an existing series.
