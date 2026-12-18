# UAT Detailed Test Cases

IDs use `TC-{AREA}-{nnn}`. Record Pass/Fail/Blocked + evidence (screenshot, document number, `X-Request-Id`).

---

## Authentication & session

| ID | Steps | Expected |
|----|-------|----------|
| TC-AUTH-001 | Login web as ADMIN with valid creds | Dashboard loads; session cookie auth (no JWT in localStorage) |
| TC-AUTH-002 | Login mobile as SALESMAN | Lands on Main; user context set |
| TC-AUTH-003 | Wrong password | Clear error; no session |
| TC-AUTH-004 | Logout mobile | Token removed; Login screen; push token removal attempted |
| TC-AUTH-005 | Restricted role opens forbidden BO page | Authorization error; no data leak |

## Bootstrap & sync

| ID | Steps | Expected |
|----|-------|----------|
| TC-SYNC-001 | First login native → wait for bootstrap | Customers/products available offline |
| TC-SYNC-002 | Header sync with pending badge | Pending decreases after success |
| TC-SYNC-003 | Sync Status screen | Shows pending/retry/failed coherently |
| TC-SYNC-004 | Airplane mode → create order → reconnect → sync | One order server-side (idempotent) |

## Route / visit

| ID | Steps | Expected |
|----|-------|----------|
| TC-RTE-001 | Open Beat Plan / Route | Today’s plan visible |
| TC-RTE-002 | Check-in with GPS granted | Visit recorded / geofence rules applied as implemented |
| TC-RTE-003 | Deny location permission | Controlled failure via DeviceService; no crash |

## Order / pricing / promo / VAT

| ID | Steps | Expected |
|----|-------|----------|
| TC-ORD-001 | Create order online | Totals match VAT engine display |
| TC-ORD-002 | Customer with special pricing | Price from Customer Pricing, not list only |
| TC-ORD-003 | Cart eligible for promotion | PromotionEngine discount applied |
| TC-ORD-004 | Submit offline | Local temp document number; queued |
| TC-ORD-005 | Barcode scan add product | Via DeviceService scanner; product added or not-found alert |

## Invoice / PDF / print

| ID | Steps | Expected |
|----|-------|----------|
| TC-PRT-001 | Order Detail → Invoice / Print Preview | Snapshot HTML loads |
| TC-PRT-002 | Generate PDF | File created |
| TC-PRT-003 | Share PDF | System share sheet |
| TC-PRT-004 | Toggle A4 / thermal | Layout switches |
| TC-PRT-005 | Discover/connect/print test (if printer available) | Via `printerService` only |

## Collections & returns

| ID | Steps | Expected |
|----|-------|----------|
| TC-COL-001 | New collection against invoice | Saved; salesman scope only |
| TC-COL-002 | Offline collection | Queued; syncs once |
| TC-RET-001 | New return with photo (camera) | Evidence URI stored |
| TC-RET-002 | Return photo from gallery | Multi/single select works |
| TC-RET-003 | Accountant approve/reject (BO) | Status updates; audit preserved |

## Settlement / day

| ID | Steps | Expected |
|----|-------|----------|
| TC-DAY-001 | Day Start with odometer | Shift starts |
| TC-DAY-002 | Day End settlement submit online | Settlement created |
| TC-DAY-003 | Day End while offline | Settlement queued (`offline` messaging) |

## Back-office

| ID | Steps | Expected |
|----|-------|----------|
| TC-BO-001 | Admin create product/customer/route | Visible to assigned salesman after sync |
| TC-BO-002 | Settlements list | Reachable from sidebar |
| TC-BO-003 | Sync Issues | Reachable; shows conflicts/failures as implemented |
| TC-BO-004 | Private upload open | Auth required; not public URL |

## Device / ops

| ID | Steps | Expected |
|----|-------|----------|
| TC-DEV-001 | Merchandising camera + gallery | Via `deviceService` |
| TC-DEV-002 | Notifications permission + tap (if push configured) | Navigates using payload `route`/`screen` |
| TC-OPS-001 | Force render error → Error boundary | Retry works; crash recorded |
| TC-OPS-002 | Health via ops (dev/support) | Backend/DB/auth checks return statuses |

## Negative / security

| ID | Steps | Expected |
|----|-------|----------|
| TC-NEG-001 | Salesman API call to admin settings | 403 |
| TC-NEG-002 | Expired token | Refresh or re-login; no silent data corruption |
