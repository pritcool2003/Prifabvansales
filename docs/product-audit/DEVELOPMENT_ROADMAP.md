# Development Roadmap

- **Phase 0 (week 1):** git init + baseline, run existing tests/smoke on a scratch DB (T0-1), fix audit hook (T0-2), `prisma migrate diff` drift check (T0-3).
- **Phase 1 (finance integrity):** T1-1 PaymentAllocation + BANK_TRANSFER + on-account receipts (additive migration, backfill from Collection.invoiceId); T1-2 PDC lifecycle; T1-3 server-side credit limit/hold; T1-4 VAT/discount rounding tests incl. invoice-level discount and credit-note parity.
- **Phase 2 (compliance):** confirm FTA e-invoicing timeline from primary sources; PINT AE model + ASP adapter; TRN validation.
- **Phase 3 (master/pricing):** price lists, UoM/packs, promo consolidation, effective dates.
- **Phase 4 (tenancy):** company/branch columns and scoped queries (invasive; needs design approval).
- **Phase 5 (field):** device/printer UAT, Arabic mobile, sync soak tests.
- **Phase 6:** commission, ERP connectors, reports, performance hardening.

Rules: additive migrations only; backward-compatible APIs; acceptance = tests pass + workflow verified. Per-task template (module, status, problem, dependencies, DB/API/UI/mobile changes, tests, acceptance) will be filled when each task starts.

## Status after M1 (2026-11-06)
- T0-1 run existing tests on scratch DB: DONE (all green). Git dropped by decision; file backups in D:\vsNG1\backups.
- T0-2 audit foundation: DONE for collections/PDC. NEXT: wire auditService into orders, invoices, returns, credit/debit notes, stock ledger, van transfers, load/unload, settlements.
- T0-3 migration drift: found (DB-10), awaiting approval.
- T1-1 allocation / bank transfer / on-account: DONE (API). T1-1b web + mobile UI for allocation: PENDING.
- T1-2 PDC lifecycle: DONE (API + web).
- T1-4 VAT/discount rounding tests: PENDING.
- T1-5 enforce cheque/transfer reference once mobile captures it: PENDING.
- M2 (inventory integrity): warehouse/van stock, load/unload, transfers, returns, duplicate-movement guards, EOD stock reconciliation, plus audit.
- Multi-company/branch: ON HOLD; migration proposal to be written separately.

## Status after M2 (2026-11-06)
- DONE (API + tests): GRN, load request approve/issue, warehouse transfer lifecycle, van transfer approval, unload, returns inspection + credit note, adjustments, ledger idempotency, reconciliation, integrity check.
- NEXT (M3 proposal): (1) pre-sales/office order warehouse deduction at delivery/dispatch; (2) link EOD settlement to stock reconciliation (server-derived counts); (3) opening-balance tool + applying migrations to a copy of real data and running the integrity report; (4) mobile screens for unload and stock counts, device test of load/sync; (5) VAT/discount rounding tests and credit-note application to invoices (carried over from M1); (6) audit coverage for orders/invoices/settlements.
- Still on hold by instruction: multi-company/branch (proposal to be written separately).

## Status after M3 (2026-11-06)
- DONE: allocation/fulfilment, server-side settlement, opening balances, financial completion (API + tests), web screens, mobile screens (code).
- NEXT (M4 proposal): (1) get the mobile app running on the emulator (fix the startup Event error) and execute the offline scenarios for orders, collections, returns, unload, stock count, settlement; (2) mobile pre-sales order type, transfer receipt and return inspection screens; (3) audit trail for orders, invoices and settlements already partly there: finish invoices/returns creation; (4) apply the drift reconciliation to a COPY of the real database (needs approval) and run the integrity and receivables reports on real data; (5) opening-balance dry run with the distributor's real export (needs the data and approval); (6) browser tests for the remaining new screens; (7) performance tests at volume (concurrent salesmen, large catalogue).
- Multi-company/branch remains on hold; the migration proposal has not been written yet.
