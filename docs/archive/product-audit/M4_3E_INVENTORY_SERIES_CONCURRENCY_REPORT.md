# M4.3E Inventory document-series first-use concurrency: report

Date: 2026-11-19. **Result: fixed and proven.** First-use provisioning of non-default document series (GRN, LR, WT, OB, RT) no longer fails under concurrency. With 20 simultaneous first uses, the old code failed **120 of 300** transactions with `P2002`; the new code failed **0 of 300**. The affected test file passed **10 of 10 consecutive runs**, and the complete isolated server suite passed **5 of 5 consecutive runs (17 files, 146 tests each)**. One function in one file changed; no schema, migration, business data, production configuration or existing process (ports 3000 and 3001) was touched; no Git; M4.4 not started.

## 1. Phase 1 investigation (done before any edit)
| Question | Finding |
|---|---|
| The code | `nextNumber(tx, type, prefix, padding = 5)` in `server/services/inventoryService.js` was `upsert(where type_branch_active, update: {}, create: {...})` followed by `db.reserveDocumentNumber(type, 'MAIN', tx)` |
| Callers (every one) | `postGrn` (type `GRN`), `createLoadRequest` (`LR`), `createWarehouseTransfer` (`WT`), `openingBalanceService.create` (`OB`), `noteLifecycleService.createBounceChargeNote` (`DN`; the default series already exists so it is a no-op there) and `returnService` (`RT`, called with the root Prisma client, not a transaction). `nextNumber` is exported from `inventoryService` |
| Constraints | `document_series` has `@@unique([type, branch, active])` and a serial `id`. Default series (SO, SI, RC, CN, DN, EXP, PO, SET, APR) are created by startup initialization (M4.3D); GRN, LR, WT, OB and RT exist only after their first use; `ST` and `CUST` have no automatic provisioning at all (seed script; `reserveDocumentNumber` throws if absent) |
| Is series creation atomic? | **No.** SELECT then INSERT. Simultaneous first uses all see "missing"; the later INSERTs wait on the unique index and fail with `P2002` when the first transaction commits. That aborts the loser's whole transaction, i.e. the document (GRN, load request, transfer, opening balance or return) is refused with HTTP 500 |
| Is number reservation atomic? | **Yes.** `reserveDocumentNumber` does `UPDATE ... next_no = next_no + 1` by id, so concurrent reservations serialize on the row lock and are always unique. Inside a caller's transaction a rollback also reverts the increment, so numbers are gap-free and a committed number is never reissued. (`returnService` passes the root client, so its reservation commits immediately; a later failure leaves a gap, never a duplicate. Unchanged.) |
| Compounding detail | `postGrn`'s idempotency handler converts `P2002` into a replay only when a GRN with that `clientRequestId` already exists; a series collision found no such GRN and was rethrown as a 500 |
| Not part of this defect | `routes/series.js` POST (admin-only plain `create`) and `scripts/seedDocumentSeries.js` (find-then-create in an admin script) fail loudly on conflict and corrupt nothing; not changed |
| Isolation level | default READ COMMITTED everywhere (one explicit `ReadCommitted` in `collectionService`); no Serializable use, which the fix relies on (each statement sees rows committed by a concurrent creator) |
**Measured risk (same harness before and after, scratch database, 15 rounds x 20 simultaneous first uses of `GRN`):**
| | transactions failed | rounds with a failure | error codes | duplicate numbers among successes | series rows per round |
|---|---|---|---|---|---|
| Before (old `upsert`) | **120 of 300** | **15 of 15** | `P2002` x 120 | 0 | always 1 |
| After (new code) | **0 of 300** | 0 of 15 | none | 0 | always 1 |
So the defect was **availability** (first-use documents refused), not duplicate numbers.

## 2. The change (backups: `D:\vsNG1\backups\m43e-20261119-214830`)
Only `server/services/inventoryService.js`, function `nextNumber` (+9 lines):
```js
async function nextNumber(tx, type, prefix, padding = 5) {
  const existing = await tx.documentSeries.findFirst({ where: { type, branch: 'MAIN', active: true }, select: { id: true } });
  if (!existing) {
    await tx.documentSeries.createMany({ data: [{ type, branch: 'MAIN', prefix, padding, nextNo: 1, active: true }], skipDuplicates: true });
  }
  return db.reserveDocumentNumber(type, 'MAIN', tx);
}
```
- **Conflict handling is the database's own `INSERT ... ON CONFLICT DO NOTHING`.** If another transaction is creating the same series, this insert waits for it: if it commits, this call does nothing; if it rolls back, this insert goes through. No Prisma error is caught or reclassified, so any other database error propagates unchanged.
- **An existing series is never read back and rewritten**: prefix, padding, branch, active flag and counter are preserved; the `prefix`/`padding` arguments only apply to a series that does not exist.
- The look-up first keeps the steady state free of inserts, so no serial id is consumed per document (only a genuinely racing first use can burn an id).
- Reservation, formats (`GRN-00001`, `LR-00001`, ...) and API contracts are unchanged. Callers (`openingBalanceService`, `noteLifecycleService`, `returnService`) and `database.js` are byte-identical to their backups.

## 3. Regression tests (`server/series-first-use.test.js`, 12 tests, isolated per-file PostgreSQL database)
| # | Test | Verifies |
|---|---|---|
| 1 | first creation of a missing series | returns `T-00001`; row has the documented prefix, padding 5, counter 2, MAIN, active |
| 2 | repeated attempts (5 sequential) | numbers 1..5, one row, same id, counter 6 |
| 3 | **30 simultaneous first uses x 10 rounds** | none fails; numbers exactly 1..30 (unique, consecutive); one series row; counter 31 |
| 4 | 40 concurrent reservations after the series exists | unique consecutive numbers continuing the counter (100..139, padding 6) |
| 5 | existing customised series, 20 simultaneous calls with different prefix/padding arguments | numbers `GR/0000500`..`GR/0000519`; the active series is identical except the counter (520); a retired series of the same type and a DXB-branch series are untouched |
| 6 | only a retired series exists | first use creates a new active series; the retired one is untouched |
| 7 | multiple types and branches (50 simultaneous: GRN, LR, WT, OB, RT x 10) | each type unique 1..10, exactly one MAIN active series per type, the DXB series of the same type keeps its own counter |
| 8 | rollback | a failed document leaves no series on first use and the next first use starts at 1; a rolled-back reservation does not move an existing counter |
| 9 | rollback under concurrency (5 rounds) | 20 simultaneous first uses where half fail after numbering: committed numbers are unique and exactly 1..10, final counter 11 (no duplicate, no committed number reissued, no gap) |
| 10 | errors are not swallowed | a failing look-up, a failing insert (even one with code `P2002`) and a series that still does not exist (`Active document series not configured`) all surface unchanged |
| 11 | real documents | 20 simultaneous `postGrn` and 20 simultaneous `createLoadRequest` on a database with no GRN/LR series: all succeed, numbers unique and consecutive, formats unchanged |
| 12 | **HTTP, real API process** | 20 simultaneous `POST /api/inventory/grn` and 20 `POST /api/inventory/load-requests` on a fresh series: all 201, numbers `GRN-00001..00020` and `LR-00001..00020`, one series row each, no `P2002` in the server log |
**The tests can fail:** run against the original `nextNumber` (restored temporarily, then the fix put back with an identical hash) **7 of 12 fail** (30 simultaneous first uses, retired-series, 50-way mixed types, rollback under concurrency, the stub-based error test, real GRN/LR documents and the HTTP test). With the fix: 12 of 12.
**One fixture mistake, found and corrected (not a product defect):** my first HTTP test failed with `Unique constraint failed on (grn_number)` because the previous test had already created `GRN-00001..00020`; resetting only the series restarted the numbering and collided with those existing documents. The two document tests now also delete the GRNs and load requests they created (`resetDocs()`).

## 4. Results
| Check | Result |
|---|---|
| Affected file, consecutive runs | **10 of 10 passed** (12 of 12 tests each; 10-14 s) |
| Complete isolated server suite, consecutive runs | **5 of 5 green: 17 files, 146 of 146 tests each** (previous 134 plus these 12; 56-66 s) |
| Existing inventory and numbering suites inside those runs | `inventory` 23, `series-concurrency` 4, `series-continuity` 1, `stock-concurrency` 1, `m3` 21, `m41`, `m421`, `receivables`, `db-init` 12 and `launch-safety` 6: all pass in all five runs |
| Inventory and document-number HTTP regression | test 12 above (40 simultaneous requests) plus the existing HTTP-level checks in the suite |
| Web typecheck / mobile typecheck / `tsc -p server/tsconfig.json` | all exit 0 (no shared contract changed; run for completeness) |
| `node --check server/index.js` (the CI check) | passes |
| `vansales` (read-only queries only) | 18 of 18 migrations finished; reconciliations 1, items 2, settlements 1, users 9, audit rows 24, 9 document-series rows, `SET` next number 2 (all as after M4.2.3); **no GRN, LR, WT, OB or RT series exist there yet** (and 0 GRNs, 0 load requests), so the first real use will provision them through the fixed code; 0 outside sessions; foreign key still `NOT VALID` |

## 5. Limitations
- **Not changed (by instruction):** `routes/series.js` (plain `create`, admin-only) and `scripts/seedDocumentSeries.js` (find-then-create); they fail loudly on conflict rather than corrupting data.
- **No auto-provisioning exists for `ST` or `CUST`**: `reserveDocumentNumber('ST', ...)` throws until the seed script has run. Not part of this defect.
- **`returnService` reserves outside a transaction** (root client): a return that fails after numbering leaves a gap in the `RT` sequence (never a duplicate). Unchanged.
- `WT` and `OB` first use are proven at function level (and in the 50-way mixed-type test); full end-to-end warehouse-transfer and opening-balance documents under concurrency were not added.
- Provisioning happens inside the caller's transaction, so the series row stays locked until that document commits and documents of the same type serialize (unchanged behaviour).
- `ON CONFLICT DO NOTHING` without a target ignores a conflict on any unique index of `document_series`; the table has only the key and the serial id, so this is equivalent.
- A really racing first use can burn a few serial ids of `document_series.id` (harmless gaps). Not tested: a real `docker build`, non-Windows hosts.

## 6. Boundaries kept
No Git; no migration or schema change; no production change; no business data changed (`vansales` only read); ports 3000 (PID 31220) and 3001 (PID 30488) untouched; only isolated scratch databases (disposable PostgreSQL 15.18 container, now stopped; its clone databases dropped); every edited file backed up first; M4.3C launch guard and M4.3D initialization untouched.
