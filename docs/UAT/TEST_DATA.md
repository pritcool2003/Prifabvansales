# UAT Test Data

Provision on the **UAT** database only. Do not use production data copies with real PII unless contractually approved and masked.

---

## Accounts

| Role | Count | Notes |
|------|-------|-------|
| ADMIN | 1–2 | Full BO |
| ACCOUNTANT | 1–2 | Collections/returns/invoices |
| SALESMAN | ≥2 | Separate routes to prove scoping |
| WAREHOUSE | 1 | Stock adjust paths as implemented |

Reset passwords after UAT.

## Master data minimum

| Entity | Minimum | Notes |
|--------|---------|-------|
| Company settings / TRN | 1 | UAE VAT prints |
| Products | ≥200 | Include VAT classes; some barcode/SKU |
| Customers | ≥100 | Mix of credit limits; ≥1 blocked |
| Customer pricing | ≥10 overrides | For pricing tests |
| Promotions | ≥3 | Active window covering UAT dates |
| Routes / beat plan | 1 per salesman | Today’s weekday populated |
| Van + van stock | 1 assigned van | Quantities > 0 |
| Open invoices | ≥5 | For collections/returns |
| Document series | Seeded | Per go-live series scripts if applicable |

## Mobile-specific

| Data | Purpose |
|------|---------|
| Products with EAN/UPC/Code128 SKUs | Barcode tests |
| Customer with GPS coordinates | Geofence/check-in |
| Prior order for return | Original invoice reference |

## Negative data

| Case | Purpose |
|------|---------|
| Expired promotion | Ensure no discount |
| Insufficient van stock | Soft fail / warning as implemented |
| Customer over credit / blocked | Order blocked path |

## Generation helpers

Prefer existing project scripts where available (e.g. `npm run mobile:test-data` / `server/scripts/ensure-mobile-test-data.js`) against **UAT** only.
