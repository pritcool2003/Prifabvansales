# Bluetooth thermal printing: technical implementation proposal (M4.1)

**Status: PROPOSAL ONLY. Printing is not implemented in any build and has never been tested with a physical printer.** Nothing in this document is a test result. Statements about third-party libraries come from a quick web search that returned little documentation; each library claim marked "verify" must be checked on the package's npm page and repository before a decision is signed off.

## 1. What already exists in the app
The printing layer in `mobile-app/src/services/printing/` is already built around a pluggable transport:
- `PrinterService`, `PrinterFactory`, `PrinterAdapter`, `PrintQueue` (queued / retrying / failed jobs), `printerConfig.ts`.
- `escpos/EscPosEncoder.ts`: encodes a test page, an invoice document and plain text to ESC/POS bytes for 58 mm or 80 mm paper (`encodeTestPage`, `encodeInvoiceDocument`, `encodePlainText`).
- `adapters/EscPosBluetoothAdapter.ts` and `transport/BluetoothTransport.ts`: an `OptionalNativeBluetoothTransport` that loads `react-native-bluetooth-classic` through `utils/optionalModules.ts`. Without the native module every call fails with `NATIVE_MODULE_MISSING`.
- Typed errors: `BLUETOOTH_DISABLED, PERMISSION_DENIED, PRINTER_UNAVAILABLE, PRINTER_DISCONNECTED, OUT_OF_PAPER, TIMEOUT, UNSUPPORTED_CAPABILITY, CANCELLED, CORRUPTED_DATA, QUEUE_OVERFLOW, NATIVE_MODULE_MISSING, NOT_CONNECTED`.
- Server-side print data: `GET /api/mobile/print/invoices|collections|returns/:id`.
The missing piece is the native Bluetooth module in a custom build, real-printer validation, and the receipt content (Arabic, QR, VAT lines) described below.

## 2. Candidate libraries
| Library | Transport | Platform | Notes (verify each) |
|---|---|---|---|
| **react-native-bluetooth-classic** (already referenced in the code) | Bluetooth Classic SPP (RFCOMM) | Android only (iOS cannot open Classic sockets to arbitrary devices) | Generic byte-stream write, so ESC/POS from our own encoder works with any SPP printer. Needs a custom development / production build (not Expo Go) and the Android 12+ Bluetooth permissions. Check last release date and open issues. |
| react-native-ble-plx | BLE (GATT) | Android + iOS | Only for printers that expose a BLE write characteristic; many low-cost "Bluetooth" printers are Classic-only. Needs a separate write-chunking layer (MTU 20-512 bytes). |
| react-native-bt-thermal-printer, rn-bluetooth-classic-printer, react-native-receipt-printer, @finan-me/react-native-thermal-printer, react-native-pos-printer | mostly Classic SPP, some BLE / network / USB | mostly Android | Small packages with limited visible maintenance in the search results; they bundle their own formatting that would duplicate our `EscPosEncoder`. Not recommended as the primary choice unless a specific printer needs vendor commands. |
| Vendor SDKs (Epson ePOS, Star, Zebra Link-OS) | vendor protocol | varies | Best for a standardised fleet of one brand (status, paper-out, battery). Heavy native integration; only worth it if the customer fixes a printer model. |

**Recommendation:** keep our own ESC/POS encoder and use `react-native-bluetooth-classic` as the transport for the first release (Android is the only supported mobile platform of this app). Revisit a vendor SDK only if the customer standardises on one printer model and needs status reporting.

## 3. Protocols and printer support
- **Transport:** Bluetooth Classic Serial Port Profile (RFCOMM, UUID `00001101-0000-1000-8000-00805F9B34FB`), printer paired once in Android settings, then addressed by MAC.
- **Command set:** ESC/POS (Epson-compatible) for 58 mm (32 characters per line, Font A) and 80 mm (48 characters) printers. Required commands: initialise, align, bold/double-size, feed, partial cut (80 mm), code-page select, raster image (`GS v 0`), QR (`GS ( k`).
- **Not covered in v1:** CPCL / ZPL label printers, BLE-only printers, iOS.

## 4. Android compatibility
- Android 12 (API 31) and above: runtime permissions `BLUETOOTH_CONNECT` (and `BLUETOOTH_SCAN` only if discovery is used). Below API 31: `BLUETOOTH` / `BLUETOOTH_ADMIN` plus location for discovery. The permission request and the "permission denied" path map to the existing `PERMISSION_DENIED` error.
- Prefer listing **bonded (paired) devices** instead of scanning, which avoids the scan permission and the location requirement.
- Needs a development / production build with the native module linked (Expo prebuild config plugin or manual autolinking). The manifest additions go through the Expo config, not hand edits of the generated android folder.
- Must be tested on at least Android 10, 12 and 14 devices and two printer models (one 58 mm, one 80 mm).

## 5. Connection and reconnection design
1. Persist the selected printer (name, MAC, paper width) in secure storage.
2. Connect lazily at first print; keep the socket open while the app is foreground and idle for less than N minutes, close on background.
3. On `write` failure or `PRINTER_DISCONNECTED`: close, reconnect once (bounded wait, e.g. 5 s), resend the **whole job** (jobs are idempotent: one job = one receipt); after that mark the job `failed` with the typed error.
4. Serialise jobs through the existing `PrintQueue` (one writer at a time), write in chunks of 512-1024 bytes with a small delay to avoid buffer overruns on cheap printers.
5. Optional status poll (`DLE EOT n`) to detect paper-out / cover-open where the printer supports it, mapped to `OUT_OF_PAPER`; otherwise report "printed (unconfirmed)".

## 6. Receipt formatting
- Content: company name and TRN, "Tax Invoice" title, invoice number and date, customer, line items (qty x price, VAT), totals including VAT, payment status, signature line, QR code for the e-invoice reference. Credit notes must carry the words "Tax Credit Note" (FTA requirement, see `VAT_POLICY.md`).
- **Arabic**: most thermal printers have no Arabic shaping. Two options: (a) printer code page CP864 / CP1256 with pre-shaped and reversed text (fragile), or (b) render the whole receipt (or only the Arabic lines) to a monochrome bitmap and print it with raster commands (robust, larger payload, slower). Proposal: (b) for any receipt containing Arabic, (a) for pure Latin receipts.
- Layout engine: fixed-width column formatter with word wrap, driven by paper width (32 / 48 chars), rounded money in AED with two decimals taken from the server's print payload (no recomputation on the device).
- A "preview == print" test compares the text model against the thermal output (the existing `PRINTING.md` parity checklist).

## 7. Retry and error handling
- Retry policy: connection errors retry with exponential back-off up to 3 attempts, user-visible job states `queued / printing / retrying / failed / printed`, a "Reprint" action for failed jobs, never an automatic reprint of a job that was reported printed.
- Errors shown in plain language per code (bluetooth off -> "Turn Bluetooth on", permission denied -> link to settings, printer unavailable -> "Printer not found, check it is on and paired", disconnected mid-print -> retry prompt).
- Offline: jobs are generated from locally stored documents, so printing works without a network; reprints of a synced document are marked as copies.
- Every print attempt (document id, user, result) is written to a local log and synced for audit.

## 8. Plan, effort and acceptance
| Step | Effort (estimate) |
|---|---|
| Add the native module and permissions to a custom build, bonded-device picker, connect / write / disconnect | 2-3 days |
| Wire `EscPosBluetoothAdapter` to the real module, chunked writes, reconnect-once logic | 2 days |
| Receipt layouts (invoice, collection receipt, credit note) for 58 / 80 mm, QR, TRN, VAT | 3 days |
| Arabic raster rendering | 2-3 days |
| Hardware test on 2 printers x 3 Android versions, fix list | 3-5 days |

Acceptance criteria (all on real hardware): pair, print a test page, print an invoice with 20 lines, print Arabic customer name correctly, turn the printer off mid-job and recover with a reprint, deny the permission and see the correct message, print offline, restart the app and reprint, 100 receipts in a row without a lost or duplicated job.

## 9. Risks
- Cheap printers differ in code pages, buffer size and cut support; a printer compatibility list must be maintained.
- Classic Bluetooth pairing and range problems are a field issue, not a software one; a "Reprint last receipt" button is essential.
- The library's maintenance status is unverified; keep the `BluetoothTransport` interface so the module can be replaced without touching the encoder or queue.

## 10. M4.2 update: verified library evidence and single recommendation
Nothing was installed or implemented; no printer was available. Facts below were read from the npm registry and GitHub on 2026-11-07.

| Library | Version / date | Downloads | Transport | Verdict |
|---|---|---|---|---|
| **react-native-bluetooth-classic** | `1.73.0-rc.17` (latest dist-tag is a release candidate, 2025-11-19); repository pushed 2026-10-24; 27 open issues; 269 stars; MIT | ~85.7k / month | Bluetooth **Classic (SPP/RFCOMM)**; iOS only for MFi accessories | **Recommended** |
| react-native-esc-pos-printer | 4.5.1 (2026-10-28) | ~65k / month | Epson ePOS SDK wrapper | Epson printers only; rejected for a mixed fleet |
| react-native-ble-plx | 3.5.1 (2026-02-18) | ~971k / month | BLE only | Healthy, but most low-cost thermal printers use Classic SPP; BLE only if the chosen printer model is BLE |
| thermal-receipt-printer-image-qr, brooons, bt-thermal-printer | 2022-2024 / 8 downloads | negligible | mixed | Unmaintained or obscure; rejected |

**Recommendation (one library): `react-native-bluetooth-classic`, pinned to the exact version `1.73.0-rc.17`, used behind the existing `BluetoothTransport` interface, with the project's own ESC/POS encoder (Arabic via raster/bitmap or the printer's code page, not font files).**

Why: it is the only maintained library that covers Classic SPP, which is what the common 58 mm and 80 mm Android thermal printers speak; it is MIT licensed and active; and it keeps the printer protocol in our code so the library can be replaced without touching receipts.

Conditions and risks to clear before any implementation:
1. The only published release line is a **release candidate**; pin the exact version, review its changelog and test on target Android versions (12+ needs `BLUETOOTH_CONNECT` and `BLUETOOTH_SCAN` at runtime; 11 and below need location).
2. The README does not document permissions for Expo, an Expo config plugin, or the binary write type (raw bytes vs base64). These must be proven in a spike on a **custom dev build** (not Expo Go). Treat as unverified.
3. The library manifest declares `BLUETOOTH`, `BLUETOOTH_ADMIN` (maxSdk 30), `BLUETOOTH_SCAN` (minSdk 31, neverForLocation), `BLUETOOTH_CONNECT` (minSdk 31), `ACCESS_FINE_LOCATION`; the release manifest and Play data-safety form must be reviewed.
4. Arabic/English mixed rendering, paper widths (58/80 mm), reconnection and offline print queue need testing with **real printers** (at least the two models the business will deploy).
5. Printing remains **not implemented**: do not claim it works until a printed receipt from a real device and printer is evidenced.

Next step if approved: a one-day spike on a physical device with one purchased printer; acceptance = pair, print a 58 mm and 80 mm receipt with Arabic customer name, recover from printer power-off, queue while offline.
