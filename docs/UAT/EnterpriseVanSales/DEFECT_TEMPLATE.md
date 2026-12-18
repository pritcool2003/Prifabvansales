# Enterprise Van Sales — Defect Report Template

Use for UAT / Pilot / Production. **Never attach passwords, JWT, refresh tokens, or database URLs.**

---

## Defect ID

`VS-DEF-YYYYMMDD-###`

## Title

`[Module] Concise failure statement`

Examples: `[CreateOrder] Offline sync created duplicate order` · `[Settlements] ACCOUNTANT approve returns 500`

## Classification

| Field | Value |
|-------|-------|
| Severity | Critical / High / Medium / Low |
| Priority | P1 / P2 / P3 / P4 |
| Environment | Local / UAT / Pilot / Production |
| Build / Git tag | |
| Mobile versionCode / EAS build | |
| API hostname | (no secrets) |
| Platform | Web BO / Android / iOS |
| Device / Browser | |
| Role | ADMIN / ACCOUNTANT / SUPERVISOR / WAREHOUSE / SALESMAN |
| Network | Online / Offline / Switching |
| Test case ID | e.g. VS-SE-005 |
| `X-Request-Id` | |
| Sentry event ID | |
| Document nos. | Order / Invoice / CN / Settlement / Return |

## Module (pick one — real product areas)

- [ ] Auth  
- [ ] Sync / Offline  
- [ ] Beat Plan / Route  
- [ ] Customers  
- [ ] Products  
- [ ] CreateOrder / Pricing / Promo / VAT  
- [ ] PrintPreview / PDF / Share / Printing Framework  
- [ ] Device Framework (Camera/Gallery/GPS/Barcode/Notifications)  
- [ ] Collections / PDC  
- [ ] Returns  
- [ ] Credit Notes  
- [ ] Settlements / Day End  
- [ ] Van Stock / Load / Warehouse  
- [ ] Reports / Dashboard  
- [ ] Security / Permissions  
- [ ] Other: ________  

## Steps to reproduce

1.  
2.  
3.  

## Expected (per implemented behavior)

## Actual

## Evidence

Screenshots / video / API response snippet (redact secrets) / DB observation (IDs only)

## Workaround

## Out of scope?

If the expected behavior is biometrics, mPOS, storefront, wishlist, etc. → mark **Invalid – Out of Scope** and cite `MASTER_UAT_PLAN.md` §4.

## Resolution

| Field | Value |
|-------|-------|
| Status | New / Confirmed / Fixed / Waived / Rejected |
| Fixed in build | |
| Verified by | |
| Waiver rationale | |
