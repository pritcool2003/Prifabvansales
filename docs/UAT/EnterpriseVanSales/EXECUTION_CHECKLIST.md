# Enterprise Van Sales — UAT Execution Checklist

**Build / tag:** _____________  
**API URL:** _____________  
**APK versionCode:** _____________  
**Tester:** _____________  
**Date:** _____________  

Mark each applicable row: ☐ Pass · ☐ Fail · ☐ Blocked · ☐ N/A  

Fail/Blocked → file defect using [DEFECT_TEMPLATE.md](./DEFECT_TEMPLATE.md).

---

## 0. Pre-flight

| # | Item | Result |
|---|------|--------|
| 0.1 | `/health` 200 | ☐ |
| 0.2 | `/ready` 200 | ☐ |
| 0.3 | `uat:preflight` pass | ☐ |
| 0.4 | `test:security` 12/12 | ☐ |
| 0.5 | Preview APK installed (`com.vansales.executive`) | ☐ |
| 0.6 | `release:preflight` pass for that API URL | ☐ |
| 0.7 | Test users for all five roles ready | ☐ |

---

## 1. Environment & backend

| # | Case IDs | Result |
|---|----------|--------|
| 1.1 | VS-ENV-001…007 (local) or UAT deploy equivalent | ☐ |
| 1.2 | VS-BE-001…007 | ☐ |
| 1.3 | VS-APK-001…005 | ☐ |

---

## 2. Auth & roles

| # | Case IDs | Result |
|---|----------|--------|
| 2.1 | VS-AUTH-001…006 | ☐ |
| 2.2 | VS-ROL-001…007 | ☐ |

---

## 3. Master data (BO)

| # | Case IDs | Result |
|---|----------|--------|
| 3.1 | Products VS-PRD-* | ☐ |
| 3.2 | Customers VS-CUS-* | ☐ |
| 3.3 | Beat/Routes VS-BEAT-001…004 | ☐ |
| 3.4 | Customer pricing VS-PRICE-001…002 | ☐ |
| 3.5 | Promotions VS-PROMO-001 | ☐ |
| 3.6 | Company VAT/TRN VS-VAT-001 | ☐ |

---

## 4. Warehouse & van load

| # | Case IDs | Result |
|---|----------|--------|
| 4.1 | VS-VAN-001…005 (BO/API) | ☐ |
| 4.2 | VS-VAN-006…008 (Mobile) | ☐ |

---

## 5. Sales Executive field day

| # | Case IDs | Result |
|---|----------|--------|
| 5.1 | VS-SE-001…011 | ☐ |
| 5.2 | VS-BEAT-005…007 | ☐ |
| 5.3 | VS-PRICE-003 | ☐ |
| 5.4 | VS-PROMO-002…004 | ☐ |
| 5.5 | VS-VAT-002 | ☐ |

---

## 6. Documents & print

| # | Case IDs | Result |
|---|----------|--------|
| 6.1 | VS-INV-001…009 | ☐ |
| 6.2 | Printer hardware (optional / waiver) | ☐ / Waived ___ |

---

## 7. Device framework

| # | Case IDs | Result |
|---|----------|--------|
| 7.1 | VS-DEV-001…008 | ☐ |

---

## 8. Collections / returns / credit notes / settlements

| # | Case IDs | Result |
|---|----------|--------|
| 8.1 | VS-COL-* | ☐ |
| 8.2 | VS-RET-* | ☐ |
| 8.3 | VS-CN-* (BO only) | ☐ |
| 8.4 | VS-SET-* | ☐ |

---

## 9. Dashboard, reports, notifications, sync

| # | Case IDs | Result |
|---|----------|--------|
| 9.1 | VS-RPT-* | ☐ |
| 9.2 | VS-NOT-* | ☐ |
| 9.3 | VS-SYNC-001…004 | ☐ |

---

## 10. API / DB / security / performance / regression

| # | Case IDs | Result |
|---|----------|--------|
| 10.1 | VS-API-* | ☐ |
| 10.2 | VS-DB-* | ☐ |
| 10.3 | VS-SEC-* | ☐ |
| 10.4 | VS-PERF-* (record timings) | ☐ |
| 10.5 | VS-REG-* | ☐ |

---

## 11. Out of scope confirmation

| # | Item | Confirmed N/A |
|---|------|----------------|
| 11.1 | No e-commerce storefront / wishlist / loyalty / wallet tests executed as product gaps | ☐ |
| 11.2 | Biometrics / mPOS / voice AI not failed as defects | ☐ |
| 11.3 | Expo Go not used as offline acceptance evidence | ☐ |

---

## Execution summary

| Metric | Count |
|--------|-------|
| Pass | |
| Fail | |
| Blocked | |
| N/A | |
| Critical open | |
| High open | |

**UAT Lead recommendation:** Continue / Rework / Ready for Sign-off  
**Signature:** _____________ **Date:** _____________
