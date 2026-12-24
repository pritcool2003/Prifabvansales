# Module Status (static code review; NOT yet verified end-to-end at runtime)
Legend: FI full, PI partial, ST stub/static, NI not implemented, RISK implemented-with-concerns.
| Module | Status | Evidence / notes |
|---|---|---|
| Customers/Products/Categories/Brands/Suppliers | PI-FI | CRUD pages + API; no UoM, no price-list entity |
| Warehouses, GRN/PO, stock transfers | IMPLEMENTED + TESTED (M2) | GRN + PO receiving, batch/expiry/status stock, transfer dispatch/receipt/resolve; web warehouse page rebuilt (not browser-tested) |
| Orders -> invoice -> VAT | RISK | orderService + vatService; line-level rounding, discount applied per line only; invoice-level discount unverified |
| Van sales/pre-sales/direct | PI | mobile order + sync; offline negative stock allowed + flagged |
| Delivery | PI | DDD slice; delivery state only PENDING/DELIVERED |
| Returns / credit / debit notes | PARTIAL (M2) | returns now create credit note on approval and restock only via inspection (tested); debit notes untouched; credit-note application to invoices pending |
| Collections | IMPLEMENTED + TESTED (M1) | multi-invoice allocation, partial, on-account, reversal, row locks; API tested on scratch DB; web form still single-invoice; mobile unchanged |
| PDC | IMPLEMENTED + TESTED (M1) | lifecycle service + API + web tracker; UI not browser-tested |
| Cash/session/settlement | PI-FI | settlementService 456 LOC, denominations, variance; strongest area |
| Load request/approval/unload, van-to-van | IMPLEMENTED + TESTED (M2) | approve->issue workflow, unload, van transfer approval; mobile has no unload screen |
| Journey plans/beat/route optimization | PI | JP + BeatPlan + optimizer (possible duplication between Route, BeatPlan, JourneyPlan) |
| GPS/geofence/visits | PI | LocationLog, CustomerVisit, geofenceRadius |
| Pricing/promotions/schemes/discounts | PI | 4 overlapping entities (Discount, Promotion, Scheme, CustomerPricing); no price lists, effective-dating to check; mobile PromotionEngine parity tests exist |
| Targets/commission | PI | SalesTarget exists; commission engine not found |
| Approvals/audit/permissions | PARTIAL | auditService (M1) used by collections/PDC only; other modules unaudited; matrix vs requireRole inconsistent |
| E-invoicing | ST | hash/QR/log fields, services ~80 LOC each; no PINT-AE/ASP integration |
| Arabic/RTL | PI | web translations.ts (171 lines); mobile UI not Arabic; print bilingual |
| Reports/analytics | PI | operationalReportService + analytics; profitability absent |
| Extras (AI, merchandising, gamification, multi-currency) | PI | scope creep relative to core; deprioritise |
| Stock ledger / reconciliation | IMPLEMENTED + TESTED (M2) | idempotent ledger, integrity checker, ledger-derived EOD reconciliation; EOD settlement counts not yet linked |
| Pre-sales warehouse deduction | NOT IMPLEMENTED | office orders never reduce warehouse stock |
| Warehouse allocation + office/pre-sales fulfilment | IMPLEMENTED + INTEGRATION/HTTP TESTED (M3); web workflow driven in a browser | strategies configurable; mobile pre-sales needs `order_type` from the app |
| EOD settlement (stock) | IMPLEMENTED + INTEGRATION/HTTP TESTED (M3) | server-derived; mobile End Day rewired (not device-tested) |
| Opening balances | IMPLEMENTED + INTEGRATION/HTTP TESTED (M3) | import template; web form validation seen in browser |
| Credit/debit notes, allocation | IMPLEMENTED + INTEGRATION TESTED (M3) | credit notes settle invoices; debit notes collectable |
| VAT / discounts | IMPLEMENTED + UNIT/INTEGRATION TESTED (M3) | line-level VAT rounding; invoice-level discount pro rata |
| Mobile unload / stock count / offline queue | IMPLEMENTED (code + typecheck + server HTTP tests); NOT device-tested | startup JS error on emulator |
