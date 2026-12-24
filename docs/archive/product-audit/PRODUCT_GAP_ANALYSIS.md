# Product Gap Analysis

## P0 - blocks production
- G1 Audit coverage (DB-8): foundation + collections/PDC done in M1; other modules pending.
- G2 Collections allocation / on-account / BANK_TRANSFER: DONE in M1 (API); UI and a true customer ledger pending.
- G3 PDC lifecycle: DONE in M1.
- G4 No version control: decision = no Git; file-level backups in D:\vsNG1\backups.
- G5 Tenant/branch model (DB-1): ON HOLD by decision; migration proposal pending.

## P1 - commercial launch
E-invoicing PINT AE (confirm mandate date), server-side credit limit at order time, price lists + UoM, Arabic mobile/RTL, consistent permission checks on all routes, incremental split of index.js, run the test suite in CI against real Postgres, device/printer UAT.

## P2
Commission engine, consolidate Discount/Promotion/Scheme, FEFO, ERP connectors, profitability reports, dashboards.

## P3
AI features, gamification, merchandising/planogram polish (deprioritise; scope creep).

## Update after M2
Inventory gaps closed: duplicate/unsafe stock movements, load/unload, transfers, returns disposition, reconciliation, GRN. Open: pre-sales warehouse deduction (P0 for any distributor that sells from warehouse, not only vans), settlement-to-reconciliation link (P1), opening-balance tool (P1), mobile stock screens (P1), reorder/replenishment and stock-take for warehouses (P2).

## Update after M3
Closed: pre-sales warehouse deduction, settlement-to-ledger link, opening-balance tool, credit-note application, debit-note treatment, bounce charges, invoice-level discounts.
Open (priority): (P0) verify the mobile app runs and offline flows work on a device; apply and validate the migration drift fix on a copy of real data; (P1) mobile pre-sales order type, transfer receipt and return inspection screens; web screens for credit-note application, on-account application and debit-note collection; reservations on stock reports; (P1) VAT e-invoicing; (P2) price lists, UoM, commission, FEFO across vans.
