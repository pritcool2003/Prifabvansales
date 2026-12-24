# Competitor Feature Matrix

Competitor expectations are **unverified** (see market research); "Ours" is from code review. Gap = shortfall versus what UAE buyers commonly expect (industry practice, not verified vendor data).

| Feature | Competitors | Ours | Gap |
|---|---|---|---|
| Offline sales | Claimed by most | Yes (WatermelonDB, queue, idempotency); device-untested | Med (verify) |
| Journey planning / GPS / geofence | Common | Partial-Yes | Low-Med |
| Van load/unload/approval | Common | Partial | Med |
| Multi-company / multi-branch | Common in ERP-based | No | **Critical** |
| VAT invoice (5%, TRN, AR/EN print) | Expected | Partial-Yes | Med |
| E-invoicing PINT AE | Emerging | Stub | **Critical (date TBC)** |
| Credit/debit notes | Expected | Partial | Med |
| Collections with allocation / on-account | Expected | Single-invoice only | **Critical** |
| PDC lifecycle | Expected in UAE | Stub | **Critical** |
| Bank transfer receipts | Expected | Missing | High |
| Price lists, UoM/packs | Expected | Missing | High |
| Promotions (BxGy, slabs, combos) | Common | Partial (4 overlapping modules) | Med |
| Credit limit / hold at order | Expected | Sync-time check only | Med |
| Batch/expiry FEFO | Common FMCG | Batch exists; FEFO unverified | Med |
| Commission | Common | Not found | High |
| ERP integration | Expected | Outbox only | High |
| Arabic mobile UI / RTL | Common | No | Med |
| Profitability reports | Common | No | Med |
