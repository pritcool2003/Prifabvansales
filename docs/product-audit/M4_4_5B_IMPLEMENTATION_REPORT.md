# M4.4.5B Implementation Report: safe single-invoice collection entry and sync safety

Date: 2026-11-20. Scope: mobile only (B1 entry, B2 sync safety) plus tests. No server logic, idempotency storage, schema, migration, web UI, multi-invoice/on-account UI, PDC, CHEQUE redesign or M5 work. Stopped after this report; M4.4.5C and D are not started.

## 1. Incident classification
**UNCONFIRMED IMPACT** (not rewritten as harmless). During this milestone I ran `node --test m442-mobile-collections.test.js` directly from `server/` instead of through `scripts/run-tests.js`; the file imports the database fixtures. The shell had no `DATABASE_URL`, so the project `.env` URL (`localhost:6432/vansales`, a pgbouncer address) applied. At 10:56 nothing was listening on 6432, and the run failed in its setup stage, so connection refusal is the likely explanation, but the error text was not captured and zero impact is **not proven**. I did not connect to, query or clean up the real database, and did not re-run the file. Evidence: `D:\vsNG1\backups\m445b-20261120\evidence\INCIDENT_direct_test_run.md` (preserved unchanged). Corrective rule applied from then on: every database-capable file runs only through `scripts/run-tests.js`; direct `node --test` was used only for the two static files that import no database code (`m445a-mobile-collection-guards.test.js`, `m445b-mobile-entry-guards.test.js`: imports verified as `fs, path, vm, node:test, assert, typescript` only).

## 2. Files changed and backups
Backups of the pre-B originals: `D:\vsNG1\backups\m445b-20261120\before\` (`syncEngine.ts`, `NewCollectionScreen.tsx`, `m445a-collection-sync-contract.test.js`, `m445a-mobile-collection-guards.test.js`, `TESTING_STRATEGY.md`, `DEVELOPMENT_CHANGELOG.md`, `M4_2_1_MOBILE_REGRESSION_MATRIX.md`). Snapshot of the B work at the start of the recovery: `...\recovery-start\` (used to restore the mutation checks).
| File | Change | Why |
|---|---|---|
| `mobile-app/src/services/collectionEntry.ts` (new) | pure logic: `selectableInvoices`, `validateCollectionAmount`, `describeStatementFreshness` | B1; no React Native imports so it is unit-tested by transpiling |
| `mobile-app/src/screens/collections/NewCollectionScreen.tsx` | rewritten form: customer and invoice are chosen, open invoices from the customer statement, validated amount, freshness banner, honest success text, one-tap guard | B1, B2 (messaging) |
| `mobile-app/src/services/syncEngine.ts` | exact-code transient classification, exhaustion text, specific conflict messages | B2 |
| `server/m445b-mobile-entry-guards.test.js` (new, 20 tests) | executes entry logic and the engine's classifier/message code; static guards | B1, B2 |
| `server/m445b-collection-entry-safety.test.js` (new, 7 tests) | real API on scratch DBs: statement contract, stale cache, exact storage, in-progress retry | B1, B2 |
| `server/m445a-mobile-collection-guards.test.js` | two baseline tests updated (section 4) | the behaviour they pinned changed on purpose |
| `docs/product-audit/TESTING_STRATEGY.md`, `DEVELOPMENT_CHANGELOG.md`, `M4_2_1_MOBILE_REGRESSION_MATRIX.md` | documentation, checklist section 7 | |
Hash comparison (`evidence\unchanged-files-check.txt`): `api.ts`, `CollectionsScreen.tsx`, `database/schema.ts`, `collectionService.js`, `routes/sync.js`, `idempotencyService.js`, `receivables.js`, `routes/mobile.js` and `tsconfig.json` are **unchanged**; only `syncEngine.ts` and `NewCollectionScreen.tsx` differ, as intended. No local schema field, migration or server file changed.

## 3. Implementation
### B1 Safe single-invoice entry
- **Source of invoices**: `creditAPI.getStatement(serverCustomerRef)` (the existing `/mobile/customers/:id/statement`, which already has an offline cache). The old all-invoices list (`/mobile/invoices`) and both free-text id fields are gone; the customer comes from the picker through `getServerRef`, so an unsynchronised customer still cannot be used.
- **Selectable invoices**: open invoices with outstanding above zero; PAID, CANCELLED, zero, negative and malformed rows excluded; string or numeric balances normalised to numbers (replayed or cached responses may carry strings).
- **Amount**: digits with an optional dot only, positive, **at most two decimals, otherwise rejected (never rounded)**, compared with the outstanding balance in whole fils, so 0.31 against 0.30 fails and float noise (0.1 + 0.2) cannot reject exactly 0.30. A rejected entry produces no amount; Save is disabled and the inline message names the balance.
- **Fresh vs cached**: a green banner for server data ("Balances loaded from the server (time UTC)"); amber for an offline copy ("may be out of date; the server checks the amount again and may refuse it"); a copy over a day old, or with an unknown time, is labelled stale/unknown.
- **Server authoritative**: the checks only stop mistakes. A stale balance can pass the client check and the server still refuses (409 `DUPLICATE_PAYMENT` or `INVOICE_ALREADY_SETTLED`, nothing created; tests E2/E3).
- **Preserved**: the same `collectionsAPI.create` call with the same seven keys, the single request id created once in `api.ts`, CHEQUE and the method list untouched, a ref guard so a second tap cannot create a second collection.
### B2 Sync safety
- **Exact code only**: `IDEMPOTENCY_IN_PROGRESS` (in `code` or `details.code`) is no longer a conflict and is transient; every other 409, near-miss code (`IDEMPOTENCY_IN_PROGRESS_X`, lower case, `IDEMPOTENCY_KEY_REUSED`), message-only match and genuine business conflict stays terminal.
- **Bounded retry, same request**: the existing policy (5 automatic attempts, 30 s doubling to 30 min) now applies to it; the failure branch writes only status, retry count, next retry time and error text, and the request is rebuilt from the stored payload and `clientRequestId` on every attempt; manual Retry also never touches payload or key. After the fifth attempt the item stays `failed` with the text "automatic retries used up; the collection is kept on this device, use Retry".
- **Messages**: specific text and action for `DUPLICATE_PAYMENT` (settled, duplicate reference or amount above outstanding), `INVOICE_ALREADY_SETTLED`, `UNALLOCATED_REMAINDER`, `ALLOCATION_EXCEEDS_RECEIPT`, `DUPLICATE_ALLOCATION`, `INVALID_ALLOCATION`, `INVALID_COLLECTION`, `INVALID_METHOD`, `PDC_REQUIRED`, `INVOICE_NOT_FOUND`, `CUSTOMER_NOT_FOUND`, `IDEMPOTENCY_KEY_REUSED`, `IDEMPOTENCY_IN_PROGRESS`. Existing order messages unchanged; the server code `DUPLICATE_PAYMENT` unchanged.
- **Honest save text**: "Saved on this device ... not yet confirmed by the server" when the request was only queued (`result.offline`); "Collection recorded (receipt ...)" only when the server answered directly.
- **Decimal normalisation**: the sync engine reads only `id`, `receiptNo` and `status` from a response (all strings), so the string-versus-number difference between a first response and a replay never reaches it; statement balances are normalised in `selectableInvoices`.

## 4. M4.4.5A baseline assertions updated (the only edits to A)
Both edits are in `server/m445a-mobile-collection-guards.test.js`; the rest of the file (9 tests) is byte-identical.
1. **Creation screen baseline** (was `BASELINE (changes in B/C) the creation screen sends one invoice...`, now `the creation screen still sends ONE invoice, ONE customer and ONE amount ... (UPDATED in M4.4.5B ...)`).
   - Kept unchanged: the exact seven keys of the create call.
   - Old expectations, removed because B changed them: `!invoiceId.trim() || !customerId.trim() || !parsedAmount || parsedAmount <= 0`; `const parsedAmount = Number(amount)` ("no precision or outstanding check"); no `outstanding|statement` in the screen; a free-text invoice id accepted.
   - New expectations: `if (!customerRef || !selectedInvoice)` (both still required), `if (!check.ok)` (an invalid amount cannot be submitted), `invoiceId: selectedInvoice.id, customerId: customerRef, amount: check.amount` is what is sent, and **new** `doesNotMatch allocations|allow_on_account|auto_allocate` (still single-invoice only).
2. **D-A1** (was `BASELINE (defect D-A1, fixed in B)` asserting the defect; now `D-A1 FIXED in M4.4.5B`).
   - Old: `IDEMPOTENCY_IN_PROGRESS` 409 gives conflict `true`, transient `false`.
   - New: conflict `false`, transient `true`; plus **new** assertions that `{status:409, code:'DUPLICATE_PAYMENT'}` and `{status:409}` are still conflicts; the old last assertion (message alone does not make it a conflict) is kept.
**Detection check** (`evidence\mutation-checks.txt`, static files only, application files restored and compared identical to the snapshot afterwards): removing the required-customer-and-invoice guard fails the updated screen test; removing the exact-code exception fails the updated D-A1 test and the B classification test; making 409 non-terminal fails three tests (B, updated D-A1, existing "classification today"); re-adding a free-text invoice input, dropping the precision check and deleting the `DUPLICATE_PAYMENT` text each fail exactly the matching B test.

## 5. Tests
| File | Tests | Covers |
|---|---|---|
| `m445b-mobile-entry-guards.test.js` (20) | amount accepted exactly; required/numeric/positive; two-decimal precision rejected not rounded; above outstanding rejected (fil edge, float noise, string balances); no invoice; invoice selection (PAID, zero, cancelled, malformed); fresh/cached/stale/unknown; screen has no free-text ids and uses the statement; screen validation and disabled Save; freshness shown; single workflow and stable id preserved; honest save text; exact-code transient; other 409s terminal; bounded retry policy and manual retry; payload and key never changed on retry; exhaustion state and message; `DUPLICATE_PAYMENT` text; specific text for every code; M4.4.2 protections and scope limits | execute `collectionEntry.ts` and `syncEngine.ts` classifier/messages, static guards |
| `m445b-collection-entry-safety.test.js` (7) | E1 statement delivers id, invoice number, numeric outstanding, status, paid invoice absent; E2 stale cache accepted by client, refused by server (409, outstanding 30), nothing changes, fresh statement blocks it; E3 office-settled invoice refused (`INVOICE_ALREADY_SETTLED`); E4 limitation: another salesman's invoice listed, server 404; E5 every client-accepted amount stored exactly; E6 five in-progress retries with the same key and payload, nothing created, then one receipt after release; E7 other terminal results classified as conflicts | real API, scratch DBs, database assertions |
Failing-first evidence (`evidence\failing-first\`): on the unchanged code the guard file failed 18 of 20 (free-text invoice fields present, "Collection saved", `IDEMPOTENCY_IN_PROGRESS` terminal, no module); the entry-safety file failed to load (module absent). An earlier first red run had a test bug (constant-extraction regex) and is preserved in `run1-test-bug\`. During implementation two test-side issues were fixed (values built inside the `vm` need plain copies before deep comparison); no application code was changed to make a test pass.

## 6. Reliability results (raw: `evidence\reliability\`, `output-*.txt`, `summary-loop.txt`)
Runner: `strict445b.ps1` (explicit file list, typed counts, real exit codes, isolation preflight at start, end and verify; negative control of the checker passed).
| Gate | Result |
|---|---|
| Affected files (8 files, 113 tests) | **10 of 10 consecutive passes**, each `tests=113 pass=113 fail=0`, exit 0 (11:32 to 11:46) |
| Full isolated server suite (37 files, 358 tests) | **5 of 5 consecutive passes**, each `tests=358 pass=358 fail=0`, exit 0 (11:46 to 12:05); file count gated at 37 |
| Mobile typecheck / server typecheck / web typecheck | exit 0 / 0 / 0 |
| Lint (`npm run lint`, web only; the mobile app has no lint script) | exit 0, only the two pre-existing warnings; `tsconfig.json` sha unchanged (`29ca81d6fb83a312`) |
| Frozen files after the loop | 0 differences (21 files hashed before the loop) |
No failed run occurred in this loop. Earlier verification attempt 1 (`reliability-preflight-run1`) only differed by a cosmetic label in my runner, fixed and re-run.

## 7. Scratch-database isolation evidence
- Preflight (summary files): each probe, run through `scripts/run-tests.js`, reported `host=127.0.0.1 port=55436 database=vansales_t_<id> (url db = current_database()), DIRECT_URL=DATABASE_URL, system_identifier=7709887643912527906` at verify, loop start and loop end; the parent had `DATABASE_URL` and `DIRECT_URL` removed. 55436 is the scratch Docker container `vansales-m43a-pg15`; the other container (`vansales-db`) is on 5433.
- The runner (sha `0D849B9E4A3F8D38`, unchanged) refuses port 5432 and any non-local host, creates one new `vansales_t_*` database per file from the template and drops it afterwards. The project `.env` is only consulted by Prisma for variables that are not already set; every child gets `DATABASE_URL` and `DIRECT_URL` from the runner, and the probe's `current_database()` proves the effective target. `.env` was not modified.
- Each database test file also asserts its own database name (`^vansales_t_`), port and host in its `before` hook.
- After the runs the scratch cluster holds only `postgres`, `vansales_deploycheck`, `vansales_rehearsal` (both pre-existing, unused) and the template; no `vansales_t_*` leftovers.
- **Not accessed**: the real `vansales` database (see the unconfirmed incident above), production, the M4.4.1 scratch database.

## 8. Confirmations
- No database-capable test was run directly after the incident; all ran through the runner.
- M4.4.5A protections intact: the A contract file (31) is byte-identical and passed 15 of 15 runs; the A guard file passed with only the two documented edits; M4.4.2 (`m442`, `m441-collection-put`, `m441-pdc`, `receivables`) green in all 15 runs.
- No Git command, no production access, no schema or migration change, no server file changed.

## 9. Known limitations
- **Server-side stuck `IN_PROGRESS` keys are not repaired.** The server never clears an in-progress idempotency record by itself (M4.4.5A S14). The client now retries the same request a bounded number of times and then keeps it as a recoverable FAILED item with a clear message; if the server record is truly stuck, every retry returns the same 409. Fixing that needs a server-side change (expiry or cleanup), which is out of scope and not claimed.
- The statement lists **all** of the customer's open invoices, including another salesman's; the server then refuses it (404 `INVOICE_NOT_FOUND`) and the message says so. Filtering needs a server change.
- The form needs one online visit per customer to cache the statement; offline with no cached statement, nothing can be collected (no free-text bypass by design).
- CHEQUE-as-immediate-receipt remains (M4.4.5D). Salesman on-account visibility remains (C). Multi-line responses describe the first line (C).
- No mobile UI test runner: the screen is guarded statically and its logic is executed in tests, but never rendered.

## 10. Manual checklist and NOT RUN status
`M4_2_1_MOBILE_REGRESSION_MATRIX.md` section 7 adds D1 to D12 (invoice list with outstanding, banner states, amount rejections, honest save text, double tap, offline copy, stale-balance conflict, other salesman's invoice, manual retry, in-progress retry sequence). **All rows NOT RUN.** No emulator, device, browser or production testing was performed or is claimed.

## 11. Stop
M4.4.5B is complete and awaits your review. M4.4.5C, M4.4.5D and M5 are not started.
