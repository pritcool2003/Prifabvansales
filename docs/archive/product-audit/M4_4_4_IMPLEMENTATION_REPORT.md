# M4.4.4 Implementation Report: warehouse transfer partial receipt and shortage resolution UI

Date: 2026-11-20. Scope: web/office only (decision D2). Basis: `M4_4_4_INSPECTION_REPORT.md`, decisions U1-U7.
Stopped after M4.4.4. M4.4.5 and M5 not started.

## 1. Result
All required gates pass after one restart (section 6). One genuine browser failure occurred in the first loop, was fixed, and every count was restarted from zero.

## 2. What changed
### Server (read model only; no schema, permission or posting change)
- `server/services/inventoryService.js`: `TRANSFER_READ_INCLUDE` (item product `{id,name,itemCode}`, warehouse `{id,name}`), `presentTransfer` adding `outstandingQty = max(dispatchedQty - receivedQty, 0)` for IN_TRANSIT / PARTIALLY_RECEIVED (0 otherwise), `listWarehouseTransfers`, `getWarehouseTransfer` (404 NOT_FOUND).
- `server/routes/inventory.js`: list uses the new service; new `GET /api/inventory/warehouse-transfers/:id` with the same guards as the list (`stock:view`, office roles + AUDITOR).
- Receive, resolve, dispatch, cancel and ledger posting code untouched.

### Web
- New `app/dashboard/warehouse/transfers/[id]/page.tsx`: one table row per item row (batch-split lines never merged); cumulative receipt inputs defaulting to already-received with inline validation; "Record receipt" (changed rows only), "Receive all remaining" (explicit per-line quantities), "Nothing arrived" (destructive confirmation, only while IN_TRANSIT and nothing received); shortage banner and resolve panel (RETURN_TO_SOURCE / WRITE_OFF) with required reason (min 5) and a statement of the stock effect, WRITE_OFF says it is stock-ledger only with no financial entry; resolution note; stock-movement history; role-aware notes; re-entry guard; reload after every attempt; only the latest started load may update the screen (fix, section 7).
- `app/dashboard/warehouse/page.tsx`: no longer posts an empty `/receive`; actions limited to approve, dispatch, cancel, role-aware and re-entry guarded; transfer numbers link to the detail page; "Receive" / "Receive / resolve" links; all eight statuses labelled.
- `lib/workflow-permissions.ts` (role hint lists, helpers, `TRANSFER_STATUS_LABELS`), `lib/transfer-receipt.ts` (new: `validateReceiptTarget`, movement labels), `lib/api.ts` (five transfer calls).

### Test infrastructure
- `e2e/harness/seed.js`: users `warehouse`, `auditor`; second product; transfer scenarios built through the real services (partial, cumul, over, all, dbl, zero, ret, wo, roles, split).
- `e2e/helpers.js` (new), `e2e/warehouse-transfers.spec.js` (new). M4.4.3 spec and harness otherwise untouched.

## 3. Changed files and backups
Backups of originals (outside the repo): `D:\vsNG1\backups\m444-20261120\before\` (inventoryService.js, inventory.js, warehouse page.tsx, api.ts, workflow-permissions.ts, seed.js, TESTING_STRATEGY.md, DEVELOPMENT_CHANGELOG.md, tsconfig.json) and `before-fix1\` (detail page and guards test before the strict-mode fix).

Modified: `server/services/inventoryService.js`, `server/routes/inventory.js`, `app/dashboard/warehouse/page.tsx`, `lib/api.ts`, `lib/workflow-permissions.ts`, `e2e/harness/seed.js`, `docs/product-audit/TESTING_STRATEGY.md`, `docs/product-audit/DEVELOPMENT_CHANGELOG.md`.
New: `app/dashboard/warehouse/transfers/[id]/page.tsx`, `lib/transfer-receipt.ts`, `server/m444-transfer-web-contract.test.js`, `server/m444-web-guards.test.js`, `e2e/helpers.js`, `e2e/warehouse-transfers.spec.js`, this report.
`tsconfig.json` is byte-identical (sha 29ca81d6fb83a312). `.env`, `prisma/`, `docker-compose.yml`, `Dockerfile` not modified (mtimes predate the milestone). `private_uploads/` directory mtime changed during the full-suite runs; it contains no files newer than the milestone (only the older `compliance` folder).

## 4. Tests
- `m444-transfer-web-contract.test.js`: 9 tests. **Failed 5 of 9 on the unmodified server** (evidence in `evidence\server-tests-original-code-failure`), passes 9/9.
- `m444-web-guards.test.js`: 10 static guards / unit tests (role-hint parity with the server, matrix unchanged, status vocabulary, no empty receive, zero receipt confirmation, resolve reason and ledger-only wording, single request path, no money arithmetic, stale-load guard, validator). Static: they prove what the code contains, not browser behaviour.
- `e2e/warehouse-transfers.spec.js`: 10 specs, B1 partial; B2 cumulative; B3 over-receipt/bad input/stale screen; B4 receive all; B5 RETURN_TO_SOURCE; B6 WRITE_OFF; B7 roles; B8 duplicate clicks/replays; B9 zero receipt then resolution; batch-split rows. Real clicks and key presses; each asserts transfer status, `received_qty`, `warehouse_stocks`, `stock_ledger` and `audit_log` in the scratch database.

## 5. Financial / inventory verification
Verified in the scratch DB by the specs: stock moves only by the delta; replays and double submits post once; zero receipt posts nothing then RETURN_TO_SOURCE returns the full quantity to the source; WRITE_OFF writes ledger only and returns nothing to any warehouse; refused roles produce no records. No accounting posting is created by any path.

## 6. Reliability evidence (`evidence\reliability\`, final loop 2026-11-20 04:41 -> 05:50)
| Gate | Result |
|---|---|
| Affected 6 files | 10 of 10 pass, 68/68 each, exit 0 |
| Full isolated server suite | 5 of 5 pass, 33 files, 289/289 each, exit 0 |
| Browser suite | 10 of 10 pass, 18/18 each, exit 0, `tsconfig.json` sha unchanged around each run, harness restore line present |
| Web / server / mobile typecheck | exit 0 / 0 / 0 |
| `npm run lint` | exit 0 (one pre-existing font warning in `app/layout.tsx`) |
| Frozen-file hashes after loop | identical (23 files) |
Runner verify phase: negative control detected a wrong count; typed full-suite control OK.

## 7. Failed attempt (preserved)
First loop (`evidence\reliability-attempt1-FAILED-browser-run-9`): affected 10/10 (67), full 5/5 (288), browser runs 1-8 and 10 passed, **browser run 9 failed 1 of 18** (B3: the error element for an over-quantity never appeared; screenshot showed the input back at 0). Cause: under `next dev` React strict mode the mount effect runs `load()` twice, and the later response reset inputs the user had already typed into. Fix: a load sequence ref so only the latest started load updates state; a static guard test added. All counts restarted from zero. Separately, that first runner's browser summary lines were not written (a string-formatting bug in my runner); results were taken from the raw output files and the runner was corrected.

## 8. NOT RUN
Manual browser testing, other browsers (Chromium only, on `next dev`, not a production build), mobile emulator/device, production, smoke/audit scripts. The race fix cannot be proven by a deterministic failing test; it is covered by a static guard and the 10 clean browser runs after the fix.

## 9. Limitations
- Ledger history shows movements without user names.
- WRITE_OFF is stock-ledger only; no accounting entry exists or was added.
- Any `stock:adjust` user (ADMIN, ACCOUNTANT, WAREHOUSE) can receive any transfer (decision U5).
- Every receive call, including a no-op replay, writes an audit row (receive-audit noise).
- A single-line create UI is out of scope.

## 10. Unchanged production-gating list (M4.3)
Unchanged and still open; M4.4.4 neither resolves nor worsens any item.

## 11. Confirmations
`vansales` and production untouched; only per-file scratch and `vansales_e2e_*` databases used; no migration; no Git; no mobile changes; no credentials printed or committed.
