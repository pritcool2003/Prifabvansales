# M4.4.2 Mobile collections integrity: Verify and Deposit removed (decision D1)

Date: 2026-11-20. Scope: remove the unsupported mobile Verify/Deposit actions only. No server change (the M4.4.1 guard is untouched), no web change, no migration, no new deposit or PDC workflow. The real `vansales` database was not connected to. M4.4.3 has not been started.
Disclosure: I ran `git status` once by mistake; it failed ("not a git repository"). No repository was created and nothing changed.

## 1. Inspection (before editing)
Searched all of `mobile-app/src` (screens, services, sync engine, navigation, `_archived`) for Verify/Deposit, `depositReference`, `status` payloads and any write to `/collections/<id>`.
| Location | Behaviour before |
|---|---|
| `screens/collections/CollectionsScreen.tsx` `handleVerifyCollection` (line 131) | `PUT /collections/:id` with `{status:'VERIFIED'}` |
| same file, `handleDepositCollection` (line 145) | `Alert.prompt` for a reference, then `PUT /collections/:id` with `{status:'DEPOSITED', depositReference}` |
| same file, JSX lines 475-519 | Verify button (status PENDING), Deposit button (PENDING or VERIFIED), read-only "Deposited" badge |
**No other caller exists.** `services/api.ts` has no collection PUT (its PUTs are customers, orders, journey stops); `syncEngine.ts` writes customers only; other screen-level PUTs are deliveries, orders, returns and vehicles. `NewCollectionScreen` only creates. The screen is reached only via `AppNavigator` ("Collections"). `registerPDC` in `api.ts` is an unused legacy helper and was left alone.

## 2. Change
File: `mobile-app/src/screens/collections/CollectionsScreen.tsx` (backup `D:\vsNG1\backups\m442-20261120\CollectionsScreen.tsx.orig`; diff in `evidence\CollectionsScreen.diff`).
| Before | After |
|---|---|
| Verify button, Deposit button, "Deposited" badge | none; each card ends with a small note "Verification and deposit are handled by the back office." (`testID="collection-backoffice-note"`) |
| `handleVerifyCollection`, `handleDepositCollection`, `Alert.prompt` | removed |
| `PUT /collections/:id` with `status` / `depositReference` (server answers 409 since M4.4.1) | no such request can be issued from the screen |
| unused styles `actions`, `actionBtn`, `actionText` | removed |
Unchanged: list loading (`GET /collections`, with the local data source first), filters, summary cards, status badge, amount, method, date, reference, notes, "+" to NewCollection, pull to refresh. No other file changed. No replacement action was added.

## 3. Tests
New file `server/m442-mobile-collections.test.js` (9 tests; runs in the normal server suite). Honest scope: the mobile app has **no UI test runner**, so part A is a **static source guard** (same convention as `m421.test.js`), not UI automation; part B runs against the **real API** on a scratch database.
| Test | Proves |
|---|---|
| A1 | the screen has no Verify/Deposit handler, label, `Alert.prompt`, PUT/PATCH/DELETE, `status: VERIFIED/DEPOSITED`, `depositReference`, request on `/collections/<id>`, or action styles |
| A2 | the only API call on the screen is the list read (`request(endpoint)`, `GET /collections`); the back-office note and its reason comment exist |
| A3 | read-only information is still rendered (amount, method, date, reference mapping, notes, status badge, "+" navigation, filters, refresh) |
| A4 | no file in `mobile-app/src` sends `depositReference` or writes (PUT/PATCH/DELETE/POST) to `/collections/<id>`, and no verify/deposit helper exists; `createCollection` still exists |
| A5 | sync unchanged: the sync engine still maps `collections` and applies server results; `NewCollectionScreen` unchanged in behaviour |
| A6 | no PDC/deposit screen was added; the collections screen references no PDC endpoint |
| B1 | the exact old payloads (`{status:'VERIFIED'}`, `{status:'DEPOSITED', depositReference}`) are refused 409 `COLLECTION_STATE_NOT_SUPPORTED`; the cheque reference `CHQ-987654`, all fields, PDC count (0) and the customer balance are unchanged |
| B2 | the supported mobile path: a collection pushed through `/api/sync/push` is created once, a replay returns the same receipt (`replayed: true`), amount/method/cheque reference preserved, no PDC, balance 150.00 |
| B3 | the salesman role cannot use PUT on collections (403); creation and the list still work |
**Original-code proof:** with the guards pointed (env `M442_MOBILE_SRC`, used only for this proof) at a copy of the mobile source with the original screen restored, **A1, A2 and A4 fail** and the other six pass (A3/A5/A6/B* describe behaviour that was already correct). Logs: `evidence\original-screen-guard-failure`. The server contract tests `m441-collection-put` (7) were re-run unchanged.

## 4. Results
| Gate | Result |
|---|---|
| Mobile typecheck (`tsc --noEmit`, `mobile-app`) | PASS (exit 0), run after the change and again at the end |
| Server typecheck (`tsc -p server/tsconfig.json`) | PASS (exit 0) |
| Web typecheck | NOT RUN: no web or shared file was touched |
| New file + `m441-collection-put`, 10 consecutive runs | **10 of 10** (16/16 each, 20 file-runs, 0 failures) |
| Full isolated server suite, 5 consecutive runs | **5 of 5**: 29 files, **255/255** tests each (180-239 s); was 28 files / 246 |
| Failures, retries, skips | none. During development: B2/B3 first failed because my fixture invoice did not belong to the salesman's order (a salesman may only collect against his own orders); fixed in the test, not the code |
| Runner | `scripts/run-tests.js --serial` on the scratch cluster (127.0.0.1:55436), one database per file; `vansales` never targeted |
| Mobile UI automation / emulator / device | **NOT RUN.** No UI test runner exists; the manual checklist is in `M4_2_1_MOBILE_REGRESSION_MATRIX.md` section 6, all rows "NOT RUN" |

## 5. Can an unsupported request still come from the mobile interface?
Statically: no. The handlers, buttons and prompt are gone, no other mobile file contains `depositReference` or writes to `/collections/<id>` (guard A4, run against the whole `mobile-app/src`), and the server independently refuses such requests (M4.4.1, B1). This is source-level evidence; **it has not been confirmed on an emulator or device**, and APKs installed before this change would still send the old requests (the server now answers 409, with no data change).

## 6. Remaining limitations
- Emulator checklist C1-C7 pending (no emulator execution in this milestone).
- The status filter chips (VERIFIED, DEPOSITED) and the "Verified / Pending" summary cards remain although collections carry no status: "Verified" shows AED 0.00 for server data. Cosmetic and misleading; not changed because D1 covers actions only.
- Mobile still cannot do multi-invoice or on-account collections or capture PDCs (M4.4.5 / D3); office-only PDC deposit/realize/bounce unchanged.
- The explicit `refNo` edit remains possible for back-office users (M4.4.1 limitation).
- The running dev API and any previously built mobile app must be restarted/rebuilt to pick up the M4.4.1/M4.4.2 changes.
- The `M442_MOBILE_SRC` override exists only for the proof; it is inert unless set.

## 7. M4.3 production-gating list (unchanged)
Node 18 EOL Docker image; Compose/PgBouncer untested; non-Windows hosts and arm64 untested; reconciliation FK `NOT VALID` and 84 missing FKs/schema drift; one unexplained earlier test failure (no recurrence); carried over: `.env` permissions, old JWT secret elsewhere, demo accounts' default password, physical-device testing, HTTPS/signing, production secret manager, production-size backup drills. Known limitations: non-transactional PO/EXP/CUST-generator/RT reservations; non-idempotent customer and van-transfer creation; manual customer-code collision blocks automatic creation.
