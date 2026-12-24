# M4.4.5B-S1 Implementation Report: Sync lifecycle hardening

Date: 2026-11-21. Mobile only. No server, schema, migration, idempotency, permission or retry-policy change; request ids and queue payload formats unchanged. Stopped after this report; M4.4.5C, M4.4.5D, M5, local database partitioning, legacy-queue adoption and stuck-key recovery are not started.

## 1. Executive summary
Both verified defects are closed in code and covered by tests. A run is bound to the account it started with, and the account, run and item stamp are checked before every submission. A bound request can no longer leave with another account's token, the pull stage re-checks before writing, logout waits (10 s, then stops at the next item boundary, never clearing credentials while a request is in flight), and local records are saved together with their queue row in one batch. All gates passed: affected suites 10 of 10, full suite 5 of 5, typechecks and lint. Nothing was run on a device or emulator.

## 2. Files changed and backups
Backups of the pre-S1 originals: `D:\vsNG1\backups\m445s1-20261120\before\`.
| File | Change |
|---|---|
| `mobile-app/src/services/sessionBinding.ts` (new) | in-memory session identity with an epoch; `capture` / `assertUnchanged`; reference `dispatchBound` |
| `mobile-app/src/services/syncLifecycle.ts` (new) | run gate (one run, immutable handle) and wait-then-stop logout coordination with injected time |
| `mobile-app/src/services/atomicQueue.ts` (new) | account check, duplicate check, stamp, commit sequence with injected ports |
| `mobile-app/src/services/queueOwnership.ts` | added `ownerOf`, `evaluateSubmission`, `queueDisplayState` |
| `mobile-app/src/services/syncEngine.ts` | run binding, per-item check, bound requests, pull re-checks, `queueWithRecords`, `stopForLogout`, scoped status and summaries |
| `mobile-app/src/services/api.ts` | session binding in the client, `boundAccountId` option, session accessors; callers moved to `queueWithRecords`; visit check-out ownership pre-check |
| `mobile-app/src/contexts/AuthContext.tsx` | logout wait-then-stop, re-entrant logout, login waits for logout, session account set at sign-in and restore, `loggingOut` |
| `mobile-app/src/screens/profile/ProfileScreen.tsx` | waiting indication and error alert (needed for the logout indication) |
| `mobile-app/src/screens/orders/CreateOrderScreen.tsx` | order, items and queue row through `queueWithRecords` |
| `mobile-app/src/repositories/FieldOperationsRepository.ts`, `OrderRepository.ts`, `CustomerRepository.ts` | `prepare*` methods that build records without saving; existing `create*` unchanged |
| `server/m445s1-sync-lifecycle.test.js` (new, 29 tests) | regression coverage |
| `server/m445a-mobile-collection-guards.test.js` | one assertion updated (section 10) |
| docs | `TESTING_STRATEGY.md`, `DEVELOPMENT_CHANGELOG.md`, `M4_2_1_MOBILE_REGRESSION_MATRIX.md` (section 8) |
Not changed, by design: `stockOps.ts` (queue-only operations, no local business record, already stamped before the row exists), any server file, `database/schema.ts`. Hash check of the frozen set after the loop: 0 differences (31 files).

## 3. Original defects reproduced (`evidence\failing-first\`)
On the original code 28 of the 29 new tests failed (the 29th checks scope limits that were already true). `original-code-facts.txt` records, from the backups: `processQueueItem` contained 0 ownership references; a queued request read its token inside `apiClient` at call time; selection happened once per run; and `createCollection` wrote the record (line 662) before `queueSync` (line 672).

## 4. Implementation
**S1.1 run identity.** `sync()` resolves the account with `ensureSessionAccount()`, refuses to start when it is unknown, and takes a run handle from the gate that carries the account as a frozen field. Selection, pull and push read `this.currentRun`; no step uses a fresh unconstrained lookup.
**S1.2 per-item check.** Before every submission, the first included, `processQueueItem` computes `evaluateSubmission({ runAccountId, sessionAccountId: live session, owner: stamp })`. Anything but a full match returns `'abort'` before the item is marked syncing. It writes nothing (no status, retry count, payload, request id or error text), and the push loop stops the run with an account-changed status. Other-account and unstamped items are never submitted.
**S1.3 account-bound requests** (section 5). **S1.4 pull.** The pull captures the session state, checks it before reading the token and again after, before each fetch, after each bootstrap response and before any repository write, before pruning and before caching the route. An account change stops the run quietly with the queue untouched. **S1.5 logout** (section 6). **S1.6 orphan prevention** (section 7). **S1.7 queue state** (section 8).

## 5. Account and token binding, race analysis
Mechanism: `SessionBinding` holds the in-memory account and an epoch. `invalidate()` advances the epoch and clears the account **synchronously before** tokens change: `clearSession` calls it first, and `login` calls it before storing new tokens. `setAccount` is called by the auth context after sign-in or restore (the same account again, as in a token refresh, is not a change). `ApiClient.request` with `boundAccountId` captures `(account, epoch)` before it reads the token (refusing at once when the session is not that account), and calls `assertUnchanged()` immediately before `fetch` with nothing awaited between the check and the dispatch (guarded by test B4). The sync stage passes `boundAccountId` on every request: the push, the customer create, update and its prefetch, and the order update.
Race cases and result (executed tests B1 to B3): a switch while the token is read, a switch in the request interceptors, and a switch before the request starts are all refused, and nothing is sent; logout then login of the same account is a new session and refused for an older selection; the token refresh keeps the session; the refusal carries no credential. Residual limits: unbound requests (login, refresh, screen requests) are unchanged by design; a headless start (background task) restores the account from the stored token and profile only when nothing is signed in memory; the account id is the stored profile id, not a token claim (no server contract change was allowed). The van-stock call inside the pull is made through the unbound client after a check (its snapshot is not account-scoped, a known earlier finding).

## 6. Logout wait-then-stop
`logout()` shares one in-flight promise (repeat calls are safe), sets `loggingOut`, and calls `syncEngine.stopForLogout()` **before** the server logout, token removal or any clearing. The gate marks logout pending (no new run can start), waits up to 10 s for the active run, then requests a graceful stop (honoured at the next item or page boundary; a request in flight is never killed) and waits up to a further 60 s for the request to settle. If the run is still active after that, logout is **refused**: nothing is cleared, the user is told to retry, and the pending flag is released. Only after the run has finished does the existing clearing run (server logout, tokens, statement cache, session identity). `login()` waits for an unfinished logout. The profile screen shows "Signing out..." with a waiting text and handles the refusal. Idle logout does not wait (no timer). The 60 s settle limit is my addition so the UI cannot hang forever; it never causes credentials to be cleared early. Tested with controlled promises (D1 to D7).

## 7. WatermelonDB batch and AsyncStorage stamp failure handling
These are separate stores and not one transaction. Sequence (`queueRecordAtomically`): (1) the account must be known, otherwise nothing is prepared, stamped or written; (2) an existing queue row for the request id makes the call a no-op (no duplicate operation); (3) the owner stamp is written (idempotent for the same account); (4) the records and the queue row are built and committed with a **single `database.batch`** inside the writer, which re-checks the account first. If the batch fails nothing is created; a crash after the stamp leaves an unused stamp that owns nothing, because ownership only matters for existing queue rows. The callers (collection, order, return, settlement, visit, customer create and update, `CreateOrderScreen`) use it, and the repositories only prepare records. Visit check-out checks queue ownership before it changes the local visit. A caveat: the atomicity of the batch relies on WatermelonDB's single-batch semantics, which the tests guard statically and with fakes; they do not exercise the real adapter. Stock operations have no local record and keep `queueSync`.

## 8. Queue-state semantics
`displayState` for the signed-in account's items: queued (pending), in_progress (syncing), failed, conflict, server_confirmed (synced). Another account's items are only counted as `heldOtherAccount`, unstamped ones as `heldUnknownOwner`; both are generic counts, no details, and are never listed. `getStatus`, `getUnsyncedSummary` and the sync message are scoped to the signed-in account. **A persisted "sent but unconfirmed" state cannot be determined reliably** (a row left `syncing` by a crash is reset to pending at startup and replayed by the idempotent request id), so none was invented. `getPendingVanSaleQuantities` (local oversell check) still counts every account's pending van sales; left unchanged.

## 9. Tests
`m445s1-sync-lifecycle.test.js` (29): B1 to B4 binding, A1 to A5 per-item check and bound requests, C1 and C2 pull, D1 to D7 logout, E1 to E8 atomic queueing and callers, F1 to F3 state and scope. Pure modules are executed with controlled promises and fakes (no real clocks, no network, no database); the wiring is guarded statically. It imports no database code and was run directly; every database-capable file ran only through `scripts/run-tests.js`.
Mutation checks (`evidence\mutation-checks.txt`, files restored byte-identical): 11 of 11 breakages were detected, among them the disabled ownership abort, the removed pre-dispatch check, an unbound push, logout without stopping the run, a split batch, a pull without the re-check, no invalidation in `clearSession`, a gate that allows a run during logout, login not waiting, the stamp after the commit, and a caller back on write-then-queue.
Two test-side corrections during writing are preserved in the sequence (regexes anchored on comments that the comment-stripping removed, and the placement of the account-change branch); no application code was changed to make a test pass.

## 10. Existing tests updated
One assertion in `m445a-mobile-collection-guards.test.js` ("the idempotency key is created ONCE per collection..."): old expectation `queueSync('collections', collection.id, 'create', payload, clientRequestId)`; new `queueWithRecords({ tableName: 'collections', action: 'create', clientRequestId, payload, ...})`. The regression purpose (one key, created once, stored with the same payload and reused) is unchanged; the other assertions of the test are unchanged. No other earlier test was edited, weakened or removed.

## 11. Reliability (raw: `evidence\reliability\`)
| Gate | Result |
|---|---|
| Runner self-check | each of 14 files OK, all together 202; negative control detected a wrong count |
| Affected files (14 files, 202 tests) | **10 of 10** consecutive passes, `tests=202 pass=202 fail=0`, exit 0 (00:10 to 00:27) |
| Full isolated suite (40 files, 412 tests) | **5 of 5** consecutive passes, `tests=412 pass=412 fail=0`, exit 0 (00:27 to 00:59); file count gated at 40 |
| Frozen files after the loop | 0 differences |
No run failed. The last three full runs took about 470 s instead of about 260 s (machine load, not a failure).

## 12. Typecheck and lint
Mobile, server and web typechecks exit 0; `npm run lint` (web only, the mobile app has no lint script) exit 0 with the two pre-existing warnings; `tsconfig.json` sha unchanged (`29ca81d6fb83a312`). No server file was touched.

## 13. Isolation evidence
The preflight probe, run through `scripts/run-tests.js` before the verify phase, at the start and at the end of the loop, reported `host=127.0.0.1 port=55436 database=vansales_t_<id>` equal to `current_database()`, `DIRECT_URL=DATABASE_URL`, `system_identifier=7709887643912527906`, with the parent's `DATABASE_URL` and `DIRECT_URL` removed. After the runs the scratch cluster holds `postgres`, `vansales_deploycheck`, `vansales_rehearsal` (pre-existing) and the template; no `vansales_t_*` leftovers. Scratch credentials were read from outside the repository and never printed.

## 14. Known limitations
Legacy unstamped queue items stay held (quarantine, no adoption). Local customer, order and collection lists are still not partitioned per account. The stuck `IN_PROGRESS` server key is not addressed. The 60 s settle limit can refuse a logout when a request hangs. Orphaned stamps are never cleaned. Real WatermelonDB batch atomicity, the real request timing, and the UI were not exercised (no device).

## 15. Manual emulator/device checklist
`M4_2_1_MOBILE_REGRESSION_MATRIX.md` section 8, S1 to S9: logout during a slow request, idle and double logout, login during logout, A's items under B, offline saves of each record type, unknown account, logout during the pull, scoped counts. **All rows NOT RUN.** No emulator, device, browser or production testing was performed or is claimed.

## 16. Confirmations
No Git command was run. The real `vansale` database, production and the M4.4.1 scratch database were not accessed. No schema or migration change. `.env` untouched. No server change.

## 17. Deviations from the approved scope
Added `ProfileScreen.tsx` (needed for the waiting indication and the refusal message) and, in `api.ts`/`syncEngine.ts`, the visit check-out ownership pre-check and `assertOwnQueuedRequest` (the same write-then-mirror pattern). Added the 60 s settle limit that makes logout refuse instead of clearing. `stockOps.ts` was not changed because it has no local record to orphan.

## 18. Stop
Awaiting review. Do not start M4.4.5C, M4.4.5D, M5, local database partitioning, legacy-queue adoption or stuck-key recovery without separate approval.

---

# M4.4.5B-S1 Corrective Addendum - Pull Request Account Binding

Date: 2026-11-25/26. The sections above are unchanged (checked byte-identical to the backup before this addendum was appended).

## C1. Original finding
Section 5 recorded that the van-stock call inside the pull went through the unbound client after a check. Its Authorization header was therefore read at send time from whatever session was active. If the account switched while that token was being read, Account A's pull could send Account B's token and could store the response in the shared van-stock cache. The harness reproduced this (control test V4).

## C2. Exact files changed
- `mobile-app/src/services/stockOps.ts`: `loadVanLines` takes `{ boundAccountId, beforeWrite }`. The request is bound. An account-changed error is rethrown and never answered from the cache. `beforeWrite` runs immediately before the snapshot is stored.
- `mobile-app/src/services/syncEngine.ts`: the pull passes `run.accountId` and a pre-write session assertion. A session assertion is the last statement before the call, with no await in between. The van-stock and route catches rethrow account-changed errors. New helper `isAccountChanged`.
- `server/m445s1-pull-binding.test.js`: new, 11 tests (V1 to V11).
- `docs/archive/product-audit/M4_4_5B_S1_IMPLEMENTATION_REPORT.md`: this addendum only.
Not changed: `api.ts`, `sessionBinding.ts` (the existing mechanism was reused), all server code, `schema`, migrations, `.env`, `tsconfig.json`.

## C3. Backups
`D:\vsNG1\backups\m445s1b-20261125\before\` holds `stockOps.ts`, `syncEngine.ts`, this report, `TESTING_STRATEGY.md`, `DEVELOPMENT_CHANGELOG.md` and `m445s1-sync-lifecycle.test.js`, with `evidence\before-hashes.txt`. The new test file had no earlier version.

## C4. Pull requests audited
The pull is `pullFromServer`. A static test (V10) plus a read of the code found exactly three network requests reachable from it:
1. Bootstrap, `fetchJSON`: already bound (raw fetch with the run token, session asserted before the fetch and after the response).
2. Route, `fetchJSON`: already bound in the same way. Its catch used to swallow an account-changed error and now rethrows it.
3. Van stock, `loadVanLines`: this was the unbound one. It is now bound.
`syncEngine` makes no other request in pull. The push requests were bound in S1. Foreground callers of `loadVanLines()` (stock screens, `assertLocalVanStock`, dev screen) remain unbound by design: they are user-driven, not sync runs.

## C5. Account-binding mechanism
The existing S1 mechanism: `ApiClient.request({ boundAccountId })` calls `session.capture(accountId)` before the token is read and `guard.assertUnchanged()` immediately before `fetch`. A switch or a new session (epoch) throws `ACCOUNT_CHANGED` and nothing is sent. The pull additionally asserts the run session before the call and again before the cache write.

## C6. Race condition addressed
Account switch (or same-account re-login) while the van-stock token is read or the response is in flight. Result: no request with the other account's token, no snapshot stored from the old run, no cache fallback after an account change, and the run stops quietly with the queue preserved. Previously the route and van-stock catches logged and continued.

## C7. Tests written and original-code failures
`server/m445s1-pull-binding.test.js`, V1 to V11 (normal run; same-account behaviour; switch during token read; unbound control; full run stops; epoch; request-level epoch; route-stage refusal; late bootstrap response; request-graph audit; scope limits). Written first and run against the original code: 6 of 11 failed (V3, V5, V7, V8, V10, V11); V1, V2, V4, V6 and V9 passed because they describe unchanged behaviour or controls (`evidence\failing-first\red-run-original.txt`). After the change 11 of 11 pass.

## C8. Mutation evidence
`evidence\mutation-checks.txt`, 7 of 7 detected, files restored byte-identical: M1 engine stops passing the account (2 tests fail), M2 cache served after account change (1), M3 no pre-write check (1), M4 van-stock catch swallows (1), M5 route catch swallows (1), M6 last assertion removed (1), M7 request unbound again (4).

## C9. Reliability results
Through `scripts/run-tests.js` only, against the scratch cluster, one database per file, single job.
- Verify phase: preflight OK, 15 files individually and together (213 tests), negative controls detected.
- Affected suite (15 files, 213 tests): 10 of 10 consecutive passes, 213 of 213 each, 77 s to 134 s per run.
- Full suite (41 files, 423 tests): 5 of 5 consecutive passes, 423 of 423 each, 307 s to 422 s per run.
- No failures, retries or resets. 22 frozen files (sources, tests, runner, tsconfig, probe) verified unchanged after the loops (`sha256sum -c`, 22 OK).
- Preflight at loop start and loop end: `host=127.0.0.1 port=55436`, database `vansales_t_*` equal to the URL database, `DIRECT_URL=DATABASE_URL`, system identifier `7709887643912527906`, runner refusal rules (port 5432 and non-local hosts) present.
- Container: `/vansales-m43a-pg15`, `postgres:15-alpine`, running, bound to `127.0.0.1:55436` only. Afterwards the cluster holds only `vansales_test_template`; no per-file database was left behind.
Evidence: `evidence\reliability\` (summaries, per-run outputs, probe JSON).

## C10. Typecheck and lint
Mobile `tsc` exit 0, server `tsc` exit 0, web `tsc` exit 0, web lint exit 0 (`evidence\typecheck-*.txt`, `lint-web.txt`). `tsconfig.json` hash identical before and after.

## C11. Unchanged behaviour
Van-stock calculations, the `/mobile/van-stock` API contract and the cache key `vanStockSnapshot:v1` and its JSON format are unchanged (V1, V2 and V11 assert this). No server file was changed.

## C12. Remaining known limitations
- Foreground `loadVanLines()` callers are unbound; the snapshot cache is still not partitioned per account.
- Local customer, order and collection lists are not partitioned, legacy queue adoption and the stuck `IN_PROGRESS` idempotency key are not addressed, and the 60 s logout settle limit remains (all as in section 14).
- The harness runs in a vm with faked platform edges: real WatermelonDB, real request timing and the UI were not exercised. No device, emulator or browser testing was done (checklist in section 15 is still NOT RUN).
- Process disclosures: Docker Desktop was down at the first attempt; the preflight failed closed, and I deleted that attempt's raw output while clearing the evidence folder (recorded in `evidence\docker-down-attempt-note.txt`). An earlier, unconfirmed incident from before this pass (a database-capable test run directly with `node --test` using the `.env` URL) was not investigated here, as instructed.

## C13. Confirmations
No Git command was run. No real database (`vansales`, `vansale`, port 5433 or 6432), production, remote or M4.4.1 database was accessed; the runner was forced onto scratch databases and the preflight proved the target. Docker Desktop was started by the user; only the existing `vansales-m43a-pg15` container was started by me. No schema, migration, seed or `.env` change.

## C14. Stop
Awaiting review. M4.4.5C, M4.4.5D, M5, local partitioning, legacy-queue adoption and stuck-key repair are not started.

---

# ERRATUM to the M4.4.5B-S1 Corrective Addendum - C9 database listing

Added 2026-11-26. This erratum corrects one statement in C9. All earlier text is left as written.

## E1. Incorrect statement
C9 says: "Afterwards the cluster holds only `vansales_test_template`; no per-file database was left behind." The first part is **wrong**.

## E2. Correction
The scratch cluster contains:
- `postgres`
- `template0`
- `template1`
- `vansales_test_template`
- `vansales_deploycheck`
- `vansales_rehearsal`

No `vansales_t_*` database appears among them, so the statement that no per-file database was left behind stands.

## E3. Cause
The final listing was `select datname from pg_database where datname like 'vansales_t_%' order by 1`. In SQL `LIKE`, `_` is a wildcard for any single character. The pattern therefore matched `vansales_test_template` and filtered out `postgres`, `vansales_deploycheck`, `vansales_rehearsal` and the built-in templates. It was not a complete database listing and should not have been reported as one. The output of that listing was not saved to the evidence folder.

## E4. Identity
The container (`vansales-m43a-pg15`) and the PostgreSQL system identifier (`7709887643912527906`) match the earlier reports. The container was created on 2026-11-19 (ID `34ee5ec7532a...`), before the S1 report.

## E5. Method
The inspection was made against the **stopped** container's data files, copied into memory with `docker cp` (database catalog `global/1262`, `pg_control`, and the database directories). It was **not** a live SQL query. The catalog file was last written on 2026-11-26 00:19 IST.

## E6. Evidence and its limits
- No evidence was found that `vansales_deploycheck` or `vansales_rehearsal` was dropped, renamed or recreated: both have live catalog entries (OIDs 20911 and 19458), their `PG_VERSION` files are dated 2026-11-19, and the saved listings of 2026-11-20 and 2026-11-21 show both names.
- File timestamps are consistent with no recent writes during the corrective pass: the newest file is dated 2026-11-20 00:50 IST in `vansales_rehearsal` and 2026-11-20 11:30 IST in `vansales_deploycheck`.
- However, without prior content hashes or a comparison of database contents, it is **not possible to prove that every row or object remained unchanged**. Table contents were not read.

## E7. Container state (separate observation)
At the inspection (2026-11-26 10:23 IST) the container was found stopped, with exit code 255, finished at 10:20:08 IST. Other containers showed as recently started. The cause was **not established**.

## E8. Confirmations
Preparing this erratum (the inspection and this append) involved no database modification, no test run or rerun, no source change, and no container start or stop. The only changes are this appended section, a backup of the report in `D:\vsNG1\backups\m445s1b-20261125\before-erratum\`, and a read-only inspection script in the session scratchpad. M4.4.5C, M4.4.5D and M5 are not started.
