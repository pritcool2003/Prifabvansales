# Administrator Guide

Back-office (Next.js dashboard). Roles: typically **ADMIN**.

## Common tasks

| Task | Where |
|------|-------|
| Manage products / categories | Products |
| Manage customers | Customers |
| Routes / beat assignment | Routes (as implemented) |
| Review orders / invoices | Orders / Invoices |
| Settlements oversight | Settlements (sidebar) |
| Sync problems | Sync Issues |
| Load requests | Van stock → Load Requests |
| PDC | Collections → PDC |
| Returns approval config | Returns |
| Users / roles | User management (as implemented) |
| Company / tax settings | Settings |

## Operational duties

1. Ensure DocumentSeries and numbering remain consistent after releases (coordinate with Ops).  
2. Do not expose private upload URLs.  
3. Create temporary UAT users; reset after tests.  
4. Monitor Sync Issues during Pilot mornings.  

## Security reminders

- Production CORS must list only trusted HTTPS origins.  
- Never share JWT secrets in chat.  
- Prefer least-privilege roles for staff.  

## Out of scope claims

Do not configure features that are not implemented (mPOS, biometrics, voice AI).
