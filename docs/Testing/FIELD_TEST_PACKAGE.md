# Field Test Package

Execute on a **native EAS preview/production build** with HTTPS API. Not valid on Expo Go for offline modules.

---

## Sales Executive — Full Day Workflow

| Step | Action | Pass |
|------|--------|------|
| 1 | Login (online) | ☐ |
| 2 | Sync / bootstrap completes | ☐ |
| 3 | Day Start (odometer / vehicle notes) | ☐ |
| 4 | Open today’s Route | ☐ |
| 5 | Navigate to first customer; check-in | ☐ |
| 6 | Review customer credit / history | ☐ |
| 7 | Create order (pricing + promo + VAT) | ☐ |
| 8 | Print Preview → PDF → Share | ☐ |
| 9 | Optional thermal print | ☐ |
| 10 | Record collection | ☐ |
| 11 | Capture return with photo if needed | ☐ |
| 12 | Continue remaining stops | ☐ |
| 13 | Day End settlement (cash/stock variance) | ☐ |
| 14 | Final sync; confirm Sync Center clean | ☐ |
| 15 | Logout | ☐ |

---

## Offline Workflow

1. Complete online login + sync.  
2. Enable airplane mode.  
3. Create order, collection, return (photo from local camera).  
4. Open Print Preview from offline snapshot; generate PDF if supported offline.  
5. Attempt Day End settlement — expect queue messaging if offline.  
6. Disable airplane mode; sync; verify **no duplicates**.  

## Online Workflow

Repeat order/collection/return/settlement with stable network; confirm immediate server visibility in BO for salesman scope.

## Customer Visit Workflow

Route → customer → GPS permission → check-in/out as implemented → notes.

## Order Workflow

Select customer → add products (search + barcode) → verify customer price → promotion → VAT totals → submit → open Order Detail → Invoice/Print.

## Collection Workflow

Collections → New → invoice/customer → amount/method → submit → appears in list → BO accountant visibility rules.

## Return Workflow

Returns → New → invoice/product/qty → condition → camera/gallery evidence → submit → approval path in BO.

## Settlement Workflow

Day End → review variance fields → submit → `settlementsAPI` success or offline queue → BO Settlements list.

---

## Capability validations

### Printer

Discover → Connect → Test print → Invoice print → paper 58/80 (see printer matrix).

### GPS

Grant/deny; current position on route; mocked location secondary-auth flag behavior if observed.

### Camera / Gallery

Returns + Merchandising; compression/quality acceptable; offline queue option when enabled.

### Notifications

Register after login; send test push from server/Expo if configured; tap opens `route`/`screen` from payload.

### Barcode

Scan QR/EAN/UPC/Code128 samples; unknown code shows not-found.

### Battery

Full day script on mid-tier device; note % start/end; GPS tracking impact.

### Network switching

Wi‑Fi → cellular → offline → online during sync; no crash; queue drains.

---

## Sign-off

Executive: ______ Device: ______ Build: ______ Date: ______
