# M4.2 Android test matrix

**No physical Android device was available. Every "Physical device" cell below is NOT TESTED.** The emulator is an x86_64 image; it is not a substitute and no emulator result is presented as a device result.

Legend: **PASS** (observed this milestone), **PASS (M4.1)** (observed in M4.1, not repeated), **DEFECT**, **NOT TESTED**, **N/A**. Environments: *Auto* = automated test, *Emu* = Android emulator x86_64 signed release build with Metro stopped, *Phys* = physical ARM64 device.

## 1. Release build and configuration (WS1)
| Check | Auto / static | Emu | Phys |
|---|---|---|---|
| ARM64 ABI config: `abiFilters` honours `-PreactNativeArchitectures` (default arm64-v8a) | PASS (preflight; built APK contains only arm64-v8a) | N/A: an arm64-only APK crashes on the x86_64 emulator (`couldn't find DSO libreactnative.so`) | NOT TESTED |
| Production signing fails closed without keystore | PASS (negative test: build refuses) | N/A | NOT TESTED |
| No debug signing in release | PASS (apksigner: signer is not "Android Debug") | PASS | NOT TESTED |
| HTTPS enforced (`assertSecureApiUrl`, preflight rejects http, local, private, `.invalid`) | PASS (negative tests A-G) | PASS (insecure flag only with explicit opt-in, logs `[SECURITY]`) | NOT TESTED |
| Cleartext disabled in distributable manifest | PASS (`usesCleartextTraffic` 0x0 via aapt) | N/A | NOT TESTED |
| Backup disabled (`allowBackup` 0x0) | PASS | N/A | NOT TESTED |
| No hard-coded dev API URL in source / bundle | PASS (source scan; bundle extracted: expected URL present, `localhost:3001`, `10.0.2.2`, `192.168.`, placeholder absent) | N/A | NOT TESTED |
| Reproducible build procedure | `scripts/release-android.js` (preflight, cached-bundle purge, gradle, artifact verification, `release-manifest.json`). Built APK 34,517,787 bytes, sha256 `fb10e2c2…` with a TEST key | N/A | NOT TESTED |

Known limitation: `-PallowCleartext=true` did not change the manifest in testing; emulator tests used a temporary `src/release/AndroidManifest.xml` overlay, which was deleted and which the preflight now rejects.

## 2. Required physical-device checklist (all NOT TESTED)
Install ARM64 release APK · start without Metro · login · initial sync · customer/product data correct · create order · record collection · create return · van unload · stock count · end-of-day settlement · offline use, app kill and restart with queued work · reconnection and queue drain · GPS · camera · image upload · upgrade that preserves local data (install new build over old, same signing key). Plus: low-memory behaviour, battery optimisation, Android 11/12/13/14 permission prompts, tablets, Arabic locale, Bluetooth printer pairing.

## 3. Workflow validation (WS3)
| Workflow | Automated | Browser | Emulator | Phys |
|---|---|---|---|---|
| Login, auto initial sync, scope pruning, offline restart (cached profile/statement) | server tests + queue tests | N/A | PASS (M4.1) | NOT TESTED |
| Customer Detail receivables (credit limit, invoices, receipts, credit/debit notes, PDC, aging, balance) equal web and database | statement equivalence tests | PASS | PASS (M4.1; re-seen on screen this milestone) | NOT TESTED |
| **New Order**: product list, quantity, review totals, local save, queue | queue + order service tests | PASS (web order) | **PASS this milestone** for steps to "Order Created": 2 x 20.00 + 1 x 5.00 = 45.00, VAT 5% 2.25, grand total 47.25, projected balance 588 + 47.25 = 635.25 matches. **Sync to server: DEFECT D1** | NOT TESTED |
| Collections | idempotency, duplicate-payment and overpayment tests (S7a/S7b) | PASS | NOT TESTED by hand | NOT TESTED |
| Returns | tests | PASS | NOT TESTED by hand | NOT TESTED |
| Van Unload | tests | PASS | NOT TESTED by hand | NOT TESTED |
| Stock Count | tests | PASS | NOT TESTED by hand | NOT TESTED |
| End-of-Day settlement | tests | PASS | NOT TESTED by hand | NOT TESTED |
| Image upload | storage tests | N/A | NOT TESTED | NOT TESTED |
| Pending stock-conflict banner (web fulfilment page) | service tests | **NOT TESTED**: no pending conflict was created in this milestone | N/A | N/A |
| Sync Center: shows conflict with reason and suggested action; Retry and Discard buttons; queue survives logout/login | N/A | N/A | PASS | NOT TESTED |

Honest summary: of the eight priority screens, only **New Order** was exercised by hand in this milestone, and it exposed a blocking defect. Collections, Returns, Van Unload, Stock Count, End-of-Day and image upload remain without hand-tapped emulator coverage; their server logic is covered by automated tests and (where marked) browser tests.

## 4. Defects found (this milestone)
| ID | Severity | Where | Steps to reproduce | Expected | Actual | Status |
|---|---|---|---|---|---|---|
| **D1** | **High (blocks every order from a synced customer)** | `mobile-app/src/screens/orders/CreateOrderScreen.tsx` | 1. Sign in, let initial sync deliver a customer. 2. Customer Detail → Create Order → add products → Review → Confirm. 3. Open More → Sync Center. | Order posted to server | The queued payload carried the **local WatermelonDB customer id** (`customer_id: selectedCustomer.id`), so the server answers `CUSTOMER_NOT_FOUND` and the order sits in **Conflict**. The same screen requested `/mobile/customers/<local id>/ledger` and `/pricing` (HTTP 404 in the API log), so the credit/ledger check and online price enrichment never worked. | **Code fixed** (use `serverId`; type-checked). **Not re-verified on a device** (needs a rebuilt APK). Needs a regression test. Why automated tests missed it: they posted orders with server ids directly through the API, bypassing the screen. |
| D2 | Low | Mobile session handling | Switch the API to a database where the user has a different id; press Refresh | Prompt to log in again | "Sync failed: HTTP 403 on /api/sync/bootstrap" with no sign-out prompt. Only reproducible after a database change, not in normal operation | Open, not fixed |
| D3 | Medium | Profile → Logout | Create an order that is still unsynced; log out | Warning that unsynced work exists | Logs out silently. The queued item **survived** logout and login (no loss), but the user is not warned | Open |
| D4 | Low (test-setup finding, not a product defect) | Evaluation | Run the API against a different scratch database than the one the device synced from | n/a | A queued order for a customer unknown to that database goes to Conflict. The Conflict card, reason and action text behaved as designed | Explained |
| D5 | Low | Sync Center | Press Retry on a Conflict item | Item re-sent | Item is reset to pending, retried on the next sync and re-enters Conflict with the same reason; the screen gives no feedback that a retry happened | Open |

## 5. What would make this matrix green
Rebuild with the D1 fix and re-run the New Order → server → web order check; hand-run the remaining six workflows on an emulator; then run section 2 on at least two physical ARM64 devices (one low-end, Android 11 and one current).
