# M4.4.3 Return-to-credit-note workflow and web UI: implementation report

Date: 2026-11-20. Baseline: `M4_4_3_INSPECTION_REPORT.md`. Scope: S1-S3 server read-model changes, the web return and credit-note screens, a Playwright browser harness and specs. **No Git was used. The real `vansales` database and production were not touched. No migration or schema change. No mobile change. M4.4.4 has not been started.**

## 1. Gate summary
| Gate | Result |
|---|---|
| Affected server files, 10 consecutive runs (strict runner) | **PASS 10 of 10**: each run 6 files, 52/52 tests, exit 0 |
| Full isolated server suite, 5 consecutive runs | **PASS 5 of 5** (see 6.2 for a runner mislabel): each run 31 files, **270/270** tests, 0 failures, exit 0 |
| Browser suite (Chromium), 10 consecutive runs | **PASS 10 of 10**, each 8 passed / 0 failed / 0 flaky / 0 skipped |
| Each new server test proven to fail on the original code | **PASS for the contract file** (6 of 7 failed before S1-S3; the 7th is the independence test, which reads the S1 field). **NOT PROVEN for the static web guards** (see 9) |
| Web typecheck, server typecheck, mobile typecheck | PASS, PASS, PASS (exit 0) |
| Lint (`next lint`) | PASS (exit 0, only pre-existing warnings) |
| Frozen-source check | PASS: 22 source/test/harness files and the runner have identical SHA-256 before and after the loop (`evidence\reliability\frozen-hashes.txt`) |
| Manual browser testing by a person, emulator, physical device | **NOT RUN** (the browser evidence below is automated Chromium only) |
| Other `verify` steps (`test:smoke`, `audit:prod`, `audit:mobile`) | NOT RUN |

## 2. What was implemented
### Server (read-model only, no financial logic)
| # | Change | Files |
|---|---|---|
| S1 | `GET /api/returns` and `/:id` include `creditNote {id, number, status, totalIncVat}` through the existing `salesReturnId` relation (`null` before approval). No new credit-note creation path | `server/index.js` |
| S2 | Credit-note list and detail add `sales_return_id`, `sales_return_number`, `applied_amount`, `unapplied_amount` (AED) and `applied_amount_fils`, `unapplied_amount_fils` (integers). Computed on the server with `receivables.toFils/fromFils` and the same definition as `getCustomerBalance`: applied = active (not reversed) allocations; unapplied = total - applied for an **Approved** note only, 0 otherwise. The debit-note shape is unchanged | `server/services/noteService.js`, `server/routes/creditNotes.js` |
| S3 | `GET /api/invoices` honours `customerId` (both branches; a salesman stays limited to own invoices) and, only when `customerId` is given, includes `invoiceItems {id, productId, qty, price, product {id, name, itemCode}}`. Without `customerId` the payload and pagination are unchanged | `server/index.js` |
Size of the real change (ignoring line endings): `index.js` 44 lines, `noteService.js` 27, `creditNotes.js` 11.
### Web
`app/dashboard/returns/[id]/page.tsx` (credit-note card with link and amount, Pending Approval explanation, warning when the note is Rejected/Cancelled, role-aware Approve/Reject/Inspect, server messages with codes, re-entry guard, refetch after every attempt, invoice label fix; the inspection panel logic is unchanged and does not read the credit note). `returns/page.tsx` (invoiceNo, COMPLETED filter, credit-note badge). `returns/add/page.tsx` (repaired invoice list, required invoice, server errors, no double submit, opens the new return). `credit-notes/page.tsx` (rewritten: real statuses, filters, return and invoice links, applied and unapplied amounts, real Approve/Reject/Cancel, fake toast actions and dead links removed). New `credit-notes/[id]/page.tsx` (lines, totals from the server, linked return/invoice, balance card from the existing balance API). New `components/credit-note-actions.tsx` (shared action rules, double-click guard), `lib/workflow-permissions.ts` (role hints, status vocabulary, error formatter), `lib/api.ts` (+`updateCreditNoteStatus`, `getCustomerBalance`). No client-side financial arithmetic.
Decisions honoured: B3 (independence preserved; warning shown; no reversal) and B4 (permission matrix untouched; WAREHOUSE gains nothing).
### Browser harness (new)
`@playwright/test` **1.65.1** (devDependency, `package.json` +1 line; `package-lock.json` changed only by npm bookkeeping: alphabetical ordering and `devOptional` flags, no existing version changed). **Chromium 159.0.8154.6** (Playwright build 1255) installed to `C:\Users\prita\AppData\Local\ms-playwright` (about 744 MB including the headless shell, ffmpeg and winldd). Package manager: npm (existing `package-lock.json`).
Files: `playwright.config.js`, `e2e/harness/{env,seed,global-setup,global-teardown}.js`, `e2e/returns-credit-notes.spec.js`, `next.config.js` (+1 line: `distDir: process.env.NEXT_DIST_DIR || '.next'`, so the test web server never shares `.next` with a dev server). Scripts in `package.json` were not changed.

## 3. Tests added
**Server HTTP contract, `server/m443-return-credit-web-contract.test.js` (7):** S1 return carries the credit note (null, Pending Approval, Approved, none when rejected); S2 return link and amounts on list and detail agree, match the receivables balance, applied + unapplied = total (AED 20.00/11.50, then 24.25/7.25, in fils 2000/1150, 725); manual, rejected and reversed-allocation cases; debit-note shape unchanged; S3 customer isolation, invoice items and product fields, pagination; unfiltered list keeps its contract and no item payload; salesman scoping; full chain with role refusals (supervisor, auditor, salesman, warehouse), replays, inspection restocks once; independence (rejected note, inspection still works, no credit given).
**Static web guards, `server/m443-web-guards.test.js` (8):** role hints equal the server's permission matrix and `requireRole` list; the matrix itself is unchanged; real statuses, no fake actions or dead links; one status-changing call site; no second credit-note creation path; return screen rules; inspection independent of the credit note; no client arithmetic or currency conversion. *Static: they prove what the source contains, not what a browser shows.*
**Browser, `e2e/returns-credit-notes.spec.js` (8, real Chromium, real clicks and key presses):**
1. Create Return: customer-filtered invoice picker (the other customer's invoice is absent), return created, detail shown.
2. Return approval shows the Pending Approval credit note (AED 31.50), explanation, link; balance unchanged; DB: exactly one credit note, no allocation.
3. Credit-note approval: list shows Approved, applied 31.50, unapplied 0.00; detail net AED 73.50; DB: one allocation, one approval audit entry; cancellation not offered once applied.
4. Credit-note rejection: Rejected, warning on the credit note and on the linked return (still APPROVED), inspection still offered, balance 105.00, a later approval is refused.
5. Inspection: 2 saleable + 1 damaged, return COMPLETED, credit note still Pending Approval, stock buckets 2 and 1, replay refused 409 with no change.
6. Roles: supervisor sees no approve/reject/inspect actions anywhere, API refuses all three (403); admin positive control.
7a. Stale screen: approving an already approved return shows "Return is already APPROVED" with its code and refreshes to the real state; still one credit note.
7b. Duplicate clicks, **real interactions only**: a real double-click on Approve and a real double Enter on the confirm button (no `dispatchEvent` anywhere in the spec). The scratch database is the proof: one credit note for the return; status Approved; one allocation of 31.50; one `CREDIT_NOTE_APPROVED` audit entry; this note's unapplied amount 0.00 (note total 31.50 minus its active allocations, queried from the records); invoice outstanding 73.50 (105.00 minus the allocation); the customer's owed total 73.50 from the records (no other documents exist for that customer); the API agrees (invoiceOutstanding 73.5, net 73.5); exactly one `PUT` status request left the browser.
Screenshots (11, from the run archived in `evidence\reliability\browser-run-1-artifacts`, and `e2e-results\screenshots`): create return form/detail, return approved with pending note, credit note approved list/detail, return with rejected-note warning, inspection form/done, supervisor view, stale-approve error, duplicate-click result. Traces are kept only for failures.
Coverage honesty: tests 2-7 use seeded data created through the real server approval path; only test 1 creates a return through the UI. The suite runs against `next dev` (not a production build) in Chromium only. Nothing here is a manual or device test.

## 4. Financial and business-rule verification
Pending Approval notes carry no balance effect (balance 105.00 before and after return approval); approval counts once (105.00 to 73.50); allocation never double-counts (one allocation row, applied 31.50, unapplied 0.00); a rejected note leaves 105.00 and the return APPROVED; inspection and restocking are independent of the note and happen once; roles are refused by the server; VAT, numbering, permissions, stock posting and allocation code were not changed (diff review in 8). The M4.4.1 and M4.4.2 suites were part of every full run and passed.

## 5. Environment, isolation and safety (verified in code and by a listener check)
| Item | Evidence |
|---|---|
| Ports | API 3101, web 3100 (`env.js`); nothing listened on 3000, 3001, 3100 or 3101 after the loop. No dev server was running on 3000/3001 when checked during this milestone |
| Database | a throw-away `vansales_e2e_<id>` cloned from `vansales_test_template` on the scratch cluster (127.0.0.1:55436). `adminConnection()` refuses non-local hosts and ports 5432 and 5433 (the development cluster); the seed refuses any `DATABASE_URL` without `vansales_e2e_`; the spec's DB helper refuses non-e2e names; teardown drops only the recorded `vansales_e2e_` database |
| JWT | one random secret per run is passed to **both** the API (`JWT_SECRET: jwt`, line 42) and the web process (`JWT_SECRET: jwt`, line 51); `middleware.ts` verifies sessions with it. The web process receives no `DATABASE_URL` |
| Teardown | kills only PIDs recorded by the harness when it spawned the API and web processes (`pids.procs.push(child.pid)`), removes its own temp files and `.next-e2e` |
| Credentials | none in the repository: the scratch URL comes from `TEST_ADMIN_URL`; user passwords are random per run and live in a temp state file (mode 0600) that teardown deletes; a scan of new files found no credential literals |
| `vansales`, production, migrations, Git | untouched / none / none / none. `.env`, `prisma/`, Docker files and `private_uploads` content were not modified (no files in `private_uploads`) |
Files changed in the project since the start of this milestone (modification-time review): the web pages, `components/credit-note-actions.tsx`, `lib/api.ts`, `lib/workflow-permissions.ts`, `next.config.js`, `package.json`, `package-lock.json`, `playwright.config.js`, `e2e/*`, `server/index.js`, `server/routes/creditNotes.js`, `server/services/noteService.js`, `server/m443-*.test.js`, docs. **`tsconfig.json` was also modified, not by me:** Next.js added `.next-e2e/types/**/*.ts` to `include` when the test server started. I reverted exactly that line (copy of the modified file kept in the backup folder) and re-ran the web typecheck (exit 0). `e2e-results/` (reports, screenshots, traces of the last run) remains in the project.
Backups (`D:\vsNG1\backups\m443-20261120`): originals of `index.js`, `noteService.js`, `creditNotes.js`, `api.ts` (**reconstructed**: I edited it before backing it up, then removed the 13-line insertion to rebuild it; it differs from the current file only by that insertion), the four web pages, `next.config.js`, `package.json`, `package-lock.json`, `TESTING_STRATEGY.md`, `DEVELOPMENT_CHANGELOG.md`, the spec before the review rewrite, and all evidence folders.

## 6. Failures, deviations and harness fixes (nothing erased)
### 6.1 Failed runs, all preserved
| # | When | What failed | Root cause | Resolution |
|---|---|---|---|---|
| F1 | first loop, affected runs 1 and 2 (aborted after two runs; logs in `evidence\aborted-loop-1`) | `m443-return-credit-web-contract.test.js` failed to load: `SyntaxError: missing ) after argument list` (6 files, 45 of 46 tests) | my quoting slip in an edit of a test assertion (`customer's` inside a single-quoted string). It was missed because my earlier combined run passed the file list incorrectly to the wrapper (PowerShell bound only the first file), so only the guards file ran | syntax fixed; counts restarted from zero; the strict runner now enumerates the files explicitly, checks 6 files and 52 tests per run and every file's own count, and uses real exit codes. Those two runs are not counted |
| F2 | first browser run | global setup timed out: UI login never reached the dashboard | the web test process had no `JWT_SECRET`; `middleware.ts` verifies the session token with it and bounced every request to `/login` (API login itself returned 200) | the same random secret is now passed to the API and the web process. Found with a debug stack that printed the network and console, then removed |
| F3 | browser run 2 (3 failed) | tests 5 and 6 got HTTP 401 from the test helper; test 7b hung | the helper logged in again on every API call and hit the login rate limiter (no token returned, then 401); the 7b click on a button covered by the open modal never completed | tokens are cached per role (one login per role); the click was changed (see F4) |
| F4 | browser run 3 (1 failed) | 7b timed out although the credit note was approved | after the confirmation closed, the second synthetic `dispatchEvent('click')` waited for a button that no longer existed (default timeout = the test timeout) | superseded by the rewrite below |
| F5 | review: use of `dispatchEvent` | not a failure, a quality problem: synthetic events do not prove normal user interaction | | 7b rewritten with real Playwright interactions only (double-click, key presses) plus database proof. No `dispatchEvent` remains |
| F6 | browser run 5 (1 failed, archived in `evidence\browser-run-5-failed-7b`) | the rewritten 7b asserted that a real double-click dismisses the dialog | wrong assumption: the second click landed on the dialog, which stays open | the test now asserts at most one dialog and no request after the double-click, then cancels it |
| F7 | validation runs 6, 7 and 8 | none failed | | three consecutive 8/8 runs preceded the freeze |
### 6.2 Runner mislabel in the final loop
The five full-suite lines of `summary-loop.txt` read `FAILED: tests 270 != -1` and the final line says `AT LEAST ONE RUN FAILED`. This is a bug in my runner's check, not a test failure: the "expected tests" argument `-1` was passed as text and compared as text. The raw output of each run shows exit 0, 31 `ok` lines, no `FAIL` line and `tests=270 pass=270 fail=0`; I re-verified all five from the saved output files with a separate corrected check (results in the table above). The frozen runner was deliberately not edited during the loop.
### 6.3 Other deviations
`lib/api.ts` backup reconstructed (see 5). `tsconfig.json` side effect of the test server (reverted, see 5). Running the browser harness again will make Next.js re-add that `include` line; a one-line restore in the harness teardown is recommended (not done, because changing the frozen harness would restart the evidence). The scratch cluster's password had been lost earlier in this project, so a new random one was set on the scratch cluster only (stored outside the repository in the user's temp folder with restricted access).

## 7. Reliability evidence (strict runner, scratch cluster, files in `evidence\reliability`)
Frozen at 01:51:47 on 2026-11-20 (hashes in `frozen-hashes.txt`); loop 01:51-02:46. Per-run lines with start/end timestamps, exit code and counts are in `summary-loop.txt`; every run's full output is in `output-*.txt`.
| Phase | Runs | Result per run |
|---|---|---|
| Affected (6 files: 7 + 8 + 13 + 8 + 9 + 7 = 52) | 10 | exit 0, 52/52, 33-62 s |
| Full suite | 5 | exit 0, 31 files, 270/270, 257-316 s |
| Browser | 10 | exit 0, 8 passed, 1.7-2.9 min |
Pre-freeze validation: independent per-file runs and a combined run (all OK, 7/8/13/8/9/7 tests, 52 total), and three consecutive 8/8 browser runs.

## 8. Manual diff review (summary)
Server diffs are additive: three `include`/`select` additions, one `where` change for the invoice list, and a read-only financial-position mapper that reuses `receivables`. No change to approval, inspection, allocation, VAT, numbering, permissions or stock code (diff against the `.orig` backups; the permission matrix is asserted unchanged by the guards). Web diffs contain no financial arithmetic, no currency conversion, a single status-changing call site, role-aware actions, and server errors shown instead of generic ones. The harness contains no credentials and only touches resources it created.

## 9. Remaining limitations
- The static web guards were not shown failing on the original code (they target files that did not exist or were rewritten); their value is regression protection going forward.
- Browser coverage: Chromium only, `next dev`, seeded data for tests 2-7; no manual browser pass and no mobile/emulator/device testing.
- `GET /api/customers` and `/api/returns` remain first-page lists (50); the credit-note list is unpaginated.
- Rejecting or cancelling a credit note still does not reverse the return or posted stock (decision B3); the UI only warns.
- The credit-note status route still returns no error `code` (message only); the UI handles both shapes.
- WAREHOUSE still cannot open returns (decision B4).
- Harness teardown does not restore `tsconfig.json` (see 6.3).

## 10. M4.3 production-gating list (unchanged)
Node 18 EOL Docker base image; Compose/PgBouncer untested; non-Windows hosts and arm64 untested; reconciliation FK `NOT VALID`, 84 missing FKs and schema drift; one unexplained earlier test failure (not recurred in this milestone's loop); carried over: `.env` permissions, old JWT secret elsewhere, demo accounts' default password, physical-device testing, HTTPS/signing, production secret manager, production-size backup drills. Known limitations: non-transactional PO/EXP/CUST-generator/RT reservations; non-idempotent customer and van-transfer creation; manual customer-code collision blocks automatic creation.

## 11. Recommendation
Review this report. Suggested follow-ups, each needing your approval: restore `tsconfig.json` in the harness teardown (and re-run the evidence), then proceed to M4.4.4. Not started.
