# Competitor coverage: Mirnah RoutePro, WINIT, UCS SalesWorx (2026-12-24)

**Sources:** the vendors' public product pages, read on 2026-12-24:
- mirnah.com/routepro
- winitsoftware.com: home, /van-sales, /merchandising-solution, /b2b
- ucssolutions.com: home, /products/salesworx-field-sales-automation

Marketing pages list capabilities, not behaviour, so "covered" means VanSales has a working implementation of the stated capability. It does not mean it matches every detail of the vendor's product. The RoutePro Presales and Merchandising pages could not be fetched, and the SalesWorx walkthrough page lists no features.

Legend: **Covered** · **New** (built in this round, with tests) · **Partial** · **Gap** (not built) · **Out of scope** (separate product, not van sales).

## Field selling and route accounting

| Capability (vendor) | VanSales | Where |
|---|---|---|
| Customer 360: sales, invoices, payments, outstanding (all three) | Covered | Customer detail (web, mobile), receivables, statements |
| Journey / beat plans, actual route, sequence optimisation (all three) | Covered | Journey plans, beat plans, route optimisation, live tracking |
| Planned vs actual route (RoutePro "shows the actual journey") | **New (essential gaps)** | Planned vs Actual Route page: plan order vs check-in order, coverage, sequence adherence, GPS trail |
| Unvisited-outlet alerts (SalesWorx) | **New (essential gaps)** | Skip with reason on the phone (offline); hourly UNVISITED_OUTLET field alerts for outlets with neither a visit nor a reason |
| GPS geofenced check-in (WINIT, SalesWorx) | Covered; **New**: offline visits now checked too | `fieldControlService.evaluateVisitLocation` |
| Fake-GPS detection, tamper-proof trail (SalesWorx) | **New** | Field alerts; visits flagged `is_mocked_location`; Field Control page |
| OTP-based approval for exceptions (WINIT) | **New** | Supervisor approval codes (credit limit, geofence). Checked on the phone offline, redeemed once by the server |
| Barcode scanning (all three) | Covered | Order entry scanner |
| Ready-stock van sales and pre-sales (WINIT) | Covered | VAN_SALE and PRE_SALE orders |
| Credit-limit checks, cash/credit/short-term credit customers (WINIT, SalesWorx) | Covered | Credit limit, credit days, blocking; approval codes for exceptions |
| Promotions: discounts, free goods, schemes (all three) | Covered | Server promotion engine (line discounts, buy-X-get-Y) |
| Volume-based discounts and bundle pricing (SalesWorx) | **New (essential gaps)** | SLAB (by units or value) and BUNDLE (price per complete set) rule types; same result on the phone offline |
| Recommended / suggested order (WINIT, SalesWorx) | **New** | Suggested order from each customer's purchase history, available offline. Rule-based, not ML or seasonal |
| Recommended van load (WINIT) | Covered | Load balancing |
| Customer-wise and item-wise targets, performance dashboard (WINIT, SalesWorx) | **New** | Target lines with real achievement (the old screen showed 0); real targets on the phone |
| Call steps / guided selling (WINIT) | Partial | Visit tools group surveys, assets, shelf audit and contacts per customer; there is no enforced call-step sequence |
| Collections: cash, cheque, card, bank transfer (all three) | Covered | Collections, post-dated cheques, allocation to invoices |
| Vouchers (WINIT) | **New** | VOUCHER method, voucher number required, own settlement bucket |
| NFC / tap-to-pay (WINIT) | Gap | Needs an acquirer terminal SDK; card payments are captured from a standalone terminal |
| Returns against invoice, damaged/expiry returns (WINIT, SalesWorx) | Covered | Returns with approval routing |
| Return authorization thresholds (SalesWorx) | **New (essential gaps)** | Value and unit limits; returns within both are approved automatically, larger ones wait for a supervisor |
| Van-to-van transfers, truck load, reconciliation, stock audit (WINIT, SalesWorx) | Covered | Van transfers, load requests, stock count, reconciliation, ledger |
| End of day with supervisor endorsement (WINIT) | Covered | Settlements with approve/reject |
| Proof of delivery (RoutePro, WINIT) | Covered; delivery-proof endpoint added 24 Dec | Delivery proof note/photo |
| In-app e-signature (RoutePro, WINIT, SalesWorx) | **New** | Signature pad on the phone; SVG built on the server from stroke points |
| Tax invoice with QR, Bluetooth thermal printing (RoutePro, SalesWorx) | Covered | UAE tax invoice, PINT AE e-invoicing, ESC/POS Bluetooth |
| Invoice PDF by email (SalesWorx) | **New** | PDF tax invoice and SMTP email; sends nothing until configured |
| Zebra (ZPL) printers (SalesWorx) | Partial | ESC/POS printers (Bixolon, Epson, most 58/80 mm); no ZPL driver |
| Target-progress warnings (SalesWorx) | **New (essential gaps)** | TARGET_LAG alert once a week when sales are behind the month; LOW_VAN_STOCK alert and push |
| Two-way messaging, broadcasts, alerts (SalesWorx) | **New** | Messages (web and phone, offline replies), push notification on new messages |
| Contact management: buyers, delivery windows (SalesWorx) | **New** | Customer contacts, delivery window and days |
| Offline-first operation (all three) | Covered | WatermelonDB, sync queue, 30 s foreground sync |
| iOS and Android apps (all three) | Covered | Expo app (store builds pending accounts) |
| Rugged devices: Zebra, Honeywell (SalesWorx) | Not verified | Standard Android app; not tested on rugged hardware |
| Saudi ZATCA e-invoicing (RoutePro) | Gap | VanSales targets the UAE (Peppol PINT AE). ZATCA is needed only for Saudi customers |

## Retail execution and merchandising

| Capability | VanSales | Where |
|---|---|---|
| Surveys and audits with custom templates and photos (WINIT, SalesWorx) | **New** | Survey builder (7 question types), offline answers with photos, results |
| Asset management: coolers and POSM, placement, verification, purity, service requests (WINIT, SalesWorx, UCS AssetTrax) | **New** | Assets register, placement history, field checks, service requests |
| Planogram compliance (WINIT, SalesWorx) | Covered | Planograms and planogram checks |
| Share of shelf (WINIT, SalesWorx) | **New** | Own vs. competitor facings in shelf audits; Shelf Insights report |
| Out-of-stock and expiry checks (WINIT) | **New** for expiry; stock counts Covered | Shelf audit near-expiry quantity and date; expiry-risk report |
| Price check, promo check, competitor capture (WINIT, SalesWorx) | Covered | Competitor tracking (price, promotion, stock) |
| AI image recognition (WINIT) | Covered (needs an AI provider) | AI shelf analysis with a configurable provider |
| Attendance and time-in-outlet (WINIT) | Covered | Attendance, visit check-in/out duration |
| Marketing activity, secondary display, in-store/back-store execution (WINIT) | Partial | Can be captured with survey templates; no dedicated module |
| Perfect Store index (WINIT) | Gap | No combined store score yet; the inputs (surveys, planogram, share of shelf, assets) exist |

## Distribution, delivery, B2B

| Capability | VanSales | Where |
|---|---|---|
| B2B ordering portal: catalogue, account pricing, promotions, banners, templates, recurring orders (WINIT B2B) | **New** | `/portal` for customers; Customer Portal admin page |
| DMS: inventory, sales, promotions, pricing (WINIT) | Covered | Back office |
| Rebates and claims tracking (WINIT DMS) | Partial | Customer rebate field and credit/debit notes; no claims workflow |
| Real-time delivery tracking, route optimisation (WINIT, UCS DigIsal) | Covered | Deliveries, live tracking, route optimisation |
| Automatic delivery notifications (WINIT) | **New** | SMS/WhatsApp adapter, only to customers who agreed; sends nothing until configured |
| Supervisor monitoring, coaching, compliance (WINIT) | Covered; messaging and field alerts **New** | Live tracking, analytics, Field Control, Messages |
| Stock-taking and inventory apps (UCS StockTake, StockTrax) | Covered | Stock count, warehouse, ledger |
| ERP connectors: SAP B1/ECC/S4HANA, NetSuite, Dynamics 365, Tally (SalesWorx) | Partial | Export outbox with acknowledgement and code mappings; **new**: generic import API for customers, products and customer prices (`POST /api/integrations/import/:entity`, dry run). No prebuilt connector for a named ERP |
| Predictive AI / ML insights (WINIT, UCS) | Gap | Suggested orders are rule-based; no forecasting model |
| B2C e-commerce, SMS marketing campaigns (Reson8, CampaignHub), gift cards (CardLite), pharma CRM (PharmaWorx), Samsung Knox device management, AI support agents | Out of scope | Separate products |

## Summary
- **Built in this round (13 capabilities):**
  - surveys
  - assets
  - customer and item targets
  - recommended orders
  - approval codes
  - fake-GPS and geofence alerts (including offline visits)
  - messaging
  - delivery e-signature
  - share of shelf and expiry checks
  - customer contacts and delivery windows
  - vouchers
  - invoice PDF and email with SMS/WhatsApp notices
  - the B2B portal
- **Remaining gaps**, each needing a business decision, a contract or a specification:
  - Saudi ZATCA, only if selling in Saudi Arabia;
  - prebuilt ERP connectors, which need the customer's ERP and credentials;
  - NFC tap-to-pay, which needs an acquirer SDK;
  - a Perfect Store index, which needs its scoring rules;
  - a claims workflow;
  - ML forecasting;
  - a Zebra ZPL printer driver.
- **Verification:**
  - Server suite: 873/875 tests pass. The 2 failures need IPv6, which this sandbox lacks.
  - New test files cover each capability.
  - Web and mobile type checks and the Next.js production build pass, and the Android bundle exports.
  - A headless-browser walkthrough covered the customer portal (sign-in, password change, own prices, cart, order) and every new office page. It found two portal bugs, both fixed: customers were sent to the staff login, and some text was unreadable.

## Essential gaps round (2026-12-24)
The 12 items still open after the 16-module review were checked against the three vendors' pages (read again on 24 Dec). Built because at least one vendor lists it: volume/slab and bundle pricing, return authorisation thresholds, unvisited-outlet alerts with skip reasons, planned vs actual route, target-progress and low-stock warnings, ERP import. Listed by a vendor but needing a third party: NFC tap-to-pay (WINIT). Not on any of the three pages: the rest (see KNOWN_LIMITATIONS.md). Tests: `essential-gaps.test.js` (8, including 500 random carts with identical phone and server results) and `essential-gaps-mobile.test.js` (2).
