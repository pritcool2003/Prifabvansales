# Enterprise Van Sales — UAT Sign-off Template

**Product:** Vansales Enterprise Van Sales Platform  
**UAT cycle:** _____________  
**Build / tag:** _____________  
**API:** _____________  
**Mobile APK:** _____________  

---

## Evidence attached

- [ ] Completed [EXECUTION_CHECKLIST.md](./EXECUTION_CHECKLIST.md)  
- [ ] Defect register (open Critical = 0, High = 0 or waived)  
- [ ] Offline idempotency proof (case VS-SE-005)  
- [ ] Role negative tests (VS-ROL-*)  
- [ ] Security suite result (`test:security`)  
- [ ] Device matrix rows for pilot devices  

---

## Scope confirmation

| Statement | Initials |
|-----------|----------|
| UAT covered only implemented Van Sales modules | |
| No e-commerce storefront/wishlist/loyalty/wallet expectations | |
| Expo Go not used as offline acceptance | |
| Credit notes validated on BO (`/dashboard/credit-notes`) | |
| Mobile settlement via Day End + BO Settlements | |

---

## Decision

| Option | Select one |
|--------|------------|
| **Accepted — proceed to Pilot** | ☐ |
| **Accepted with waivers — Pilot with restrictions** | ☐ |
| **Rejected — retest required** | ☐ |

### Waivers (if any)

| Defect ID | Severity | Restriction / mitigation | Approver |
|-----------|----------|--------------------------|----------|
| | | | |

---

## Signatures

| Role | Name | Date | Signature |
|------|------|------|-----------|
| UAT Lead | | | |
| Product Owner | | | |
| Engineering | | | |
| Mobile Owner | | | |
| Operations | | | |
| Accountant representative | | | |
| Field (Salesman) representative | | | |

---

## Next step

On **Accepted**: execute `docs/Pilot/PILOT_ROLLOUT_PLAN.md`.  
On **Rejected**: remediate Critical/High; re-run [EXECUTION_CHECKLIST.md](./EXECUTION_CHECKLIST.md) delta.
