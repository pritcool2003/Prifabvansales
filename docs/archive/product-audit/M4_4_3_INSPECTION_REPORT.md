# M4.4.3 Phase 0: Return-to-credit-note workflow, inspection report (no code changed)

Date: 2026-11-20. Inspection only: **no source file, test, migration or database was changed**; no Git; `vansales` untouched. Findings come from reading code (web pages, `lib/api.ts`, routes, services, permission matrix) and from the M4.4.1 contract tests. Nothing was run in a browser; items marked "verify" will be proven by a failing test before any fix.

## 1. Workflow as it exists today
```
 [1] Create return (web /returns/add; mobile)         POST /api/returns -> PENDING, RET-number
        | web: invoice picker + item list  (BROKEN, see 3.1)
        v
 [2] Approve / Reject return                           PATCH /api/returns/:id/status {status}
        |   (ADMIN, ACCOUNTANT only: RETURN_APPROVE)   (legacy alias PUT /api/returns/:id; POST /api/inventory/returns/:id/approve|reject)
        |-- REJECTED: terminal, no credit note, no stock, no balance change
        v  APPROVED
 [3] Credit note created in "Pending Approval" (CN-number, linked by salesReturnId, original invoice)
        |        NO balance effect, NO stock                       <- response carries creditNote {id, number, status}; web discards it
        v
 [4] Review credit note: PUT /api/credit-notes/:id/status  (ADMIN, ACCOUNTANT)   <- NO web screen can do this
        |-- Rejected / Cancelled (terminal for Pending; Approved -> Cancelled only if unapplied)
        v  Approved
 [5] Server auto-applies min(total, invoice outstanding) to the ORIGINAL invoice (one allocation); balance effect once
        v
 [6] Surplus stays "unapplied credit": visible only on /dashboard/receivables (statement), applied via POST /api/receivables/credit-notes/:id/apply

 independent of [3]-[6]:
 [7] Inspection  POST /api/inventory/returns/:id/inspect  (STOCK_ADJUST: ADMIN, ACCOUNTANT) needs return APPROVED, not the credit note
        quantities saleable + damaged + expired + rejected == returned quantity per item; warehouse required
 [8] Restock: saleable/damaged/expired buckets posted once (idempotency keys RETURN:<id>:<item>:<status>); return -> COMPLETED
```
M4.4.1 verified every server step above (13 tests): pending note has no balance effect, approval counts once (105.00 -> 73.50), applying never changes the net, cancel-after-apply refused (`NOTE_IN_USE`), stock only at inspection, replays and concurrent calls effect once, inspection independent of note approval.

## 2. What already works (web)
- `/dashboard/returns` list (search, status filter) and `/dashboard/returns/[id]` detail with Approve/Reject (confirmation dialog, `processing` guard) and a complete inspection panel (warehouse choice, per-item buckets, client sum check, success toast, reload).
- `/dashboard/receivables` shows credit notes with an unapplied balance and applies them to invoices through `POST /api/receivables/credit-notes/:id/apply` (the only real credit-note action in the web UI).
- `/dashboard/credit-notes` lists notes (`GET /api/credit-notes`) and `/add` creates a manual note (`POST /api/credit-notes`, hardened in M4.4.1).

## 3. Missing or broken in the web interface
### 3.1 Create Return is likely unusable (verify first)
`returns/add/page.tsx` calls `GET /api/invoices?customerId=...` and then reads `invoice.invoiceItems.map(...)`. The server's `GET /api/invoices` (both branches, `index.js` ~1593-1620) **ignores `customerId`**, returns only the first 50 invoices overall, and **includes `order.customer` only, not `invoiceItems`**. Expected result: the picker shows other customers' invoices (or none) and choosing one throws on `invoice.invoiceItems`. The label also uses `inv.invoiceNumber`; the field is `invoiceNo`. (Server creation rules are sound: invoice required, customer match, `OVER_RETURN`.) Also a failed create shows the generic "Failed to create return", hiding `OVER_RETURN`/`INVOICE_*` messages.
### 3.2 The generated credit note is neither visible nor actionable
- `GET /api/returns/:id` and the list **do not include the credit note**; the detail page cannot show its number, status or amount, and the approve response (`creditNote`) is thrown away.
- Credit notes carry `salesReturnId` in the database but `GET /api/credit-notes` (list/detail mappers) expose **no return link**, no applied/unapplied amounts.
- **No web action approves or rejects a credit note.** `PUT /api/credit-notes/:id/status` has no caller. The credit-notes page treats statuses as `Issued | Applied | Cancelled`; the server uses `Draft | Pending Approval | Approved | Rejected | Cancelled`. A "Pending Approval" note renders with the grey default badge and **no action**. For the non-existent "Issued" status the page offers "Apply Credit" and "Cancel" buttons that only show a success toast and change nothing (misleading).
- Dead links: detail eye icon -> `/dashboard/credit-notes/:id`, edit icon -> `/dashboard/credit-notes/edit/:id`; neither page exists (404).
- Financial impact is not shown anywhere on those pages (status, applied/unapplied amounts, customer balance before/after).
### 3.3 Return pages: smaller issues
- Detail shows `salesReturn.invoice.invoiceNumber` and list shows `ret.invoice.invoiceNumber`: field is `invoiceNo`, so the invoice reference is blank.
- Status filter omits COMPLETED (returns disappear from every filter once inspected); no credit-note column; list is the first 50 only (no paging UI).
- Actions are shown to every role that can open the page. Roles with `return:view` but without `return:approve` (SUPERVISOR, AUDITOR, SALESMAN) see Approve/Reject and get the generic toast "Failed to update return status": the server's reason (403 / "Return is already APPROVED") is discarded (`handleStatusUpdate` ignores `error.message`). `submitInspection` does show the server message.
- The page does not know the credit note outcome, so after approval nothing tells the user a second approval step exists.
- Inspection UI is reachable only for users who can open the return: **WAREHOUSE has `stock:adjust` (server allows inspection) but no `return:view`**, so a storekeeper cannot load the page. Inspection roles in practice: ADMIN and ACCOUNTANT.
### 3.4 Inspection independence
Confirmed: the panel depends only on return status APPROVED and `inspectionStatus != INSPECTED`; it does not wait for the credit note (matches the server contract). Open business question: if the credit note is later Rejected/Cancelled the return stays APPROVED/COMPLETED and goods may already be restocked; the server does not link them (see 6, B3).

## 4. Web-assumption vs server-response mismatches
| Web assumes | Server returns |
|---|---|
| `invoice.invoiceNumber` | `invoice.invoiceNo` |
| `GET /api/invoices?customerId=` filters and carries `invoiceItems` | ignores the filter, no `invoiceItems` |
| credit note statuses `Issued/Applied/Cancelled` | `Pending Approval/Approved/Rejected/Cancelled` |
| list exposes `status` only | notes also have `originalInvoiceId`, allocations and `salesReturnId` not exposed |
| errors have a single toast | errors carry `code` (returns/inventory/receivables) or only `error` (credit-note status route) |

## 5. Proposed change list (for approval; nothing implemented)
Web (all additive, existing components; no financial arithmetic client-side):
| File | Change |
|---|---|
| `app/dashboard/returns/[id]/page.tsx` | show credit-note card (number, status badge, amount, link to the note) from the new response field; after approve show "Credit note CN-... created, Pending Approval: needs approval"; hide Approve/Reject for roles without `return:approve` (use `useAuth`); show the server error text (`error.message`, `code`); fix invoice label; keep the inspection panel untouched except role visibility and clearer wording (stock restored only here; independent of the credit note); disable all actions while a request is in flight; refetch after every transition |
| `app/dashboard/returns/page.tsx` | invoice label fix; add COMPLETED to the filter; credit-note number/status on each card |
| `app/dashboard/returns/add/page.tsx` | use the repaired invoice read model (see server S3); show server error messages (`OVER_RETURN`, ...) |
| `app/dashboard/credit-notes/page.tsx` | real status vocabulary and badges; remove the fake "Apply Credit"/"Cancel" toasts; actions by status and role: Pending Approval -> Approve / Reject (confirm dialog, reason where the API allows), Approved without allocations -> Cancel, Approved with unapplied balance -> link to receivables apply; show originating return and invoice, applied/unapplied amounts; remove or repoint the dead eye/edit links |
| `app/dashboard/credit-notes/[id]/page.tsx` (new, small) | detail page: lines, totals, status history fields, linked return and invoice, applied/unapplied amounts, the same actions, customer balance impact from `/api/receivables/customers/:id/balance` |
| `lib/api.ts` | helpers for `PUT /api/credit-notes/:id/status` and `GET /api/credit-notes/:id` if absent |
Server (read-model only, additive, **no financial logic**; each needs your approval):
| # | Change | Why |
|---|---|---|
| S1 | `GET /api/returns` and `/:id` include `creditNote {id, number, status, totalIncVat}` | visibility/traceability |
| S2 | credit-note list/detail add `sales_return_id`, `sales_return_number`, `applied_amount`, `unapplied_amount` (server-computed in fils) | traceability and exact financial impact without client arithmetic |
| S3 | `GET /api/invoices` honours `customerId` and returns `invoiceItems` with product (or the web uses `GET /api/invoices/:id` per selection plus a customer-scoped list) | Create Return cannot work otherwise |
Not changed: approval/inspection/application/cancellation rules, VAT, allocation, balance, permissions, numbering, one creation path for return credit notes (return approval only; the manual `/credit-notes/add` stays as is).

## 6. Server observations to be documented separately (not to be fixed without approval)
- B1 (= S3) `/api/invoices` read-model gap above: proposed test first (returns for customer A never include customer B's invoices; items present), minimal additive correction.
- B2 The credit-note status route returns no error `code` (message only), unlike return/inventory routes: the web must parse the message; low priority.
- B3 **Business decision needed:** rejecting or cancelling a return's credit note leaves the return APPROVED and does not stop or reverse inspection/restock. Today that is "by contract". Options: keep, or warn in the UI when the note is Rejected/Cancelled. No server change proposed.
- B4 **Authorization decision needed:** WAREHOUSE can inspect via API (`stock:adjust`) but lacks `return:view`, so cannot use the web page. Options: leave inspection to ADMIN/ACCOUNTANT (proposed, no change) or grant `return:view` to WAREHOUSE (a permission-matrix change, not proposed).
- B5 `/api/returns` list is first-page-only (50, max 200) with no paging UI.

## 7. Test and verification plan
Existing M4.4.1 and M4.4.2 suites stay untouched (suite is now 29 files / 255 tests).
- **Server HTTP tests** (new file `server/m443-return-credit-web-contract.test.js`): exactly the calls the web will make: returns detail/list include the credit note; credit-note list/detail fields; invoice read model; full chain with balance after each transition; replays and concurrent clicks; role refusals; invalid transitions with the messages the UI will show. Each proven failing against the original code first.
- **Web source guards** (existing convention, static): no fake toast actions, no dead links, status vocabulary, no client-side arithmetic, no second credit-note creation call. Static only, labelled as such.
- **Browser tests: no browser-test infrastructure exists** (no Playwright/Cypress/Vitest/Jest in `package.json` or `node_modules`, no config, no `tests/` folder). Decision D4 approved Playwright, but per your instruction I report the cost before installing: `@playwright/test` (dev dependency, ~tens of MB) plus a Chromium download (roughly 150-300 MB, outside the repository in the user cache), a config starting the API (scratch DB) and Next dev server, a seed helper, ~5-8 flaky-prone UI specs, Windows firewall/port prompts possible, and extra minutes per run. **Choice for you:** (a) install Playwright and add browser specs for this workflow, or (b) defer browser tests, rely on server HTTP tests plus static guards, and document a manual browser checklist (browser testing then "NOT RUN"). I recommend (a) only if you accept the download; otherwise (b).
- Evidence: affected suites 10 of 10, full suite 5 of 5, web/server typechecks, lint; browser evidence only if specs actually run.

## 8. Risks
Medium: web-only changes on finance screens; mitigated by thin UI over existing endpoints, role-aware actions, server errors surfaced, tests first. Server read-model additions are additive (no breaking change to current clients; the mobile app ignores unknown fields). The dev API/web servers on ports 3001/3000 run old code until restarted; I will use scratch ports only.

## 9. Decisions requested before implementation
1. Approve the web change list (section 5) and server read-model changes S1-S3 (or restrict S3 to the web-only workaround).
2. Playwright now (a) or defer (b).
3. B3: keep the current "independent" contract, only warn in the UI?
4. B4: leave WAREHOUSE without return visibility (inspection by ADMIN/ACCOUNTANT only)?

## 10. M4.3 production-gating list (unchanged)
Node 18 EOL image; Compose/PgBouncer untested; non-Windows hosts and arm64 untested; reconciliation FK `NOT VALID`, 84 missing FKs and schema drift; one unexplained earlier test failure; carried over: `.env` permissions, old JWT secret elsewhere, demo accounts' default password, physical-device testing, HTTPS/signing, production secret manager, production-size backup drills. Known limitations: non-transactional PO/EXP/CUST-generator/RT reservations; non-idempotent customer and van-transfer creation; manual customer-code collision blocks automatic creation.
