# Smoke Test Checklist

**When:** Every UAT/Pilot build before wider distribution (~30–45 min).

| # | Check | Pass |
|---|-------|------|
| 1 | `/health` → 200 | ☐ |
| 2 | `/ready` → 200 | ☐ |
| 3 | Web login | ☐ |
| 4 | BO customers list loads | ☐ |
| 5 | Mobile login | ☐ |
| 6 | Dashboard loads | ☐ |
| 7 | Route / Beat Plan opens | ☐ |
| 8 | Customers list opens | ☐ |
| 9 | Create Order opens (native build) | ☐ |
| 10 | Sync Center opens | ☐ |
| 11 | Collections list opens | ☐ |
| 12 | Returns list opens | ☐ |
| 13 | Print Preview from an order/invoice | ☐ |
| 14 | Logout | ☐ |

**Build:** ______ **API:** ______ **Tester:** ______ **Date:** ______

Fail any row → do not distribute build.
