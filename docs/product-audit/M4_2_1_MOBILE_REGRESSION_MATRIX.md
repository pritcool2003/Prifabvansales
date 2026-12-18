# M4.2.1 Mobile regression matrix

Date: 2026-11-19. Build under test: **x86_64 release APK built this milestone** from the current source (sha256 `1c7025abac9bd704…`, 36,031,210 bytes, signed with the M4.1 **test** key, `versionName 1.0.1`), pointed at a scratch API (`http://10.0.2.2:3001`, database `vansales_m421_emu` on the scratch cluster `localhost:55432`) through the insecure-API opt-in plus a temporary cleartext manifest overlay (overlay removed after the build; copy kept in `backups\m421-drill`). This APK is **not distributable**.

Environment: Android emulator `amp_cert_avd` (Android 15, x86_64). **No physical device was available. Every "Physical device" cell is NOT TESTED.** No emulator result is presented as a device result.

Column meanings. **Implemented**: code exists. **Automated**: covered by an executed automated test (`server/m421.test.js` etc.; mobile screens have no UI test runner, so mobile automated coverage is source-level guards plus pure-function tests). **Emulator**: I executed it by hand on the emulator in this milestone. **Physical**: executed on a real phone. **Production-ready**: all of the above plus production configuration. Nothing is production-ready: there is no HTTPS endpoint, no production signing key and no physical-device run.

| # | Workflow | Implemented | Automated-tested | Emulator-tested (this milestone) | Physical-device-tested | Production-ready |
|---|---|---|---|---|---|---|
| 1 | **New Order, synced customer, online** (customer pick, products, review totals, submit, queue, sync, server order, stock) | Yes | Yes: identity-helper tests, source guards, server refusal of a local id, server order/stock tests | **YES, passed** (section 2) | No | No |
| 2 | Customer ledger (`/mobile/customers/<server id>/ledger`) and pricing lookups from the New Order screen | Yes (server id) | Yes (source guard) | **YES**: both requests returned 200 for the server id (D1 produced 404) | No | No |
| 3 | Order history list after an order | Yes | Yes (stores the server customer id, source guard) | Orders appear in Sync Center as SYNCED; the Orders tab itself was **not** opened by hand | No | No |
| 4 | Collections: customer picker | Yes (server ref) | Yes (helper + source guard) | **YES** for the picker: tapping a customer fills the server id. Saving a collection was **not** run (no invoice exists in the scratch data to pick) | No | No |
| 5 | Returns: customer and product pickers | Yes (server ref) | Yes (helper + source guard) | **YES** for the pickers: server customer id and server product id filled. Saving a return was **not** run (no invoice) | No | No |
| 6 | Promotion customer scope in New Order | Yes (server id) | Yes (source guard) | Not exercised (no promotion with customer scope in the data) | No | No |
| 7 | **Safe logout** (count and types of unsynced items, explanation, Cancel, queue preserved) | Yes | Yes (source guards: no queue deletion in the logout path) | **YES, passed** (section 3) | No | No |
| 8 | Offline order, logout, login, synchronisation | Yes | Partly (server idempotency tests; the flow itself is emulator only) | **YES, passed** (section 3) | No | No |
| 9 | **Expired session**: 401 detected, sign-in-required message, queue kept, no retry loop, sign in again and resume | Yes | Yes (server 401 vs 403 test, source guards) | **YES, passed** (section 4) | No | No |
| 10 | 403 treated as a permission error, not as an expired session | Yes | Yes (server test + source guard) | HTTP level only: salesman gets 403 on an admin endpoint, 401 on missing/bad token (curl). The app screen for a 403 was not exercised | No | No |
| 11 | **Sync Center feedback**: retry started, in progress, succeeded, failed, pending count, supervisor conflict banner, no overlapping syncs | Yes | Source guards only | **YES, passed** (section 5) | No | No |
| 12 | Van stock conflict handling (offline order exceeding server van stock goes to Conflict, kept on device) | Yes (M4.1) | Yes (service tests) | **YES**: forced a real conflict, Conflict card with reason and action | No | No |
| 13 | Customer detail receivables | Yes (M4.1) | Yes | Not repeated this milestone (M4.1 evidence only) | No | No |
| 14 | Van Unload, Stock Count, End-of-Day, image upload | Yes | Yes (server tests) | **NOT TESTED by hand** | No | No |
| 15 | Bluetooth printing | No | No | No | No | No |
| 16 | ARM64 build running on a device | Build procedure only | Preflight (this milestone: passes with an HTTPS URL, overlay absent) | N/A (x86_64 emulator) | **NOT TESTED** | No |

## 1. Customer reference audit (Priority 1)
Rule: `id` of a WatermelonDB record exists only on this phone; `serverId` is the identifier the API understands. They are never interchangeable. Helpers in `mobile-app/src/services/customerIdentity.ts`: `getServerCustomerId`, `requireServerCustomerId` (throws for a customer that has not synced), `getServerRef` (for picker rows that may be local records or plain API rows).

| Place | Used before | Now |
|---|---|---|
| New Order submit payload (`customer_id`) and local order row | local id (**D1**) | server id; an unsynced customer is refused with a clear message |
| Customer ledger and customer pricing requests | local id (404) | server id |
| Pricing map lookup in the local database (`customer_prices.customer_id`) | local id | server id |
| Order history (`orders.customer_id` of the local row) | local id, inconsistent with orders pulled from the server | server id, same as pulled orders |
| Customer outstanding balance on the review screen | read from the local record or the ledger (the ledger call was broken) | ledger by server id |
| **Promotion customer scope** (`PromotionEngine` compared the local id with server ids in `customerIds`) | local id: **same defect class, found in this audit** | server id |
| **Collections picker** (`NewCollectionScreen`) | `item.id` (local) when a customer was picked from the list: **same defect class, found in this audit** | `getServerRef` |
| **Returns pickers** (`NewReturnScreen`): customer **and product** | `item.id` (local) for both: **same defect class, found in this audit** | `getServerRef` (also for the product id) |
| Customer detail, route stops, visits, online (preview/web) screens | already server ids (API rows) | unchanged; web `CreateOrderScreen.web.tsx` is online-only and uses API rows |
| `DevOfflineTestScreen` | server ids from API rows (development harness) | unchanged |
Not audited: screens in `_archived`.

## 2. New Order on the emulator (Priority 1 acceptance)
Executed steps and what was observed:
1. Fresh install of the new APK, login `raj@vansales.com`, automatic initial sync: "3 customers, 2 products, 2 van lines".
2. Dashboard > New Order > customer "Emu Grocery One" (a local record) > 4 x Bottled Water (AED 1.50) and 2 x Orange Juice (AED 6.50).
3. Review screen: gross 19.00, VAT 0.95, **grand total 19.95**, projected balance 19.95, limit 5,000.00. Server log: customer ledger and pricing requests for the server id returned **200** (before the fix: 404).
4. Confirm: "Order Created". Sync Center shows 1 pending (the order is queued; it is pushed on the next sync cycle, here triggered with "Sync Now"). Log: `SYNC_ITEM_SUCCESS action=create table=orders`; no `CUSTOMER_NOT_FOUND`.
5. **Scratch database check**: one order `SO-25-00001`, `customer_id` equals the server id of "Emu Grocery One", `status CONFIRMED`, `order_type VAN_SALE`, total **19.95**, `salesman` = Raj; order items 4 x water @1.50 and 2 x juice @6.50 with the server product ids; van stock water **48 -> 44**, juice **48 -> 46**; stock ledger has two `SALE` rows (4 and 2, source VAN, reference ORDER).
Observation recorded, not changed: after "Order Created" the order stays Pending until the next sync cycle (manual "Sync Now" or the next background trigger); it is not pushed at that instant.

## 3. Logout protection (Priority 2)
Airplane mode on; order for "Emu Grocery Two" (3 x water, total 4.73) created offline. Profile > Logout showed: **"1 unsynced transaction", "- 1 orders", "Logging out does NOT synchronise this work. It stays on this device and will sync after you sign in again (same account, with a connection)."**, buttons **Cancel** and **Log out anyway**. Cancel kept the user on the Profile screen, still signed in. "Log out anyway" returned to the login screen. Airplane mode off, login again: the queued order synchronised automatically; database now has `SO-25-00002`, customer "Emu Grocery Two", total 4.73, van water stock 44 -> 41. Nothing was deleted from the queue at any point.
Not tested: logout with several different transaction types at once (only orders were queued); logout while mid-sync.

## 4. Expired session (Priority 3)
Order for "Emu Cafe Three" (2 x juice, 13.65) queued offline. The API was restarted with a different `JWT_SECRET` (all stored tokens now invalid, including the refresh token), network restored. Observed: the app returned to the sign-in screen with **"Your session has expired. Sign in again to continue. Work saved on this device is kept and will sync after you sign in."** The server saw 5 requests in total (1 dashboard, 1 session, 2 refresh attempts, no further traffic in the following 30 s): no retry loop. Signing in again resumed synchronisation: `SO-25-00003`, total 13.65, van juice stock 46 -> 44. HTTP level: a salesman calling an admin endpoint gets **403**; a missing or invalid token gets **401**; the app only treats 401 (after a failed token refresh) as expiry.
Not tested: natural expiry of the 15-minute access token with a still-valid refresh token (the refresh path is existing M4.1 behaviour); a 403 shown inside the app.

## 5. Sync Center (Priority 4)
Observed on screen: pending counter (1 while queued), **"Sync in progress…"** with the Sync button disabled, **"Sync succeeded at <time>"**, **"Retry started…"** then "Retry finished at <time>", **"Sync failed: Network request failed. Pending work is kept."** (API stopped), and the conflict banner **"1 item need review by a supervisor. They are kept on this device and are not lost."** plus the Conflict card (reason "Insufficient van stock on server…", action text, Retry and Discard). A conflict was produced for real: an offline order for 5 water, then the van stock in the scratch database set to 0 before reconnecting. Overlap protection: three rapid taps on Sync Now produced **one** `SYNC_STARTED`; two rapid taps on Retry produced one.
Retry on a conflict re-enters Conflict while the cause persists (expected; the supervisor must resolve it). Cosmetic, open: the banner prints "need" for a count of 1 ("1 item need review"); it should read "needs". Not changed, so the tested APK matches the documented source.

## 6. M4.4.2 addition: Collections screen without Verify / Deposit (decision D1) - EMULATOR CHECKLIST, **NOT EXECUTED**
Status: **pending**. No emulator or device run was performed in M4.4.2 (the mobile app has no UI test runner). Evidence so far is source-level only (`server/m442-mobile-collections.test.js` part A, a static guard) plus real-API checks of the removed requests (part B). Row 4 of the matrix above (Collections) is unchanged: customer picker emulator-tested in M4.2.1; saving a collection still not run by hand.

Preconditions: release or debug APK built from the current source, an API on a **scratch** database with one customer, one invoice and at least one collection of each method (CASH, CHEQUE with a reference, BANK_TRANSFER); login as a salesman; note the API log.
| # | Step | Expected | Result |
|---|---|---|---|
| C1 | Open More > Collections (or the Collections route) | list loads; each card shows number, customer, method, amount, date, reference (if any), status badge | NOT RUN |
| C2 | Look at every card, for every status filter | **no Verify button, no Deposit button, no "Deposited" badge/button**; each card ends with "Verification and deposit are handled by the back office." | NOT RUN |
| C3 | Tap the card body, the status badge and the amount | nothing opens a prompt or sends a request | NOT RUN |
| C4 | Watch the API log while using the screen (filters, pull to refresh) | only `GET /api/collections` requests; **no `PUT /api/collections/<id>`** | NOT RUN |
| C5 | Pull to refresh and switch method/status filters | list refreshes; cheque reference unchanged in the list and in the back office | NOT RUN |
| C6 | Tap "+" and record a collection for the invoice (online, then offline and sync) | created once; receipt number after sync; list shows it; no duplicate after a second sync | NOT RUN |
| C7 | In the web back office, open the same cheque collection | reference and amount exactly as before; no PDC created by the mobile app | NOT RUN |
Known cosmetic limitation (not changed in M4.4.2): the status filter chips and the "Verified / Pending" summary cards still exist; real collections carry no status, so "Verified" shows AED 0.00 and everything counts as pending.

## 7. M4.4.5B addition: safe single-invoice collection entry and sync safety - EMULATOR CHECKLIST, **NOT EXECUTED**
Status: **pending**. No emulator or device run was performed in M4.4.5B. Evidence is source-level and logic-level only (`server/m445b-mobile-entry-guards.test.js` executes `collectionEntry.ts` and the classifier and message code of `syncEngine.ts`; `server/m445b-collection-entry-safety.test.js` runs against the real API on a scratch database). C6 above (record a collection online, then offline and sync) is superseded by D1 to D12 below; C1 to C5 and C7 still apply.

Preconditions: debug or release APK from the current source; an API on a **scratch** database with one customer in the salesman's territory that has (a) an OPEN invoice of AED 100 owned by that salesman, (b) a PARTIALLY_PAID invoice, (c) a fully PAID invoice, and (d) an open invoice owned by another salesman; login as that salesman; note the API log.
| # | Step | Expected | Result |
|---|---|---|---|
| D1 | New Collection: type a customer search, pick the customer | the open invoices appear; each shows invoice number, **outstanding amount**, status and age; the PAID invoice is not listed; there is no free-text invoice or customer id field | NOT RUN |
| D2 | Online: look at the banner above the invoices | green banner "Balances loaded from the server (time)" | NOT RUN |
| D3 | Select the AED 100 invoice; type 100.01 | red message that the amount cannot exceed AED 100.00; Save disabled | NOT RUN |
| D4 | Type 10.005, then 0, then -5, then 1,5, then abc | each rejected with its own message; **no rounding**; Save disabled | NOT RUN |
| D5 | Type 10.05 and Save (online) | alert "Saved on this device" (not "saved") unless the build posts directly, then "Collection recorded"; one `POST /api/sync/push` (or `/collections`); one receipt in the back office for 10.05 | NOT RUN |
| D6 | Tap Save twice quickly | one collection, not two | NOT RUN |
| D7 | Switch to airplane mode, open the same customer again | amber banner "Offline copy from (time) ... may be out of date; the server checks the amount again"; a copy older than a day is labelled stale | NOT RUN |
| D8 | Offline: record a collection for AED 20, go online, sync | item becomes synced once; no duplicate after a second sync | NOT RUN |
| D9 | Stale balance: with a cached statement showing AED 100, record AED 80 offline; in the web back office record AED 70 on that invoice; go online and sync | the item shows a conflict whose text explains the three possible causes of DUPLICATE_PAYMENT; no second receipt; the customer statement is unchanged by the mobile item | NOT RUN |
| D10 | Choose the other salesman's invoice (it is listed by the statement) and sync | conflict "invoice not found under your account"; nothing recorded | NOT RUN |
| D11 | On a sync-issues item in conflict: read the text, press Retry | the same request id is sent again (API log); a business conflict returns to conflict, no new receipt | NOT RUN |
| D12 | In-progress key (needs a server-side test hook, scratch only): the server answers 409 IDEMPOTENCY_IN_PROGRESS | the item stays failed with automatic retries spaced 30 s, 1 min, 2 min, 4 min, 8 min; after the fifth it shows the "automatic retries used up" text and a Retry button; the payload and request id are unchanged | NOT RUN |
Known limitation: the statement lists all of the customer's open invoices, including other salesmen's (D10); a server key left IN_PROGRESS is not repaired by retrying (see `M4_4_5B_IMPLEMENTATION_REPORT.md`).

## 8. M4.4.5B-S1 addition: sync lifecycle hardening - EMULATOR CHECKLIST, **NOT EXECUTED**
Status: **pending**. No emulator or device run was performed. Evidence is source-level and executed-logic only (`server/m445s1-sync-lifecycle.test.js`).
Preconditions: two accounts A and B on one device and API (scratch database only), A with several queued collections and orders, a way to slow the API (for example a proxy delay) to hold a request in flight.
| # | Step | Expected | Result |
|---|---|---|---|
| S1 | A starts a sync with a slow API; press Logout during the first request | the button shows "Signing out..." and the waiting text; credentials stay until the request settles; after 10 s no further queued item starts; sign-out completes only when the in-flight request has settled | NOT RUN |
| S2 | Logout while idle | immediate | NOT RUN |
| S3 | Press Logout twice | one wait, one sign-out | NOT RUN |
| S4 | While logout is waiting, try to sign in as B | the sign-in waits for the logout to finish; no request for A's queue uses B's token | NOT RUN |
| S5 | Sign in as B with A's items queued, then sync | A's items are not sent and are not changed (queue unchanged); the sync message says N items belong to another account | NOT RUN |
| S6 | Offline: save a collection, an order, a return, a settlement, a visit; sign out and in; sync | each exists once with its queue row; no record without a queue row | NOT RUN |
| S7 | Make the account unknown (stored profile removed, support build only) and try to save a collection | "Sign in again before saving" and no record is created | NOT RUN |
| S8 | Sign out during the pull stage | the pull stops at the next page; nothing from A's response is written after the sign-out | NOT RUN |
| S9 | Sync status and the logout dialog | counts are only the signed-in account's work; other accounts appear only as generic "held" counts | NOT RUN |
