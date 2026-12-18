# Business Workflows - status (M1/M2 items integration + HTTP tested on a scratch DB; others code-reviewed only)

1. Customer -> credit approval -> price: partial (credit limit field; no approval step; no price lists)
2. Product -> pricing -> promotion: partial
3. Stock receipt -> GRN -> inventory: IMPLEMENTED + integration/HTTP tested (M2)
4. Journey plan -> assignment: partial/yes
5. Load request -> approval -> van load: IMPLEMENTED + integration/HTTP tested (M2); mobile request screen re-pointed (typecheck only)
6. Route start -> visit -> order: yes (mobile)
7. Order -> price -> discount -> VAT -> invoice: yes; rounding and discount rules need tests
8. Invoice -> delivery -> collection: collection IMPLEMENTED + tested (M1: multi-invoice, partial, on-account); delivery posting of warehouse stock not implemented
9. Return -> inspection -> stock -> credit note: IMPLEMENTED + integration tested (M2); credit note is Pending Approval; no mobile inspection
10. EOD unload -> stock reconciliation -> closure: stock side IMPLEMENTED + tested (M2, ledger-derived); cash side unchanged; settlement not yet linked to stock reconciliation
11. Van-to-van transfer: IMPLEMENTED + integration/HTTP-auth tested (M2); single-step receipt
12. Payment -> receipt -> outstanding: IMPLEMENTED + tested (M1); web form still single-invoice
13. PDC receipt -> deposit -> realize/bounce: IMPLEMENTED + tested (M1)
14. Targets -> commission: targets only
15. Approval -> authorize -> complete: partial (coverage varies)

Per-workflow detail (preconditions, validations, transactions, states, audit) will be written as each is hardened.

## Update after M3
- 7. Order -> price -> discount -> VAT -> invoice: IMPLEMENTED + tested (item and invoice discounts, inclusive/exclusive, half-up rounding).
- 8. Invoice -> delivery -> collection: IMPLEMENTED + tested for office/pre-sales (approve -> reserve -> pick -> deliver deducts stock once -> invoice).
- 9. Return -> inspection -> stock -> credit note: credit note now settles the invoice on approval (tested end to end).
- 10. EOD: settlement stock side server-derived, supervisor approval posts adjustments once (tested; mobile not device-tested).
- 13. PDC bounce: charges become a debit note, collectable (tested).
- New: opening balances (idempotent, approved, ledgered).
