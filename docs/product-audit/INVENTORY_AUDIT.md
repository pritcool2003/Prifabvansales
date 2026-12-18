# Inventory Architecture Audit and M2 Design (2026-11-06)

## 1. Stock lifecycle as found (before M2)

| Concept | Where it lived | Problems |
|---|---|---|
| Company/warehouse total | `products.stock_quantity` (single number) | Two writers (return approval, load); non-atomic read-then-write; no location, batch or status |
| Warehouse stock | `warehouse_stocks(warehouse, product)` | No batch/expiry/status; negative allowed (`upsert` create with `-qty`); only touched by `/api/warehouse/transfer/:id/status` and optionally by van load |
| Batch | `batches` table | Never written by any code path (dead model) |
| Van stock | `van_stocks(salesman, product, batch)` | Reasonable; atomic conditional decrement on the online path; negative allowed on the offline-sync path by design |
| History | `stock_ledger` | Written by van load/sale/transfer, manual movements. No unique reference, no canonical from/to location; many stock changes had **no ledger row** (return restock, warehouse transfers) |
| GRN | none | `purchase_orders` could be created, but nothing received stock against them |
| Load request | two parallel APIs | Approval **was** the loading; no issue step; re-approval loaded again; `PUT /api/load-requests/:id/status` had no role check |
| Returns | `PATCH /api/returns/:id/status` | Approval restocked `products.stock_quantity` for every `GOOD` item with no inspection, repeated on each call, outside a transaction, no ledger, no credit note |
| Unload | manual ledger movement | Decremented the van but never credited a warehouse: stock vanished |
| Reconciliation | `stock_reconciliations` | Opening stock supplied by the client (default 0); expected closing ignored transfers, unloads and adjustments; approval did not correct any stock; could be approved repeatedly |

**Source of truth.** There was no single one. Decision (no second stock system added): **`stock_ledger` is the authoritative history; `warehouse_stocks`, `van_stocks` and `products.stock_quantity` are materialised balances updated in the same transaction as the ledger row.** `GET /api/inventory/integrity` replays the ledger and reports any balance that disagrees.

## 2. Defects found and status

| # | Defect | Severity | M2 status |
|---|---|---|---|
| 1 | `PUT /api/load-requests/:id/status` open to any authenticated user and repeatable (stock duplication / fraud) | Critical | Fixed, HTTP tested |
| 2 | Legacy load-request approval could be applied repeatedly, each time loading stock again | Critical | Fixed (state machine + row lock + idempotency key) |
| 3 | Return approval restocked master stock without inspection, repeatedly, untracked | Critical | Fixed: approval is financial only; restock only via inspection |
| 4 | `createSalesReturn` could not work: selected non-existent `Product.salePrice`; looked up `invoiceNumber`/`order.items` (real: `invoiceNo`/`orderItems`) | High | Fixed |
| 5 | Over-return not validated (return more than invoiced) | High | Fixed (`OVER_RETURN`) |
| 6 | Synced returns burned credit-note numbers (`reserveDocumentNumber('CN')` used as return number) | High (VAT numbering) | Fixed (RT series) |
| 7 | `/api/warehouse*` and `/api/purchase-orders*` had no authorization; warehouse transfer `RECEIVED` could double-apply and drive stock negative | Critical | Fixed |
| 8 | Van transfers: no authorization; `complete` worked without approval and twice; create handler never responded | High | Fixed |
| 9 | Product master decrement non-atomic: concurrent loads could oversell | High | Fixed (conditional UPDATE) |
| 10 | Unload never credited a warehouse | High | Fixed |
| 11 | Manual ledger endpoint: `RETURN_GOOD` / `ADJUSTMENT` created van stock from nothing, no reason; warehouse adjustments had no stock effect | High | Fixed |
| 12 | Reconciliation maths and approval (see table above) | High | Rewritten |
| 13 | Ledger reversal not concurrency-safe; sales reversible directly (desyncing invoices) | Medium | Fixed |
| 14 | `PUT /api/orders/:id` never sent a response, accepted arbitrary fields, cancelling a confirmed order kept the stock deducted | High | Fixed (`cancelOrder`, whitelist) |
| 15 | `confirmOrder` concurrency could deduct van stock twice | High | Fixed (row lock + ledger key) |
| 16 | Mobile Load Planning posted load requests to `/van-transfers` | High | Fixed in code, typecheck only |
| 17 | Web Warehouse page called non-existent `/api/warehouses`, three dead buttons, rupee symbol | Medium | Rebuilt |
| 18 | `POST /api/van-stock` (absolute set) read-modify-write without reason | Medium | Routed through audited adjustment with lock |

## 3. Implemented workflows (M2)

Location notation used by the ledger: `WH:<id>` (saleable), `WH:<id>:DAMAGED`, `WH:<id>:EXPIRED`, `VAN:<salesmanId>`, `TRANSIT:<transferId>`, `SUPPLIER`, `CUSTOMER`, `ADJUSTMENT`, `DISPOSAL`.

1. **GRN** `POST /api/inventory/grn`: supplier -> warehouse batch; optional PO with received-qty tracking, over-receipt and expired-goods rejection; idempotent by `clientRequestId`/`x-client-request-id`.
2. **Load request**: request (salesman) -> approve (ADMIN/ACCOUNTANT/SUPERVISOR, approved qty <= requested) -> issue (ADMIN/ACCOUNTANT/WAREHOUSE; FEFO, never expired, all-or-nothing or `partial`). Requested / approved / issued quantities stored per line. Legacy single-call endpoints still work (approve + issue), but re-approval is refused.
3. **Sales**: ledger key per order line; concurrent confirm safe; `cancelOrder` returns the units to the van (blocked once invoiced).
4. **Van unload** `POST /api/inventory/unload`: van -> warehouse split into saleable / damaged / expired; expired batch cannot go back as saleable.
5. **Warehouse transfer**: PENDING -> APPROVED (maker-checker) -> IN_TRANSIT (dispatch removes from source into `TRANSIT`) -> RECEIVED or PARTIALLY_RECEIVED (cumulative, replay-safe receipt) -> CLOSED_WITH_VARIANCE after `resolve` (return to source or write off, reason mandatory).
6. **Van-to-van transfer**: PENDING -> APPROVED (not by the sender) -> COMPLETED exactly once. Partial receipt is not modelled for van transfers (single physical handover).
7. **Sales return**: create (invoice-linked, capped at invoiced qty; no-invoice allowed unless `RETURN_REQUIRE_INVOICE=true`, flagged in notes) -> approve (creates a *Pending Approval* credit note, no stock effect) -> inspect (per line: saleable / damaged / expired / rejected must add up) -> `COMPLETED`.
8. **Adjustments**: warehouse and van, reason mandatory, never below zero, audited.
9. **End-of-day reconciliation**: opening = previous approved physical count; flows (loads, sales, returns, transfers in/out, unloads, damaged/expired, adjustments) come from the ledger within a sequence window; physical count must cover every line with stock or movement; approval (reason required if any variance) posts one correcting ADJUSTMENT per line, exactly once.
10. **Integrity check** `GET /api/inventory/integrity`.

Reconciliation identity actually computed and tested:
`expected = opening + loaded + returns_in + transfers_in - sold - transfers_out - unloaded - damaged/expired +/- adjustments`; `variance = physical - expected`; `drift = system - expected` (non-zero means a balance was changed outside the ledger).

## 4. Verification matrix

| Capability | Implemented | Unit | Integration (DB) | HTTP | Mobile | Pending |
|---|---|---|---|---|---|---|
| Ledger idempotency / duplicate prevention | yes | - | yes | - | - | |
| Atomic, concurrent-safe deductions | yes | - | yes (6 parallel loads) | - | - | load test at volume |
| GRN + PO receiving | yes | - | yes | yes (idempotent replay) | n/a | web PO receive screen |
| Load request approve -> issue | yes | - | yes (concurrent issue) | yes (role matrix, legacy endpoints) | typecheck only | device test |
| Warehouse transfer dispatch/receive/resolve | yes | - | yes (partial, rollback, concurrency) | yes | n/a | web resolve UI |
| Van transfer | yes | - | yes | partly (auth) | not used by mobile | |
| Sales / order cancel | yes | - | yes | yes | not run | offline sync of cancel |
| Returns approve / inspect | yes | - | yes | partial (not exercised end to end over HTTP) | status screen adjusted, typecheck only | mobile inspection |
| Unload | yes | - | yes | yes | no UI | mobile unload screen |
| Reconciliation | yes | - | yes | yes | no UI | link to EOD settlement |
| Integrity checker | yes | - | yes | yes | n/a | scheduled job + alert |
| Web screens | warehouse page rebuilt, return inspection panel | - | - | - | n/a | browser/UI test not run |

## 5. Known limitations (honest list)

- **Pre-sales / office orders do not reduce warehouse stock** (only van sales post stock). Needs a delivery/dispatch posting step (next milestone).
- **EOD settlement stock counts are still client-supplied** (`settlementService`); they are not compared to the ledger. Reconciliation is a separate step until linked.
- **Legacy data**: pre-M2 ledger rows have no locations and existing `warehouse_stocks` rows sit in batch `NO_BATCH`/`SALEABLE`. The integrity endpoint will report that history as drift until opening balances are posted per location. An "opening balance" tool is not built.
- `products.stock_quantity` may legitimately exceed the sum of warehouse stock (stock never assigned to a warehouse); loads without any warehouse use that legacy master-only path. With exactly one warehouse configured it is used automatically; with several, the issuer must choose.
- Reconciliation windows use a ledger sequence number. Movements committing *during* reconciliation creation can land in the wrong window; run counts when the van is idle (the `drift` figure exposes it).
- Offline-synced sales may still drive van stock negative by design (flagged on the ledger row); reconciliation surfaces it.
- Van-to-van transfers have no in-transit state or partial receipt.
- Credit notes created from returns are *Pending Approval*; approving a credit note still does not reduce a specific invoice (see DB-11).
