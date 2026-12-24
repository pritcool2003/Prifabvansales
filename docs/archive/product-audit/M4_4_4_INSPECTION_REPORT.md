# M4.4.4 Phase 0: warehouse transfer partial receipt and shortage resolution UI, inspection report

Date: 2026-11-20. **Inspection and scope preparation only.** No application code, test, schema, migration or database was changed or run; no Git; the real `vansales` database and production were not accessed. Findings come from reading code (web page, routes, services, schema, permission matrix, existing tests). Nothing was run in a browser for this report. Decision D2 is preserved: partial receipt and shortage resolution are **web/office-only**; the mobile app is not in scope (its `transferReceipts` sync entity stays unused).

## 1. Existing behaviour (with references)
### 1.1 Lifecycle and routes
`PENDING -> APPROVED -> IN_TRANSIT -> RECEIVED | PARTIALLY_RECEIVED -> CLOSED_WITH_VARIANCE`; `PENDING|APPROVED -> REJECTED|CANCELLED` (`prisma/schema.prisma`, model `StockTransfer`/`StockTransferItem`).
| Action | Route (`server/routes/inventory.js` 94-102) | Guard | Service (`server/services/inventoryService.js`) |
|---|---|---|---|
| list | `GET /api/inventory/warehouse-transfers` | `stock:view` and roles OFFICE+AUDITOR; `findMany({include:{items:true}, take:200})`, **no product names, no filters** | inline |
| create | `POST .../warehouse-transfers` | `stock:adjust` | `createWarehouseTransfer` 306 |
| approve | `POST .../:id/approve` | ADMIN, ACCOUNTANT, SUPERVISOR; maker-checker (a non-admin cannot approve their own, 403 `SELF_APPROVAL`) | 348 |
| reject / cancel | `POST .../:id/reject`, `/cancel` (reason >= 5 chars) | approvers / `stock:adjust` | 360 |
| dispatch | `POST .../:id/dispatch` | `stock:adjust` | 372 |
| **receive** | `POST .../:id/receive` body `{items:[{itemId, receivedQty}]}` | `stock:adjust` = ADMIN, ACCOUNTANT, WAREHOUSE | `receiveWarehouseTransfer` 409 |
| **resolve** | `POST .../:id/resolve` body `{action:'RETURN_TO_SOURCE'|'WRITE_OFF', reason}` | ADMIN, ACCOUNTANT | `resolveWarehouseTransfer` 450 |
Legacy alias `PUT /api/warehouse/transfer/:id/status` (`server/routes/warehouse.js`) maps `RECEIVED`/`PARTIALLY_RECEIVED` to the same receive function with `req.body` (so `items` work there too); it must keep working. There is **no `GET /warehouse-transfers/:id`** and no transfer history endpoint.
### 1.2 Dispatch shapes the lines
At dispatch (372-402) each line is satisfied from stock batches (`pickWarehouseStock`): the first batch updates the line (`quantity = dispatchedQty = pick`), **further batches create additional `StockTransferItem` rows** for the same product. So after dispatch a transfer can have more item rows than it was created with, one per product-and-batch. Ledger: `WH_TRANSFER_DISPATCH`, key `WTD:<transfer>:<item>`, stock moves source -> `TRANSIT:<id>`.
### 1.3 Cumulative receipt (409-448, verified by M4.4.1: `m441-wt-partial`, 11 tests)
- `receivedQty` in the request is the **cumulative target for that line**; the server posts only the delta (`WH_TRANSFER_RECEIPT`, key `WTR:<transfer>:<item>:<target>`) and stores the new total in `stockTransferItem.receivedQty`.
- Rules: integer >= 0 (400 `INVALID_QUANTITY`); target > `dispatchedQty` -> **409 `OVER_RECEIPT`** (details `itemId`); target < current `receivedQty` -> 409 `INVALID_QUANTITY` ("cannot decrease"); lines not named are unchanged; unknown item ids -> 400 `UNKNOWN_ITEM` (M4.4.1); empty body receives every line up to `dispatchedQty`.
- Status after each call: all lines complete -> `RECEIVED`, else `PARTIALLY_RECEIVED`. The response is the transfer plus `discrepancies[{itemId, productId, batchKey, dispatched, received, shortage}]`.
- Row lock (`loadTransferLocked`, `FOR UPDATE`) serialises concurrent receipts; replays post nothing (delta 0, same key) and still answer 201.
- Audit: **every** receive call writes one `AuditLog` row (`WH_TRANSFER_RECEIVED` or `WH_TRANSFER_PARTIALLY_RECEIVED`, details `{transferNumber, shortages}`), including no-op replays; the per-call quantities are only in the ledger.
- A request that receives 0 on every named line is accepted: it moves a transfer from `IN_TRANSIT` to `PARTIALLY_RECEIVED` with nothing received (stamps `receivedBy/At`). This is the only route to resolve a wholly lost transfer (see decision U1).
### 1.4 Shortage resolution (450-480, tested in M4.4.1)
Only from `PARTIALLY_RECEIVED`. Reason required (400 `REASON_REQUIRED`); action validated (400 `INVALID_ACTION`); `RETURN_TO_SOURCE` puts the undelivered units (dispatched - received per line, original batch) back into the **source** warehouse (`WH_TRANSFER_SHORTAGE_RETURN`, key `WTX:<id>:<item>`); `WRITE_OFF` posts `WH_TRANSFER_WRITE_OFF` to the disposal location and puts nothing in any warehouse. Both set `CLOSED_WITH_VARIANCE`, `resolution = "<ACTION>: <reason>"`, `resolvedBy/At`, and write audit `WH_TRANSFER_RESOLVED {action, reason}`. Repeats are refused 409 `INVALID_STATE`; concurrent resolutions yield exactly one. Conservation (source + target + returned/written off = original) is asserted in M4.4.1.
### 1.5 Web today (`app/dashboard/warehouse/page.tsx`, 358 lines)
- Transfers table (lines 255-300): number, from, to, status badge, one cell `Dispatched / Received` showing **sums over all lines** (`reduce`), and buttons.
- `transferAction` (140-163) posts `{}` for approve, dispatch **and receive**, so the web can only "receive everything dispatched". `nextAction` (166): PENDING->approve, APPROVED->dispatch, IN_TRANSIT->receive.
- `PARTIALLY_RECEIVED` shows only the text "Shortage: resolve via accountant" (line 287): **no resolve action exists in any web screen**; nothing calls `/resolve`.
- Create transfer dialog supports exactly **one line**; multi-line transfers exist only through the API.
- Errors: `toast.error(\`${code}: ${message}\`)` (code only when present). Double-click guard: `actingTransfer` React state (set before the request, so it blocks repeats; for cancel it is set after the dialog).
- No role awareness: every user who can open the page sees every button (server refuses with 403). The `Transfer` type lacks `notes/resolution/receivedAt` and the statuses `CLOSED_WITH_VARIANCE`, `REJECTED`, `CANCELLED` have no label or colour.
### 1.6 Roles (permission matrix)
| Role | stock:view | stock:adjust (create, dispatch, receive, cancel) | approve | resolve |
|---|---|---|---|---|
| ADMIN | yes | yes | yes | yes |
| ACCOUNTANT | yes | yes | yes | yes |
| SUPERVISOR | yes | no | yes | no |
| WAREHOUSE | yes | yes | no | no |
| AUDITOR | yes | no | no | no |
| SALESMAN | yes | no | no | no |
Receipt is not scoped to the receiving warehouse: any `stock:adjust` user can receive any transfer.
### 1.7 Read APIs available for history
`GET /api/stock-ledger?reference_type=STOCK_TRANSFER&reference_id=<id>` (`server/routes/stockLedger.js`, `stock:view`, max 200 rows) returns every dispatch, receipt, shortage-return and write-off row for a transfer: usable for a receipt history **without a server change**. `GET /api/audit-logs` is unsuitable (filters by entity, not entity id; 100 rows; authentication only).
### 1.8 Existing tests
`server/m441-wt-partial.test.js` (HTTP contract: partial, cumulative, replay, 8 concurrent, over-receipt, unknown line, resolve both ways, conservation), `wt-numbering.test.js`, `inventory.test.js`. **No web test of transfers exists**; the M4.4.3 Playwright harness (hardened, `tsconfig.json` restored after each run) is available and currently seeds only return scenarios.

## 2. Gaps between today and the required UI behaviour
| # | Gap | Impact |
|---|---|---|
| G1 | Receive is all-or-nothing from the web (`{}`) | partial and cumulative receipts are impossible without the API |
| G2 | No per-line view (product, batch, dispatched, received, outstanding); only summed totals | users cannot see what is short |
| G3 | The list has no product names or batch data; a dispatched transfer may have split lines | per-line UI needs a name source |
| G4 | No shortage resolution UI (text only); none of RETURN_TO_SOURCE / WRITE_OFF reachable | partially received transfers can never be closed from the web |
| G5 | No receipt/shortage history for a transfer | no traceability of who received what and when |
| G6 | Buttons are not role-aware | 403 toasts instead of a clear "not permitted" |
| G7 | Server message shown without structured handling of `OVER_RECEIPT` / `INVALID_QUANTITY` / `UNKNOWN_ITEM`; stale-screen cases not explained | confusing errors |
| G8 | Status vocabulary incomplete (`CLOSED_WITH_VARIANCE`, `REJECTED`, `CANCELLED`) and `resolution` text never shown | misleading badges |
| G9 | No outstanding/in-transit quantity shown anywhere (in-transit stock is invisible in the stock view) | shortage unclear until after a receipt |
| G10 | Create transfer supports one line only | multi-line scenarios untestable from the UI (out of scope unless requested) |
| G11 | Browser coverage of transfers: none | |

## 3. Proposed implementation (after approval)
### Server (optional, additive read-model only; each needs your approval, as in S1-S3)
| # | Change | Why |
|---|---|---|
| T1 | `GET /api/inventory/warehouse-transfers` (and a new `GET .../warehouse-transfers/:id`) include `items.product {id, name, itemCode}` and the source/target warehouse names | G2/G3; otherwise the page must map product ids through its own product list (first-page only) |
| T2 (optional) | server-computed `outstandingQty` per item (`dispatchedQty - receivedQty`, 0 once closed) in those responses | G9 without client subtraction; the alternative is a UI subtraction of integer unit counts (see decision U4) |
No change to receive, resolve, dispatch, approval, numbering, ledger or permissions; no schema change.
### Web
| File | Change |
|---|---|
| `app/dashboard/warehouse/page.tsx` | transfers table: product-aware line summary, correct status labels/colours (all statuses), "Open" link to the detail page, role-aware buttons, structured errors, ref-based re-entry guard; `receive` no longer posts `{}` blindly (opens the receipt screen instead) |
| `app/dashboard/warehouse/transfers/[id]/page.tsx` (new) | detail: header with status and warehouses; per-line table (product, batch/expiry, dispatched, **already received**, outstanding); **Receive** panel (roles: ADMIN, ACCOUNTANT, WAREHOUSE) with one numeric input per line, defaulting to the current received quantity, meaning "cumulative total received so far"; "Receive all remaining" button; inline validation (integer, >= already received, <= dispatched) before sending; server error handling with refetch; shortage banner from `PARTIALLY_RECEIVED` with the missing quantities; **Resolve** panel (ADMIN, ACCOUNTANT): choose RETURN_TO_SOURCE or WRITE_OFF, required reason, confirmation dialog stating exactly what stock moves where, refetch; resolution text, resolved-by/at; history card from the stock-ledger endpoint (movement, quantity, user, time) |
| `lib/workflow-permissions.ts` | add role hints for receive (ADMIN, ACCOUNTANT, WAREHOUSE), resolve (ADMIN, ACCOUNTANT), approve (ADMIN, ACCOUNTANT, SUPERVISOR) and the full transfer status vocabulary; guard test checks they equal the server |
| `lib/api.ts` | helpers for transfer detail, receive with items, resolve, ledger history |
| `server/m444-*.test.js` (new) | HTTP contract for T1/T2 and the exact calls the UI makes; static guards (role-hint parity, no client money arithmetic, no `{}` receive from the web, status vocabulary) |
| `e2e/harness/seed.js`, `e2e/warehouse-transfers.spec.js` (new), `e2e/harness/global-setup.js` (warm-up pages) | seeded transfers in IN_TRANSIT / PARTIALLY_RECEIVED states for each scenario; the hardened harness is reused unchanged except seeds and warm-up |
Not changed: mobile app, Prisma schema, migrations, permission matrix, ledger and posting code.

## 4. Test scenarios and measurable acceptance criteria
All browser scenarios use real Playwright interactions (no synthetic events) and **verify effects in the scratch database** (transfer status and `received_qty`, `stock_ledger` rows by movement type, `warehouse_stocks` by bucket, audit rows), as in M4.4.3.
| # | Scenario | Acceptance criteria |
|---|---|---|
| B1 | Partial receipt: transfer of 10 and 6 units (two lines), receive 4 and 6 | status PARTIALLY_RECEIVED; target stock 4 and 6; ledger receipt rows 4 and 6 (one each); shortage banner shows 6 outstanding on line 1; DB `received_qty` 4 and 6 |
| B2 | Cumulative receipt: receive again to 7, then 10 | ledger rows 4, 3, 3 for line 1; stock 4, 7, 10; final status RECEIVED when all lines complete; no resolve panel on RECEIVED |
| B3 | Over-receipt and bad input | inputs above dispatched or below already received are blocked in the UI before any request (0 requests sent); a forced stale case (another user receives first, then this user submits a lower cumulative value) shows the server message and code and refetches; stock unchanged |
| B4 | Receive all remaining | one request; status RECEIVED; stock equals dispatched; ledger sums equal dispatched |
| B5 | Resolve RETURN_TO_SOURCE (accountant) | reason required (empty/short refused with 0 requests); after confirm: CLOSED_WITH_VARIANCE; source stock +shortage; one `WH_TRANSFER_SHORTAGE_RETURN` row per short line; conservation: source + target + 0 in transit = original; resolution text and resolver shown; panel disappears |
| B6 | Resolve WRITE_OFF | one `WH_TRANSFER_WRITE_OFF` row; no warehouse stock added; conservation equals original minus written-off; status CLOSED_WITH_VARIANCE |
| B7 | Roles | WAREHOUSE sees Receive but no Resolve; SUPERVISOR and AUDITOR see neither; server refuses the same calls (403) |
| B8 | Duplicate clicks and replays | real double-click / double Enter sends one request; DB shows one ledger row, one stock change; a replayed request through the API posts nothing (delta 0) |
| B9 (if decision U1 = allow) | Zero receipt then resolve | receiving 0 on all lines reaches PARTIALLY_RECEIVED with stock unchanged; then RETURN_TO_SOURCE restores everything |
Server and static: contract test for T1/T2 fields (and customer-agnostic access rules); guard parity test; M4.4.1/M4.4.2/M4.4.3 suites untouched and green.
Evidence standard (as M4.4.3): affected files 10 consecutive passes each; full isolated suite 5 of 5; browser suite 10 of 10; strict runner with explicit file list, per-file counts, real exit codes and full logs; web, server and mobile typechecks and lint; `tsconfig.json` unchanged after browser runs; failures preserved, nothing reset silently; frozen-source hashes during the loop; manual browser/device testing reported as NOT RUN unless performed.

## 5. Risks, unresolved decisions and dependencies
### Decisions needed
- **U1 Zero receipt:** the server accepts "received 0 everywhere" (needed to resolve a wholly lost transfer). Allow it in the UI behind an explicit confirmation (recommended), or hide it?
- **U2 Product names (T1):** approve the additive read-model change (recommended) or map names through the page's product list (first page of products only; unknown products would show ids)?
- **U3 Who resolves:** keep ADMIN and ACCOUNTANT (current server rule; no maker-checker on resolution, so one person can write off stock; propose to keep and document), or request a second approver (a server change, out of scope here).
- **U4 Outstanding quantity:** show `dispatched - received` (integer unit counts, not money) computed in the UI (simple), or add T2 so it comes from the server (consistent with the M4.4.3 "no client arithmetic" principle)? Recommended: T2.
- **U5 Receiving warehouse scope:** today any `stock:adjust` user can receive any transfer. Leave as is (recommended; no permission change) and document it?
- **U6 WRITE_OFF accounting:** the write-off posts a stock movement only (no value, no accounting entry exists); the UI will say so. Confirm that no financial posting is expected in this milestone.
- **U7 Multi-line creation (G10):** keep out of scope (recommended; B1/B2 transfers are seeded through the real service)?
### Risks
- Stale screens: cumulative semantics are safe (a lower target is refused, an equal one is a no-op) but users must see the fresh received quantity before typing; mitigated by refetching on open and after every attempt.
- Lines can split at dispatch; the UI must iterate item rows, never products.
- Every receive call (even a replay) writes an audit row; repeated clicks create audit noise although stock is unaffected. Not changed (server behaviour); the UI guard keeps it to one request.
- Transit stock is invisible elsewhere; until T2 or the detail page ships the shortage amount is only visible after a receipt.
- The legacy endpoint `PUT /api/warehouse/transfer/:id/status` must remain compatible.
- `GET /api/audit-logs` has no per-record filter or role guard; not used (history comes from the ledger).
- Dev/web servers: the Playwright harness uses ports 3100/3101 and a scratch database only.
### Dependencies
M4.4.1 server contract tests (done), M4.4.3 harness hardening (done), approval of T1/T2 and the decisions above. No schema or migration dependency.

## 6. Explicit confirmation
**No application code, Prisma schema, migration, test file, real `vansales` database or production resource was modified or accessed for this report; no Git command was used; no isolated database was needed or created.** The only file written is this report. M4.4.5 and M5 were not started.

## 7. M4.3 production-gating list (unchanged)
Node 18 EOL Docker base image; Compose/PgBouncer untested; non-Windows hosts and arm64 untested; reconciliation FK `NOT VALID`, 84 missing FKs and schema drift; one unexplained earlier test failure (no recurrence since); carried over: `.env` permissions, old JWT secret elsewhere, demo accounts' default password, physical-device testing, HTTPS/signing, production secret manager, production-size backup drills. Known limitations: non-transactional PO/EXP/CUST-generator/RT reservations; non-idempotent customer and van-transfer creation; manual customer-code collision blocks automatic creation.
