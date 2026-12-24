# M4.4.5 Inspection Report: Mobile Collections Parity (inspection and scope only)

Date: 2026-11-20. Status: **inspection only. Nothing was implemented.** M4.4.4 is approved and closed. M4.4.5 is not approved.
Evidence labels used: **VERIFIED** (traced to implementation or existing test source), **PARTIALLY VERIFIED**, **NOT VERIFIED**, **NOT SUPPORTED** (the implementation explicitly refuses it). "Inference" marks reasoning that is not backed by a trace or a test.

## 1. Executive summary
- The **server already supports much more than the mobile app uses**. `POST /api/collections` and the sync entity `collections` accept a legacy single-invoice shape, an extended multi-invoice `allocations[]` shape, `auto_allocate` (FIFO), `allow_on_account`, and a pure on-account receipt (no invoice). Amounts are handled in integer fils, allocations are validated against each invoice's outstanding balance, and replays are idempotent per `clientRequestId`. (VERIFIED, `server/services/collectionService.js`, `server/services/receivables.js`, `server/routes/sync.js`.)
- The **mobile app only sends the legacy single-invoice shape**, one invoice per collection, with an invoice and customer both required by the form. It cannot express multi-invoice, partial-plan, auto-allocate or on-account collections. (VERIFIED, `NewCollectionScreen.tsx`, `services/api.ts` `createCollection`.) So multi-invoice and on-account parity needs **no new financial model and, for creation, no server change**.
- **PDC capture from mobile is not possible today**: no screen calls it, the only helper (`registerPDC`) targets the legacy `POST /api/credit/pdc` without an idempotency key, and **`pdcs` is not a push-enabled sync entity** (`executeOperation` answers 501), so an offline PDC cannot be queued. Offline PDC capture needs a small server change plus a local table (decision required, see section 12).
- Findings that matter for safety, in order:
  1. **Unclear success**: the form says "saved locally and queued", but the invoice picker lists every invoice including PAID ones and shows no outstanding balance. A collection on a settled or over-paid invoice is rejected at sync (409) and ends in the queue as `conflict` while the local row stays `PENDING_SYNC`. (VERIFIED by source.)
  2. **A CHEQUE collected from the van is posted as an immediate receipt** (reduces the invoice at once). The server only redirects to PDC when the date is more than 24 h in the future; mobile always sends "now". (VERIFIED.)
  3. **Salesmen cannot see their own on-account receipts**: every salesman-scoped list filters through `invoice.order.salesmanId`, which a receipt with no invoice can never satisfy. (PARTIALLY VERIFIED: the filter is in the source; the exclusion is Prisma relation-filter semantics, inference, no test.)
  4. **`IDEMPOTENCY_IN_PROGRESS` (409) is classified as a terminal conflict** by the mobile sync engine, although it is transient. (VERIFIED by source; real-world likelihood NOT VERIFIED.)
  5. **PDC capture has no due-date rule** on the server (any parseable date, including past dates, is accepted). (VERIFIED.)
  6. The native Collections list **reads only the local database**; server-side collections are never pulled, so history is empty after a reinstall or on a second device, and local rows show the customer as "Unknown". (VERIFIED by source for the data path; the "Unknown" display is inference from the mapping code.)
- **Recommendation**: more decisions are needed only for the PDC part. The creation, multi-invoice and on-account work can be approved separately as M4.4.5A-C, with the server visibility defect (finding 3) raised as a decision (section 12). Details in sections 13 to 18.

## 2. Scope and safety statement
Read-only inspection of source, tests and existing reports, plus this Markdown report. **No Git command was run. No database was connected to (not the real `vansales`, not the M4.4.1 scratch database, not any other).** No test, migration, seed, smoke script, emulator or device run was performed; no service was started or restarted; no dependency was touched; no source, test, schema, configuration or existing report was changed. One `node -e` command loaded the pure module `server/services/permissionMatrix.js` to print which roles hold `collection:create/view/update` (no database, no network, no file written). No secret, token or customer data appears here. Test names below come from reading test sources; **no test result is claimed**.

## 3. Architecture and relevant file inventory (all paths relative to the repository root)
### Mobile (active unless noted)
| File | Responsibility |
|---|---|
| `mobile-app/src/screens/collections/CollectionsScreen.tsx` | List screen. Status chips (`PENDING, VERIFIED, DEPOSITED, FAILED`), method chips, summary cards, "+" opens `NewCollection`, read-only back-office note (M4.4.2). Data via `fieldDataSource.getCollections()` (local) with online fallback (`apiClient.request('/collections')`). |
| `mobile-app/src/screens/collections/NewCollectionScreen.tsx` | Creation form: free-text Invoice ID and Customer ID plus pick lists, amount, method (`CASH, CHEQUE, BANK_TRANSFER, CARD`), reference, card fields packed into the reference string, notes. `submit` lines 72-107. |
| `mobile-app/src/navigation/AppNavigator.tsx` (lines 16-17, 232-233) | Registers `Collections` and `NewCollection`. No role check found. |
| `mobile-app/src/screens/more/MoreScreen.tsx` (line 9) | Menu entry to `Collections`. |
| `mobile-app/src/services/api.ts` | `createCollection` (lines 638-674): builds the payload (`customer_id, invoice_id, method, amount, ref_no, collected_at, notes, clientRequestId, deviceTimestamp`), writes the local row, queues `collections`, triggers sync when online; online-only runtime (web / Expo Go) posts `/collections` with `X-Client-Request-Id`. `registerPDC` (lines 782-787, exported at 1021): legacy `/credit/pdc`, **unused by any screen**. `creditAPI.getStatement` (lines 1006-1018): authoritative per-customer statement with offline cache, used by `CustomerDetailScreen`. |
| `mobile-app/src/services/fieldDataSource.ts` | `getInvoices()` always online (`/mobile/invoices`); native `getCollections()` reads the local repository; online `getCollections()` reads `/mobile/collections`. |
| `mobile-app/src/repositories/FieldOperationsRepository.ts` (lines 34-71) | `getCollections`, `createCollection` (local row, `status = 'PENDING_SYNC'`, empty `serverId`/`receiptNo`). |
| `mobile-app/src/database/models/Collection.ts`, `schema.ts` (lines 245-262) | Local `collections` table: `server_id, client_request_id, customer_id, invoice_id (required string), method, amount, ref_no, receipt_no, status, notes, collected_at, synced_at, created_at`. No allocation, on-account or PDC fields. Schema version 1 (`database/migrations.ts` explains that a change needs a version bump plus a migration step). |
| `mobile-app/src/services/syncEngine.ts` | Queue and push. `processQueueItem` (260), `executeSyncAction` (332, `POST /sync/push`, `retries: 0`), `queueSync` (419), `getProcessableQueueItems` (604, FIFO), `isNetworkOrTransientError` (633), `isBusinessConflict` (646), `getConflictDetails` (729), `applyServerResultInTx` (763; collections at 779-788). No pull of collections. |
| `mobile-app/src/screens/dev/DevOfflineTestScreen.tsx` | **Dev-only harness**: queues three collections (single-invoice, an on-account bank transfer with no invoice, another single-invoice). It shows the on-account shape is already reachable through `collectionsAPI.create` when `invoice_id` is omitted, but no production screen does this. |
| `mobile-app/src/services/__tests__/syncEngineValidation.ts`, `database/__tests__/migrationsIntegrity.ts` | Validator modules (not wired to an npm script; how they are run is **NOT VERIFIED**). They check FIFO, backoff, classification, labels, schema alignment. |

### Server (active)
| File | Responsibility |
|---|---|
| `server/index.js` lines 1795-1935 | `POST /api/collections` (idempotent), `GET /api/collections`, `GET /api/collections/pdc` (legacy list of CHEQUE collections dated in the future), `GET /api/collections/:id`, `PUT /api/collections/:id` (only `refNo`/`collectedAt`; M4.4.1 guards), `PATCH /api/collections/pdc/:id/clear` (410, replaced). Line 3611: legacy `POST /api/credit/pdc`. Lines 614-615 mount `/api/pdcs` and `/api/receivables`. |
| `server/services/collectionService.js` | `createCollection` (183-229), `postReceipt` (66-174), `applyOnAccount` (232-295), `reverseCollection(sInTx)` (301-336). |
| `server/services/receivables.js` | fils maths, `invoicePaid/Outstanding`, `planAllocation` (54-107). |
| `server/services/pdcService.js` | `receive` (67-113), `deposit`, `realize`, `bounce`, `cancel`, `list`, `get`. |
| `server/routes/receivables.js` | `/api/pdcs` routes (lines 20-49) and `/api/receivables/collections/:id/{apply,reverse}`, `/customers/:id/balance`. |
| `server/routes/sync.js` | `POST /api/sync/push` (321-382) and `executeOperation` (384-423). `collections` is push-enabled; **`pdcs` is not**. |
| `server/services/idempotencyService.js` | `executeIdempotent` (47-149). |
| `server/services/syncConflictService.js` | `assertCollectionCanSync` (75-116). |
| `server/routes/mobile.js` | `/mobile/invoices` (458-477), `/mobile/collections` (535-552), `/mobile/customers/:id/ledger` (207-261), `/mobile/customers/:id/statement` (266-284). |
| `prisma/schema.prisma` | `Collection` (531-560), `PDC` (1632-1665), `CollectionAllocation` (1668-1686), `IdempotencyRecord` (1835-1857). |

**Legacy / not active for this scope**: `GET /api/collections/pdc` (legacy list), `PATCH /api/collections/pdc/:id/clear` (410), `POST /api/credit/pdc` (compatibility path; still reachable and the one `registerPDC` uses), and the mobile `registerPDC` helper (no caller).

## 4. Mobile collection workflow (as implemented)
1. The form loads customers (local repository) and invoices (`/mobile/invoices`, online only, errors swallowed to `[]`). When offline the invoice pick list is empty; the Invoice ID can still be typed by hand.
2. Picking an invoice sets the customer from the invoice when it carries one; picking a customer uses `getServerRef` and refuses a customer that has not been synchronised (M4.2.1 fix).
3. `submit`: requires invoice, customer and `Number(amount) > 0`. No precision check, no upper bound, no outstanding check.
4. `createCollection` writes the local row, queues a `collections` operation with a stable `clientRequestId` created once, and triggers a sync when online.
5. The user sees "Collection saved ... queued for sync" regardless of whether the server will later accept it.
6. Sync: `POST /api/sync/push` with the same `clientRequestId` on every retry. Success writes `serverId`, `receiptNo`, `status = result.status || 'SYNCED'`. A server rejection with 400/404/409/422 or a known code becomes queue status `conflict` (never retried); other failures become `failed` with exponential backoff.
7. Methods offered: CASH, CHEQUE, BANK_TRANSFER, CARD. The server also accepts UPI. For CHEQUE the form takes only a free reference; **the server does not require cheque number or bank** for this method (its own comment in `collectionService.js` line 200).

## 5. Server API contract findings
All routes are authenticated. Roles: see section 9.

| Endpoint | Request (accepted) | Response | Validation / errors | Financial effect | Replay |
|---|---|---|---|---|---|
| `POST /api/collections` (index.js 1795) and sync entity `collections` | `customer_id` or `customerId` (required), `method` (CASH, CHEQUE, UPI, CARD, BANK_TRANSFER; normalised), `amount` (> 0, rounded to 2 dp), `invoice_id`/`invoiceId`, `ref_no`/`refNo`, `collected_at`/`collectedAt`, `allocations: [{invoice_id, amount}]`, `auto_allocate`, `allow_on_account`, `clientRequestId` | HTTP 201: the **first** Collection row with `outstandingBalance` (first invoice only) and `receipt: {receiptNo, allocations, onAccount, lines}` | 400 `INVALID_COLLECTION`, 400 `INVALID_METHOD`, 400 `PDC_REQUIRED` (CHEQUE dated > 24 h ahead), 400 `INVALID_ALLOCATION`/`DUPLICATE_ALLOCATION`/`ALLOCATION_EXCEEDS_RECEIPT`, 404 `CUSTOMER_NOT_FOUND`/`INVOICE_NOT_FOUND`, 409 `DUPLICATE_PAYMENT` (also returned for "exceeds outstanding"), 409 `INVOICE_ALREADY_SETTLED` (single-invoice shape), 409 `UNALLOCATED_REMAINDER` (amount larger than the allocations when on-account is not allowed) | One Collection row per allocated invoice plus one on-account row (`invoiceId = null`) for any remainder. Invoice status recomputed under `SELECT ... FOR UPDATE`. Audit row and outbox event per line. | `executeIdempotent`: same key and same body returns the stored response (`replayed: true`); same key with a different body 409 `IDEMPOTENCY_KEY_REUSED`; a first call still running 409 `IDEMPOTENCY_IN_PROGRESS`; a FAILED record re-runs. The key is stored on the **first line only**. |
| `POST /api/sync/push` (sync.js 321) | `operations[]` of `{entity, action: 'create', clientRequestId, payload}` | 200 or 207 with per-operation `status: synced \| failed`, `statusCode`, `code`, `replayed`, `resource` | Only `create` is implemented (501 otherwise); entities not in the switch give 501. | Same as above for `collections` | Same idempotency wrapper |
| `GET /api/collections`, `/:id` (index.js 1815-1884) | filters `customer_id`, `method`, pagination | rows with customer and invoice | Salesman filter: `invoice.order.salesmanId = me` | none | n/a |
| `GET /api/mobile/collections` (mobile.js 535) | `limit` | `{data: rows}` (no `status` field; `Collection` has no status column) | same salesman filter via `scopedCollectionWhere` (60-64) | none | n/a |
| `GET /api/mobile/invoices` (458) | `limit` | invoices with order, customer, items, **raw `collections`** | scoped to the salesman's orders; **no status filter, no computed outstanding** | none | n/a |
| `GET /api/mobile/customers/:id/statement` (266) | none | `getCustomerStatement`: balance, aging, `openInvoices[{outstanding, status, ...}]`, `unappliedReceipts[{unapplied}]`, `unappliedCredits`, `pdcInHand` (all computed in fils on the server) | 404 outside the salesman's customer scope | none | n/a |
| `POST /api/receivables/collections/:id/apply` (receivables.js 54) | `allocations: [{invoice_id or debit_note_id, amount}]` | applied lines and `unappliedAfter` | 404 not an on-account receipt, 409 `EXCEEDS_UNAPPLIED`, 409 `PDC_NOT_REALIZED`, 409 over-outstanding | creates `CollectionAllocation` rows; balance moves only when applied | not idempotent-keyed (locks and unapplied check protect it) |
| `POST /api/receivables/collections/:id/reverse` | `reason` required | `{reversed}` | 409 `PDC_LINKED`, 409 `COLLECTION_SETTLED` | soft-deletes lines, reopens invoices | n/a |
| `POST /api/pdcs` (receivables.js 31; **idempotent**) | `customer_id`, `cheque_no`, `bank_name`, `amount`, `due_date` (all required), optional `allocations[]`, `image_url`, `clientRequestId` | 201 PDC row, status `PENDING` | 400 `INVALID_PDC`, 400 `INVALID_ALLOCATION`/`ALLOCATION_EXCEEDS_RECEIPT`, 404 customer / foreign invoice, 409 `DUPLICATE_CHEQUE` (same customer, cheque no., bank, status not CANCELLED/BOUNCED) | **none**: a PDC in hand creates no Collection and does not change any balance (shown separately as `pdcInHand`) | idempotent per key; also duplicate guard |
| `POST /api/credit/pdc` (index.js 3611, legacy) | same body | 200 PDC row | same | same | **no idempotency key is passed**; only the duplicate-cheque guard protects a retry |
| `POST /api/pdcs/:id/{deposit,realize,bounce,cancel}` | various | updated PDC | `COLLECTION_UPDATE` only; deposit before due date 409 `PDC_NOT_DUE` | realize posts the receipt exactly once | locked per PDC |

Trace for creation: route handler -> `executeIdempotent` -> `collectionService.createCollection` -> (legacy single only) `assertCollectionCanSync` (check outside the transaction) -> transaction `postReceipt` (`assertCustomerAccessible`, `lockInvoices`, `loadEligibleInvoices`, `planAllocation`, `reserveDocumentNumber('RC')`, `collection.create` per line, `refreshInvoiceStatus`, audit, outbox). VERIFIED by reading.

## 6. Multi-invoice and on-account findings
| Question | Server | Mobile |
|---|---|---|
| One invoice | Supported (legacy shape; amount may not exceed the outstanding) | Supported (the only shape) |
| Several invoices in one receipt | **Supported** (`allocations[]`, one row per invoice, one receipt number with `-2`, `-3` suffixes, duplicates in the list rejected) | **Not available** (form, payload and local row hold one invoice) |
| Partial amount per invoice | **Supported** (explicit amounts; remainder rejected unless on-account is allowed) | Partial against one invoice only |
| Auto-allocate (FIFO oldest first) | **Supported** (`auto_allocate`) | Not available |
| Leave an unapplied / on-account balance | **Supported** (`allow_on_account`, or a request with no invoice and no allocations is a pure on-account receipt) | Not available in the UI (only the dev harness) |
| Later application of on-account money | **Supported office-side** (`/api/receivables/collections/:id/apply`, role ADMIN/ACCOUNTANT) | **NOT SUPPORTED on mobile** (and should stay office-only, see section 16) |
| Over-allocation | Rejected (fils arithmetic; per invoice and per receipt) | No client-side guard; no outstanding shown |
| Rounding / precision | Server rounds to 2 dp and compares in integer fils (tests cover float drift) | `Number(text)`; no decimal-place limit or locale handling |
| Outstanding display | Statement endpoint computes exact outstanding per open invoice | Picker shows `grandTotal` or customer name only; `/mobile/invoices` has no outstanding field |
| Allocations through offline creation | Preserved if sent (the payload is forwarded unchanged to `createCollection`) | Local row and payload have no allocation field |

Customer ledger effect (VERIFIED, `receivables.js` lines 135-176): `netBalance = invoice outstanding + approved debit notes - unapplied on-account receipts - unapplied credit notes`; on-account receipts reduce the customer balance when recorded, and invoice status moves only when allocated. Credit-note rule D5 is unaffected by this milestone.

Salesman restrictions (VERIFIED, `collectionService.js`): the customer must be in the salesman's territory, and a salesman may allocate only to invoices whose order belongs to them (`loadEligibleInvoices`). A pure on-account receipt only needs the territory check.

## 7. PDC capture findings (D3 preserved)
- **Server contract**: `POST /api/pdcs` accepts capture from a salesman (test `capture by the salesman (D3)` in `m441-pdc.test.js`), requires customer, cheque number, bank name, amount and due date, stores `PENDING`, never posts money, never touches balances, optionally stores an allocation plan applied only on realization. Territory scope applies to salesmen. (VERIFIED.)
- **Date rules**: only "parseable". There is **no future-date rule on capture** (a past due date is accepted). Deposit is refused before the due date. The only date rule near collections is `PDC_REQUIRED` (CHEQUE collection dated more than 24 h ahead). (VERIFIED. This is a contract gap to decide, not a change to make here.)
- **Mobile**: no UI. `registerPDC` exists but nothing calls it, points at the legacy endpoint and sends no key. The Collections screen guard `A6` in `m442-mobile-collections.test.js` checks only `CollectionsScreen.tsx`; it does not forbid the `registerPDC` helper in `api.ts` (VERIFIED by reading the test).
- **Offline**: `executeOperation` has no `pdcs` case and `mapTableToSyncEntity` has no PDC table, so an offline-queued PDC cannot be pushed (501). The local database has no PDC table. Offline PDC capture therefore requires a server change (one switch case) and a local schema change (version bump plus migration). Online-only capture through `POST /api/pdcs` needs neither. (VERIFIED.)
- **Retry safety**: `/api/pdcs` is idempotent per key and has the duplicate-cheque guard (tests `capture is idempotent per clientRequestId`, `capture validation ... duplicate cheque`). The legacy route lacks the key.
- **Accidental lifecycle actions**: none exist in mobile source (no deposit, realize, bounce or cancel call; `A4` guards writes to `/collections/<id>`). Server side, those actions need `collection:update` (ADMIN, ACCOUNTANT), so a salesman token is refused (test `back-office actions are refused for salesmen and warehouse staff`). **Residual risk, not a lifecycle action**: collecting a CHEQUE as an ordinary collection is treated as cash (section 1, finding 2).

## 8. Offline synchronization and financial integrity
Lifecycle: form -> `FieldOperationsRepository.createCollection` (local row `PENDING_SYNC`) -> `queueSync` (queue row with one `clientRequestId`, stored payload) -> `executeSyncAction` -> `/api/sync/push` -> `executeIdempotent` -> `postReceipt` -> response -> `applyServerResultInTx` (queue `synced` and local row updated in one local transaction).

| Aspect | Finding |
|---|---|
| Idempotency key | Created once in `createCollection`, reused for every retry, also sent as header and in the body. Server replays the stored response. (VERIFIED; server replay in `m442` B2 and `m441-pdc` idempotency test.) |
| Timeout after a server commit | Retry with the same key and body returns the stored result: no duplicate. Stored payload is stable (including `deviceTimestamp`), so the request hash matches. (VERIFIED by reading; no sync-engine test replays this.) |
| Force close mid-sync | `initialize()` resets stale `syncing` rows to `pending`; the replay is safe. (VERIFIED by source and `syncEngineValidation.ts` intent; not run.) |
| Duplicate submit from the form | `saving` flag blocks double taps only while the call runs; the key is created per `createCollection` call, **so two separate taps create two local collections and two keys** (two real receipts). No dedupe by content. (VERIFIED by source.) |
| Partial multi-line receipt | One transaction, all lines or none. |
| Local reconciliation | Only `serverId` (first row), `receiptNo`, `status`, `syncedAt` are written. `receipt.lines`, `allocations`, `onAccount` are ignored; the server response has no `status`, so the local status becomes `SYNCED`. Fine for the single-invoice shape; **insufficient for multi-line receipts**. |
| Local success vs server rejection | Yes: the alert reports success; a later 409 (settled invoice, exceeds outstanding, duplicate reference) leaves the queue row `conflict` and the local row `PENDING_SYNC`. The user finds out in the sync-issues area. `getConflictDetails` has text for `DUPLICATE_PAYMENT`/`INVOICE_ALREADY_SETTLED`, which also covers the misleading "exceeds outstanding" case (the server uses the `DUPLICATE_PAYMENT` code for it). |
| Transient 409 | `IDEMPOTENCY_IN_PROGRESS` (409) is routed to `conflict` by the status rule (409 is terminal). If a request was left `IN_PROGRESS` by a crash the server never clears it (only FAILED records re-run), so the same key is rejected on every retry. Likelihood NOT VERIFIED; the code path is VERIFIED. |
| Repeated sync after success | Safe: queue row is `synced`; a manual repush replays. |
| Balance consistency | Server recomputes from rows (paid, allocations, credits); locks per invoice serialise concurrent receipts (test `concurrent payments cannot overpay one invoice`). |
| Retry flag | `retries: 0` on the push call; the engine owns the backoff (30 s to 30 min). |
| Pull | Collections are in the bootstrap payload (`sync.js` 178, 233, 292) but the engine does not pull them into the local table. Local history = this device's own queue only. |

## 9. Role and permission findings (server side authoritative)
Printed from `permissionMatrix.js` (VERIFIED):
- `collection:create`: ADMIN, ACCOUNTANT, SALESMAN. (Not WAREHOUSE, SUPERVISOR, AUDITOR.)
- `collection:view`: ADMIN, ACCOUNTANT, SUPERVISOR, SALESMAN, AUDITOR.
- `collection:update` (edit refNo/collectedAt, apply on-account, reverse, **all PDC lifecycle actions**): ADMIN, ACCOUNTANT.
- PDC capture (`POST /api/pdcs`) uses `collection:create`; PDC list/get use `collection:view`, and salesmen only see cheques they captured.
- Salesman data scope: customer territory, own-order invoices for allocation, own-order invoices in collection lists (the on-account exclusion in finding 3).
Mobile UI: no role-aware logic found in the Collections screens or navigation (only a `role` type in the auth context); the app is built for the salesman. The server refuses lifecycle actions for that role, and the mobile app contains no control for them. Permissions are not changed by this proposal.

## 10. Existing tests and validation coverage (read from source; none executed in this inspection)
Commands (project scripts): `node scripts/run-tests.js --serial <file>` for isolated server files (`npm run test:server:serial` for all); `npm run typecheck:mobile` (= `npm --prefix mobile-app run typecheck`); `npm run typecheck`; `npm run lint`. No mobile UI/emulator runner exists; `mobile-app/package.json` has only `typecheck`.
| File | Tests (names abbreviated) | Covers |
|---|---|---|
| `server/m442-mobile-collections.test.js` | A1-A6 static guards (no Verify/Deposit, only list read on the screen, rendering, no `/collections/<id>` writes, sync mapping intact, no PDC on the screen); B1 removed requests refused; B2 push creates once, replay same receipt, amount/method/reference kept; B3 salesman cannot PUT, list works | the single-invoice mobile contract through `/api/sync/push` |
| `server/m441-collection-put.test.js` | 7 tests incl. `DEFECT GUARD (mobile Verify / Deposit)` and access | `PUT /api/collections/:id` |
| `server/m441-pdc.test.js` | capture by salesman (D3), validation, idempotent capture, due-date deposit rule, role refusal, transition matrix, realize once, clipping, bounce paths, cancel, list/get, `PDC_REQUIRED` | full PDC lifecycle over HTTP |
| `server/receivables.test.js` | planAllocation (fils, FIFO, explicit validation), partial then full payment, overpay rejected, concurrent payments, post-dated cheque rejected, auto-allocate with on-account then applied, pure on-account receipt, reversal, PDC paths | server allocation maths and invariants |
| `mobile-app/src/services/__tests__/syncEngineValidation.ts` | FIFO, backoff, classification, labels (one collection label check) | validator module, not wired to a script |
| `mobile-app/src/database/__tests__/migrationsIntegrity.ts` | schema/model/migration alignment | validator module |
| `docs/archive/product-audit/M4_2_1_MOBILE_REGRESSION_MATRIX.md` section 6 | emulator checklist C1-C7 | **NOT EXECUTED** (all rows NOT RUN); saving a collection was never run by hand |
**Not covered anywhere**: multi-invoice or on-account creation through `/api/sync/push` (server unit coverage exists for `POST /api/collections`, not for the sync path with those shapes), replay of a multi-line receipt, `IDEMPOTENCY_IN_PROGRESS` handling, sync-engine collection reconciliation, salesman visibility of an on-account receipt, mobile outstanding display, any mobile UI behaviour.

## 11. Capability gap matrix
| ID | Capability | Server support | Mobile support | Offline support | Gap | Risk | Evidence |
|---|---|---|---|---|---|---|---|
| 1 | Single-invoice collection | Supported | Supported (form) | Supported (queue + replay) | Picker lists PAID invoices, no outstanding shown; typed IDs allowed | Medium: success message then 409 at sync | VERIFIED |
| 2 | Multi-invoice collection | Supported (`allocations[]`) | Not available | Payload would forward unchanged; local row cannot hold it | Whole mobile path | Medium | VERIFIED (server), VERIFIED (mobile absent) |
| 3 | Partial invoice allocation | Supported | Partial amount against one invoice only | Same as 1 | No allocation plan, no outstanding guard | Medium | PARTIALLY VERIFIED |
| 4 | On-account collection | Supported (no invoice / `allow_on_account`) | Not available (dev harness only) | Local schema requires `invoice_id` string | UI, local row; salesman cannot list it back | High if added without fixing visibility | PARTIALLY VERIFIED (visibility is inference) |
| 5 | Future-dated cheque / PDC capture | Supported (`POST /api/pdcs`, idempotent) | Not available | **NOT possible**: `pdcs` not push-enabled; no local table | UI, sync entity, local table, due-date rule | High | VERIFIED |
| 6 | Offline collection creation | n/a | Supported | Supported | Invoice list needs connectivity (typed ID only when offline) | Medium | VERIFIED |
| 7 | Offline retry and duplicate prevention | Key replay, hash check | One key per `createCollection` call | Same key on every retry | Two taps = two receipts; in-progress 409 treated as terminal | Medium | VERIFIED (code), NOT VERIFIED (runtime) |
| 8 | Invoice/customer balance reconciliation | Server computes everything (fils) | Shows no outstanding; local status not reconciled to allocations | Statement is cached offline | No outstanding in the collection flow; first-line-only reconciliation | Medium | VERIFIED |
| 9 | Collection status display | No status column | Local `PENDING_SYNC/SYNCED`; chips and cards use dead statuses | Local only | Misleading chips ("Verified" total always 0); server rows show `PENDING` | Low-Medium | VERIFIED (documented in M4.4.2 as known cosmetic) |
| 10 | Role-aware mobile actions | `collection:create` ADMIN/ACCOUNTANT/SALESMAN; lifecycle ADMIN/ACCOUNTANT | No role logic; no lifecycle controls | n/a | None needed for lifecycle; none to add | Low | VERIFIED |
| 11 | Error and conflict recovery | Distinct codes returned | Conflict screen text for 2 codes only; new allocation codes fall to the generic text | Conflict rows are terminal | Messages for `UNALLOCATED_REMAINDER`, `ALLOCATION_EXCEEDS_RECEIPT`, `PDC_REQUIRED`; in-progress retry | Medium | VERIFIED |
| 12 | Mobile regression coverage | Strong server tests | Static guards only; emulator checklist NOT RUN | none | No automated mobile UI/sync-engine tests for collections | Medium | VERIFIED |

## 12. Risks and unresolved questions
Risks: findings 1-6 in section 1; CHEQUE-as-cash from the van; a local-schema change affects every installed device (version bump plus migration, and the file `database/migrations.ts` documents there is no migration history); no mobile UI test runner, so the UI part stays at typecheck plus a manual checklist (D4).

Decisions needed before implementation (not assumed):
1. **Server defect, on-account visibility**: may M4.4.5 change salesman collection scoping so a salesman sees receipts they received (for example by `receivedById`) in `/api/collections`, `/api/mobile/collections` and the dashboard total? Without it, on-account collection from mobile would be invisible to the person who collected it.
2. **CHEQUE method on the van**: keep CHEQUE as an immediate receipt (today), restrict it, or route all cheque capture through PDC with a due date? D3 only covers post-dated cheques.
3. **PDC offline**: online-only capture (no server change) or offline capture (add a `pdcs` push entity, local table, schema version bump)?
4. **PDC due-date rule**: reject past or today's due dates on capture (server change) or accept as is?
5. **Local model**: one local row per receipt with an `allocations` JSON and nullable `invoice_id` (schema version bump, migration) or keep the local row as a summary and carry allocations only in the queued payload?
6. **Scope of statement use**: may the collection form depend on `/mobile/customers/:id/statement` (already used offline-cached by the customer screen) for outstanding balances?

Unverified items: runtime behaviour of the mobile app (no emulator or device run, none authorised), WatermelonDB handling of an omitted `invoice_id`, the on-account exclusion (inference), how the validator modules are run, any test result.

## 13. Recommended M4.4.5 scope
**Must-have**
| Item | Problem | Likely files | Server | Mobile | Offline / sync | Integrity risk | Tests | Acceptance |
|---|---|---|---|---|---|---|---|---|
| M1 Safe single-invoice entry | success message for collections the server will reject; no outstanding shown | `NewCollectionScreen.tsx`, `services/api.ts`, optional small helper | none (reuse statement endpoint, decision 6) | pick open invoices with outstanding from the cached statement; refuse amount > outstanding; limit to 2 dp; keep typed IDs out | cached statement; offline still queues | amount clipping must mirror the server (server stays authoritative) | static guards, unit test of the amount validator, contract test through sync push | no PAID invoice selectable; over-outstanding blocked before queueing; server still the authority |
| M2 Multi-invoice and on-account creation | no way to split a receipt or leave an unapplied balance | `NewCollectionScreen.tsx`, `services/api.ts`, `FieldOperationsRepository.ts`, `Collection.ts`, `schema.ts`, `migrations.ts` (per decision 5) | none for creation; **decision 1 for visibility** | allocation rows with per-invoice amounts, "remainder on account" toggle, send `allocations[]` and `allow_on_account` | reconcile `receipt.lines/onAccount` into the local row | duplicate keys, partial amounts, unapplied remainder shown correctly | new server contract tests through `/api/sync/push` (multi-line, replay, on-account, over-allocation), sync-engine reconciliation checks | one key, one receipt however many lines; invoices never exceed outstanding; unapplied amount equals server `onAccount` |
| M3 Sync safety | transient 409 treated as terminal; new error codes unexplained | `syncEngine.ts` | none | treat `IDEMPOTENCY_IN_PROGRESS` as retryable; add messages for the allocation and PDC codes | classification unit checks | none financial | extend `syncEngineValidation.ts`-style checks and static guards | in-progress 409 retried with backoff; no code falls to the generic message |

**Should-have**: status display cleanup (replace dead status chips and the "Verified" card with `PENDING_SYNC / SYNCED / conflict`, show customer name for local rows); a guard against two taps creating two receipts (confirmation summary and a short disable after save); PDC capture (below) once decisions 2 to 4 are made.

**PDC capture (conditional, separate step)**: online-only first needs no server change; offline needs the `pdcs` sync entity (one case in `routes/sync.js`), a local table and migration, and `/api/pdcs` (not the legacy endpoint) with a key. Only after decisions 2 to 4.

## 14. Proposed incremental plan (illustrative; each step independently reviewable)
- **M4.4.5A** contract and offline-safety tests first: server contract tests for the extended shapes through `/api/sync/push` and salesman visibility of on-account receipts (expected to expose finding 3), static mobile guards, sync-engine classification checks. No behaviour change.
- **M4.4.5B** safe single-invoice entry (M1) plus sync safety (M3).
- **M4.4.5C** multi-invoice and on-account (M2), after decisions 1 and 5; includes the server visibility fix if approved.
- **M4.4.5D** PDC capture, only after decisions 2 to 4.
- **M4.4.5E** closure: regression of M4.4.2 behaviour, emulator checklist update (still NOT EXECUTED unless authorised), report.

## 15. Measurable acceptance criteria (none marked passed here)
| Criterion | Required evidence |
|---|---|
| No duplicate collection after retry or repeated sync | server contract test: same key pushed twice and after a simulated timeout creates rows once; DB counts of collections and receipt numbers |
| Server and mobile agree on status | reconciliation check: local status derives from the server response; checklist row on an emulator (NOT RUN unless authorised) |
| Allocations never exceed outstanding | contract tests with over-allocation and concurrent receipts; mobile unit test of the client check; DB invoice status and sums |
| Customer ledger and invoice balances stay consistent | before/after `netBalance`, invoice outstanding and receipt sums asserted in the scratch DB |
| Unapplied amounts shown accurately | on-account receipt: server `unappliedReceipts` equals what mobile displays; applies later only from the office |
| PDC capture follows the server contract | contract test with required fields, duplicate cheque, replay; no Collection row and no balance change |
| No mobile deposit/realize/bounce/cancel | static guard over `mobile-app/src` for `/pdcs/:id/<action>` and legacy clear; server refusal test for a salesman |
| Existing offline workflows keep working | full server suite, `typecheck:mobile`, M4.4.2 tests A1-A6 and B1-B3 unchanged |
| Role restrictions enforced server-side | tests for create allowed (ADMIN, ACCOUNTANT, SALESMAN) and refused (WAREHOUSE, SUPERVISOR, AUDITOR); lifecycle refused for salesman |
| No regression to M4.4.2 | `m442-mobile-collections.test.js` and `m441-collection-put.test.js` unchanged and green |

## 16. Explicit exclusions and non-goals
No Verify or Deposit actions (D1). No mobile deposit, realize, bounce or cancel for PDCs (D3). No mobile on-account application: `apply` stays office-only (`collection:update`). No warehouse transfer work (D2). No credit-note or return changes (D5 stands). No permission-matrix change. No new financial model, accounting posting or general-ledger work. No web UI work. No M5. No claim of emulator or device testing.

## 17. Inspection limitations and items requiring authorization
- Mobile runtime behaviour, WatermelonDB behaviour for omitted fields, and the on-account list exclusion were not executed: **NOT VERIFIED - requires separate authorization** (an emulator or a scratch database run).
- No test was run; all test statements describe what the source asserts.
- How the two mobile validator modules are run was not determined.
- Server behaviour under a crash that leaves an idempotency record `IN_PROGRESS` was traced in code only.
- The M4.4.1 scratch database and any database were not used.

## 18. Final recommendation
**Ready for separate implementation approval of M4.4.5A (tests) and M4.4.5B (single-invoice safety and sync safety).** M4.4.5C needs decisions 1 and 5; M4.4.5D needs decisions 2 to 4, including a server change if offline capture is wanted. No implementation was started.

## Files created or modified by this inspection
Created: `docs/archive/product-audit/M4_4_5_INSPECTION_REPORT.md`. Modified: none. No Git command, no production or `vansales` access, no database connection.
