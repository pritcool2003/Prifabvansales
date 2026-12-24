# M4.4 Phase 0: Web and mobile workflow gap assessment

Date: 2026-11-19. **Inspection only.** No source file, migration or database was changed; no Git; no production access; `vansales` untouched. Evidence is static code reading (routes, services, web pages, mobile screens, sync engine, test files). Nothing was run in a browser, emulator or device, so **no physical-device or UI behaviour is claimed**; findings marked "verified by reading" are code facts, not runtime observations.

Legend: **Complete** = screen and server rule both work as intended. **Partial** = works for a subset. **Missing** = no screen. **Broken** = a screen exists but its action does not do what it says or corrupts data.

## 1. Summary matrix

| # | Workstream | Server | Web | Mobile | Worst finding |
|---|---|---|---|---|---|
| 1 | Multi-invoice collections / on-account | Complete | Complete | **Partial** (single invoice only) | Mobile cannot allocate across invoices or take on-account cash |
| 1b | Mobile collection list actions | n/a | n/a | **Broken** | Verify / Deposit buttons send `status`, which the server ignores; "Deposit" writes into `refNo` and overwrites the receipt reference |
| 2 | PDC lifecycle | Complete | Complete | **Missing** (legacy `registerPDC` API method only, no screen) | Mobile post-dated cheques are recorded as ordinary collections |
| 3 | Sales returns: create | Complete | Complete | Complete (offline queued) | none |
| 3 | Returns: approval | Complete | Complete | **Partial/Risky**: list has Approve/Reject buttons | Mobile approval creates a "Pending Approval" credit note that nothing in any client approves (see 7) |
| 3 | Returns: inspection / restock | Complete (stock moves only here) | Complete (detail page) | **Missing** | Mobile users may believe approved = stock restored; it is not |
| 4 | Van unload | Complete | Complete | Complete (offline, idempotent) | Duplicated client validation |
| 4 | Stock count (reconciliation) | Complete | Complete | Complete (offline, idempotent) | Duplicated client validation; no web review of mobile-originated counts beyond reconciliation list |
| 5 | End-of-day settlement | Complete | Complete (approve/reject) | Complete (queued via sync) | Detail and recount flow on mobile not verified |
| 6 | Warehouse transfer: create/approve/dispatch/cancel | Complete | Complete | Missing (out of mobile scope) | none |
| 6 | Warehouse transfer: **receive** | Complete, cumulative partial receipt (`items[].receivedQty`) | **Partial**: Receive button sends `{}` so it can only receive everything dispatched | **Missing producer**: sync entity `transferReceipts` exists, no screen creates it | Partial receipt and shortage resolution cannot be performed from any client |
| 6 | Pre-sales orders | Complete (PRE_SALE type, approval, allocation, pick, deliver in `/inventory/fulfillment`) | Fulfilment page exists | Order type selectable through `order_type` | Mobile pre-sale offline path and server stock reservation not verified end to end |
| 7 | Credit notes | Complete (create, status, apply, print) | **Partial**: list + add only | **Missing** | Dead links, status vocabulary mismatch, no approve/apply UI outside the receivables page |
| 7 | Debit notes | Complete (create, status, print) | **Partial/Broken**: list + add; "record payment" and "send reminder" are toasts only | **Missing** | Buttons imply an action that does not happen |
| M4.3G gaps | OB ALIGN | Complete (admin only, advisory lock) | UI has Mode select (NEW_ONLY/ALIGN) | n/a | Zero dedicated tests |
| M4.3G gaps | Partial-receipt transfers | see above | see above | see above | Zero dedicated tests |
| M4.3G gaps | Return approval/inspection/restock | Complete | Complete | see above | Zero dedicated tests |

## 2. Workstream detail

### 2.1 Collections and on-account receipts
- **Chain.** Web `app/dashboard/collections/add/page.tsx` -> `POST /api/collections` -> `collectionService.createCollection` (legacy single invoice, manual `allocations`, `auto_allocate`, `allow_on_account`, pure on-account; methods CASH, CHEQUE, UPI, CARD, BANK_TRANSFER; future-dated cheque rule) -> `Collection`, allocation rows, customer ledger. Receivables page uses `POST /api/receivables/collections/:id/apply|reverse` and the statement endpoint.
- **Mobile.** `NewCollectionScreen` requires an `invoiceId`; offline create goes through the sync entity `collections` (idempotent by `clientRequestId`). No allocation, no auto-allocate, no on-account, no PDC route.
- **Broken (verified by reading).** `CollectionsScreen` Verify/Deposit calls `PUT /api/collections/:id` with `status` and `depositReference`. The server (`server/index.js` ~1892-1925) accepts only `refNo` (also read from `depositReference`) and `collectedAt`; `status` is ignored and amount/method changes return 409. So "Verify" is a silent no-op and "Deposit" overwrites the receipt reference. This is a financial and audit-integrity defect and the top priority.
- **Duplicated client logic.** Web decides PDC routing for post-dated cheques; mobile has none (server rule remains authoritative).
- **Tests.** `receivables.test.js` covers server allocation. No HTTP test of the mobile PUT behaviour, no UI test.

### 2.2 PDC lifecycle
- Server `/api/pdcs` (list, get, create, deposit, realize, bounce, cancel) is complete; bounce can create a bounce-charge debit note (`noteLifecycleService.createBounceChargeNote`). Web `collections/pdc/page.tsx` is complete.
- Mobile has no PDC screen. `POST /api/credit/pdc` calls `pdcService.receive` (legacy). `PATCH /api/collections/pdc/:id/clear` returns 410 (retired).
- Decision needed: is PDC capture on the van in scope, or office-only? Recommendation: office-only for deposit/realize/bounce, optional mobile capture of the cheque as PDC when the cheque date is in the future.

### 2.3 Sales returns, approval, inspection, restocking
- **Server flow (verified by reading).** create -> `approveSalesReturn` (financial only: creates a credit note in "Pending Approval", no stock) -> `inspectSalesReturn` (only place stock changes; per-item bucket quantities saleable/damaged/expired must sum to the returned quantity; requires APPROVED; status COMPLETED; idempotent ledger keys). `PUT /api/returns/:id` and `PATCH /api/returns/:id/status` both delegate to `approveSalesReturn`; other statuses answer 409 `STATUS_CONTROLLED`.
- **Web.** list, add, `[id]` with approve and inspect. Complete in code; browser behaviour not exercised.
- **Mobile.** create and list (offline queued). `ReturnsScreen` offers Approve/Reject (`PUT /returns/:id`), requiring `RETURN_APPROVE`. No inspection screen. Status colours include `PROCESSED`, which the server never produces (COMPLETED is used): vocabulary mismatch.
- **Gap.** The credit note created on approval is in "Pending Approval" and no client UI moves it to "Approved" except the generic `PUT /credit-notes/:id/status` API (no screen). The customer ledger effect of an approved-but-unapproved credit note must be confirmed by a server test before UI work.
- **Tests.** Parts in `inventory.test.js`/`m3.test.js`; no dedicated approval/inspection/restock suite (M4.3G item 5a).

### 2.4 Van unload and stock counting
- Mobile `StockScreens.tsx` + `stockOps.ts` queue `van_unloads` and `van_stock_counts` offline with a cached van-stock snapshot and depot warehouse id (`vanStockSnapshot:v1`, `depotWarehouseId:v1`); sync handlers `inventoryService.unloadVan` and `stockLedgerService.createReconciliation`. Web has unload and reconciliation pages.
- Risk: client `validateUnload`/`validateCount` duplicate server rules and the snapshot can be stale; the server must remain authoritative and its rejections must surface to the user as conflicts (engine treats 400/404/409/422 as non-retryable).
- `VanStockScreen` explicitly refuses ad-hoc transfers and points to the load request workflow (correct).

### 2.5 End-of-day settlement
- `DayEndScreen` syncs pending orders, payments, visits and returns, then submits via `settlementsAPI.submit`; offline it is queued as the `settlements` sync entity. Server: create, update-as-recount, submit, approve, reject; web settlements page approves/rejects.
- Not verified: recount round trip on mobile, what the mobile user sees after a rejection, handling of a settlement queued while other entities fail to sync.

### 2.6 Transfer receipt and pre-sales orders
- Warehouse transfers: server receive is **cumulative and idempotent** (`receivedQty` may only increase, over-receipt -> 409 `OVER_RECEIPT`, empty body = receive all dispatched, status PARTIALLY_RECEIVED with shortage list, `resolve` closes it). The web Receive action posts `{}`, so partial receipt is reachable only through the API. Mobile has no screen that produces `transferReceipts`.
- Pre-sales: server `orderService` supports `PRE_SALE` and `OFFICE`; approval reserves warehouse stock (auto-allocation); `/api/inventory/fulfillment` provides allocate, pick, deliver. Mobile `CreateOrderScreen` passes `order_type`. Not verified: what mobile shows for pre-sale credit checks and promotions offline, and how a pre-sale order reaches the delivery screen.

### 2.7 Credit and debit notes
- Server: `/api/credit-notes` and `/api/debit-notes` (list, get, create, print, `PUT /:id/status` ADMIN/ACCOUNTANT); `POST /api/receivables/credit-notes/:id/apply` (used by the receivables page, which is the only place applying a credit note exists in the UI).
- Web `credit-notes/page.tsx` and `debit-notes/page.tsx`: statuses typed 'Issued' | 'Applied' | 'Cancelled' (server uses 'Pending Approval', 'Approved', etc.); links to `/dashboard/credit-notes/:id` and `/edit/:id` lead nowhere (only `page.tsx` and `add/` exist); debit-note "record payment" and "send reminder" only show toasts.
- Mobile: no screen.

## 3. Web vs mobile differences
| Capability | Web | Mobile |
|---|---|---|
| Collection allocation modes | all | single invoice |
| PDC | full | none |
| Return inspection | yes | no |
| Credit/debit note screens | list/add | none |
| Transfer receipt (partial) | full only | none |
| Offline | no (online only) | collections, returns, unload, counts, settlement, orders, visits, expenses |
| Validation | server errors | duplicated client checks for unload/count, VAT and promotions (parity tests exist for the latter two) |

## 4. Client logic that should stay server-authoritative
1. Allocation planning and PDC routing (web decides cheque routing; keep as a hint, server must enforce).
2. `validateUnload` / `validateCount` on mobile (acceptable as UX pre-checks; server must be the only enforcer and its codes must be shown).
3. Return state vocabulary (`PROCESSED`, 'Issued', 'Applied') in clients that the server never emits.
4. Any client-side calculation of credit-note effect on customer balance.
5. Mobile Verify/Deposit state shown locally without server confirmation.

## 5. Existing test coverage
- Server: 22 files / 184 tests (isolated PostgreSQL per file): receivables, inventory, m3, numbering, concurrency, security, vat, etc. Strong server integration/HTTP coverage; no dedicated suites for PDC lifecycle HTTP, return approval/inspection/restock, partial-receipt transfers, OB ALIGN, credit/debit note status lifecycle, or the mobile `PUT /collections/:id` contract.
- Smoke scripts: `scripts/phase*-smoke.js` (API level). Mobile: `scripts/device-framework-smoke.js`, `ops-framework-smoke.js`, typechecks. **No browser test runner (no Playwright/Cypress config) and no mobile UI test runner.** No physical-device validation exists and none is claimed.

## 6. Risks per workstream
| Workstream | Risk | Affected files (expected) | Test need |
|---|---|---|---|
| 1b Mobile collection actions | High (financial / audit) | `mobile-app/.../CollectionsScreen.tsx`, `server/index.js` PUT /collections, possibly `collectionService` | HTTP contract test, mobile typecheck |
| 3/7 Return -> credit note chain | High (financial) | `inventoryService.js`, `noteLifecycleService.js`, web returns and credit-note pages | server E2E (return approve -> credit note -> approve -> apply -> ledger) |
| 6 Partial receipt | High (inventory) | `app/dashboard/warehouse/page.tsx`, new mobile screen optional | server partial/over-receipt/resolve tests, UI |
| OB ALIGN | High (inventory) | tests only first | server tests with advisory lock concurrency |
| 1 Mobile allocation / on-account | Medium | `NewCollectionScreen.tsx`, `syncEngine.ts`, `lib`/`api.ts` | sync-replay idempotency, allocation tests |
| 2 PDC mobile | Medium | new screen, `api.ts` | HTTP tests |
| 5 Settlement | Medium | `DayEndScreen.tsx` | recount/reject scenario |
| 7 Note UIs | Medium | `credit-notes`, `debit-notes` pages | HTTP + browser |
| Pre-sales | Medium | `CreateOrderScreen.tsx`, `orderService.js` | offline sync + stock reservation tests |

## 7. Cross-cutting findings
1. A credit note "Pending Approval" created by return approval has no UI that approves it (only API). Customer-facing effect of that state must be defined.
2. Status vocabularies diverge between server and clients (returns, notes).
3. No browser or mobile UI test harness exists; any UI acceptance in M4.4 will be code-level plus emulator-level at best.

## 8. M4.3 production-gating list (kept visible; unchanged by M4.4 Phase 0)
Node 18 EOL Docker base image (4a); Compose/PgBouncer untested (5b); non-Windows hosts and arm64 untested (5c); reconciliation FK `NOT VALID` and 84 missing FKs/schema drift (6a, 6b); OB ALIGN, partial-receipt transfers and return approval/inspection/restock not covered by dedicated tests (5a, targeted by M4.4); one unexplained earlier test failure (open); carried over: `.env` permissions, old JWT secret elsewhere, demo accounts' default password, physical-device testing, HTTPS/signing, production secret manager, production-size backup drills. Known limitations: non-transactional PO/EXP/CUST-generator/RT reservations; `POST /api/customers` and `/api/van-transfers` non-idempotent; manual customer-code collision blocks automatic CUST creation.

## 9. Not inspected in depth (honest limits)
Runtime behaviour of any screen; mobile `WarehouseScreen` (no API calls found), `CreateOrderScreen` pre-sale internals, mobile offline model files for returns/collections/settlements, web settlement and return detail rendering beyond API calls.
