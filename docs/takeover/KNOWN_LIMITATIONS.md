# KNOWN LIMITATIONS AND OPEN ISSUES (takeover, updated 2026-12-24)

Classification: P0 release blocker / critical security or data integrity; P1 major functionality or a required verification not yet done; P2 moderate; P3 minor.
**No open P0 code defect is known.** The P1 items below are verification gaps or business decisions; they block a production release until closed.

## P1
| # | Item | What is needed |
|---|---|---|
| 1 | Mobile offline behaviour, background sync, crash/restart recovery and WatermelonDB persistence not tested on a physical device | Run `mobile-app/MOBILE_RELEASE_CHECKLIST.md` + M4_2_1 regression matrix §6 on ≥2 Android devices against a staging API |
| 2 | Bluetooth printing (now wired to react-native-bluetooth-classic) not tested on hardware; Classic printing is Android-only | Printer UAT (`docs/UAT/` device/printer matrix) on a custom/EAS build (not Expo Go) |
| 3 | Docker images not built after the Node 22 / Prisma-client changes (no Docker daemon here) | `docker compose build && docker compose up`, then `/health`, `/ready`, a login and one order |
| 4 | PgBouncer (transaction pooling) not tested with interactive transactions, `FOR UPDATE` and advisory locks | Run the server suite or the E2E file against the compose stack through PgBouncer |
| 5 | Playwright browser suite not completed here (dev-server timeout in the sandbox) | `npx playwright test` on a developer machine/CI |
| 6 | Promotions are now applied on the server (line discounts, BOGO free goods) and match the device. Business still has to confirm the active rule set before go-live | Review promotions in the web admin |
| 7 | Production database: run the new migration on a restored copy first; any FK left NOT VALID needs the orphan quarantine procedure | DATABASE_MIGRATION_REPORT.md checklist |

| 7a | Biometric unlock / 72-hour offline session not verified on devices | Fingerprint + Face ID check, background >5 min, expiry after 72 h (clock change) |
| 7b | E-invoicing: no ASP contract; XML not validated against the official PINT AE Schematron | Choose an accredited ASP; set `EINVOICE_ASP_MODE=http`, URL and token; run its validator |
| 7c | Store builds: EAS project, developer accounts, signing and submission not done (needs authorization) | `eas build -p android --profile production`, then `-p ios` |

| 7d | Competitor-coverage features are tested on the server and in a headless browser (portal, office pages), not on phones: signature pad, shelf-audit tab, offline photo upload, approval-code entry, messages screen | Include them in the device UAT |
| 7e | Invoice email and SMS/WhatsApp notices need a provider contract and configuration; customers must agree before SMS/WhatsApp (opt-in flag) | Configure SMTP / SMS gateway; record consent per customer |

## P2
| # | Item |
|---|---|
| 8 | **Resolved 2026-12-24.** `orders.total_amount` is now calculated by the server: VAT-inclusive, after line, promotion and invoice discounts, equal to the invoice grand total. Existing rows: run `scripts/recalculate-order-totals.js` (dry run first) in the release window. Dashboards change from that point, mainly for office orders, which were stored pre-VAT |
| 9 | Credit limit 0 means "unlimited" (existing semantics); new customers created by salesmen get 0. Consider a default limit or approval for new customers |
| 10 | **Resolved 2026-12-24.** Files are served only to their uploader and to back-office roles; other users get 404. Files uploaded before the `stored_files` migration have no recorded owner, so only back-office roles can open them |
| 11 | Web navigation is not filtered by role; forbidden actions show the API's 403 |
| 12 | **Resolved 2026-12-24.** `POST /api/deliveries/:id/proof` takes a note and/or a photo and appends it without overwriting earlier proofs. Salesmen are limited to their own deliveries, and every proof is audited. The mobile dialog now works on Android too; it previously used the iOS-only `Alert.prompt` |
| 13 | Deleted special-price rules are not propagated to devices (deactivation is; the UI recommends deactivation) |
| 14 | Route details cannot be edited (no API); multi-currency, route groups, free-form invoices and self-service profile are not implemented (screens say so) |
| 15 | Number reservations for PO, EXP, CUST (generate-code) and RT happen outside the document transaction: a failure leaves a gap, never a duplicate (accepted earlier) |
| 16 | PostgreSQL must run with `timezone = 'UTC'`; reports or scripts that write `now()` into `timestamp without time zone` would otherwise be shifted |
| 17 | `typescript`, `nodemon`, `concurrently` are runtime dependencies (larger image); cleanup deferred |

## P3
| # | Item |
|---|---|
| 18 | Account deletion/role change takes effect within `ACCOUNT_CHECK_TTL_MS` (default 10 s) for already-issued tokens |
| 19 | Pre-existing React hook dependency lint warnings |
| 20 | 13 unused `prisma/schema_*.prisma` fragment files (not read by Prisma) could confuse maintainers |
| 21 | Earlier documented: one unexplained intermittent failure in M4.3F (not seen in this takeover's runs) |

## Specification items not fully implemented (see SPEC_COVERAGE.md)
- Voice ordering / offline AI assistant: deferred; there is no written specification.
- Integrated mPOS SDK: needs an acquirer contract. Card collections use an external terminal with validated slip capture.
- 30-second sync for a closed app: the OS limits it to about 15 minutes. While the app is open it is 30 s.
- Arabic: secondary list screens and some alert texts are still English; a native-speaker review is pending.

## Competitor coverage gaps (2026-12-24, see COMPETITOR_COVERAGE.md)
- Saudi ZATCA e-invoicing: only if selling in Saudi Arabia.
- Prebuilt ERP connectors (SAP, NetSuite, Dynamics 365, Tally): a generic export outbox and, since 24 Dec, a generic import API (customers, products, customer prices) exist. A connector for a named ERP still needs that ERP and its credentials.
- NFC tap-to-pay: needs an acquirer SDK.
- Perfect Store index: needs its scoring rules.
- Claims and rebates workflow.
- ML forecasting.
- Zebra ZPL printing.
- Enforced call-step sequence.
- Not on any of the three vendors' pages, so not built in the essential-gaps round (2026-12-24): selling in several units (case/piece), walk-in cash sales, free samples, device binding/MDM, channel and tiered price lists, discount caps per role, strike rate and drop size, commission payout, overdue-days blocking, on-account receipts, barcode check at van loading, near-expiry return reason. Selling in several units is still recommended next: it is standard in FMCG van sales.
- Automatic warnings run hourly inside the API process (`FIELD_WARNINGS_INTERVAL_MS`, 0 = off). With several API instances each runs them; the fixed alert keys prevent duplicates, but the work repeats.
- Return auto-approval needs an invoice reference and both limits set as wanted; with no limits every return waits for a supervisor (the previous behaviour).
- Phone local database is not encrypted (WatermelonDB has no SQLCipher adapter); rely on device encryption and MDM.
- AI features were tested only against a local fake provider; test with the real provider before switching them on.
- Existing installations whose Arabic company name shows question marks need it corrected in Settings → Company (bilingual prints use it).
- Licensing is a commercial control, not copy protection: someone who can change the server code can bypass it. Until the vendor public key is committed, every module is on (status NOT_CONFIGURED).
- Approval codes: a salesman who extracts his phone's key could create codes his phone accepts offline. The server rejects them at sync and raises an alert, but goods could already have been handed over offline. Keep code use under supervisor review (Field Control page).
- Demo data removal follows database foreign keys. Rows that point at demo data only by id inside text or JSON (audit log entity ids, notification texts, files on disk such as photos and invoice PDFs) are not removed; ERP export events are the exception and are handled. Demo users keep working if the demo data is kept: change their passwords or delete them.
- Removing demo data gives document numbers back only when no other document was numbered after the load; otherwise the numbers the demo documents used stay as a gap (shown before removal).

## Added 2026-12-25
- `docker-compose.production.yml` was checked for syntax, and the API and web app were run in production mode from the same files on an empty database, but the images were not built here (no Docker service). Build them once on the target server before the launch day.
- 4 high advisories remain in the server packages, all in the Prisma command-line tool, which is not part of the running API. The phone app has 11 high advisories, mostly in build tools; clearing them needs the next Expo version.
- Arabic (office and phone texts in `lib/i18n/ar.json`, short phone texts in `mobile-app/src/i18n/ar.ts`, help articles) was not reviewed by a native speaker. Product, customer and other names stay as they were typed. Some technical server messages are still in English.
- Supervisors and auditors can now read orders, routes and journey plans (they already read invoices). Restrict `ROLE.SALES_READERS` in `server/index.js` if the company does not want this.
- An invoice can be cancelled only while nothing is paid or credited on it. Cancelling does not move stock; goods that came back need a return.
- The ageing report over all customers reads every open invoice: about 3 seconds with 80,000 open invoices.
- Live Tracking shows positions relative to each other and links to Google Maps for a chosen salesman; there is no built-in street map.
- The Arabic phone screens were checked in the browser preview, not on an Android phone. The right-to-left layout starts after the app is closed and opened again.
- The phone theme was checked in the browser preview, not on an Android phone: check the status bar, keyboard, pop-ups and reading in sunlight there. The app icon was not redrawn.
- Location sending (phone to Live Tracking) was tested against the server, not on an Android phone. It needs a new app build, because the Android foreground location service permission was added.
- Live Tracking shows no battery level: the phone does not send one.
