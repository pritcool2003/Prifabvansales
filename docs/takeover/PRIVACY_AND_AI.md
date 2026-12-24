# UAE data rules and AI controls (2026-12-24)

Product controls for the UAE Personal Data Protection Law (Federal Decree-Law 45 of 2021, "PDPL"), the tax record-keeping rules and the Electronic Transactions Law, plus the AI assistant. This is not legal advice: a UAE lawyer should confirm the settings and the notice texts before go-live. The PDPL executive regulations were still unpublished in December 2026; revisit this when they are issued.

## Where things are
| Control | Rule | Where |
|---|---|---|
| Privacy notice (EN/AR) per audience (office, salesmen, customer portal), versioned, acceptance recorded | PDPL: tell people what is processed and why | Shown at sign-in on web, phone and portal; text and contact email under Privacy & Data (UAE) |
| GPS only during the working day | PDPL: monitoring must be limited and transparent | Phone tracks only between Day Start and Day End and shows the state on the route screen; the server refuses a salesman's location points outside an open shift |
| Consent history | PDPL consent rules | Every change of a customer's notification opt-in records who, when, how; `/api/privacy/consents` |
| People's data requests: access (JSON export), correction, deletion, objection; 30-day target | PDPL rights | Privacy & Data (UAE) → data requests |
| Deletion keeps tax records | Tax rules: 5 years | Customer: personal fields and contacts removed; business name, TRN, address and all invoices kept. User: GPS trail deleted, name and email anonymised, transactions kept |
| Retention schedule (every 6 h; preview and run now) | PDPL: keep only as long as needed | GPS trail 180 days, messages 730, SMS/email log 365, AI log 365, field alerts 730, skip reasons 730 (30 to 3650 days). Invoices, credit notes and e-invoices are never deleted by this job |
| Breach register and personal-data inventory | PDPL Article 9; ADGM 72 hours | Privacy & Data (UAE) → breach register |
| Data-location record and warnings | PDPL Articles 22/23 | Privacy & Data (UAE) → where data is stored |
| E-invoice archive ZIP by date range (PINT AE XML + index) | Tax: keep 5 years, give to FTA on request | E-Invoicing (UAE) → archive export |
| Signature evidence: location, device, SHA-256 of the signed invoice content | Electronic Transactions Law | Stored with each delivery signature |

## AI assistant
- Licensed module `AI_ASSIST`. Features, each switched on separately: shelf photo recognition, order from typed or dictated text, order from photo or PDF (handwritten list, LPO), cheque reading.
- Providers: `ANTHROPIC` (Claude API) or `OPENAI_COMPATIBLE` (for example Azure OpenAI in a UAE region, or a model hosted in the UAE). The key is the `AI_API_KEY` environment variable only; the settings page refuses a key. Optional `AI_MODEL`, `AI_TIMEOUT_MS` (default 45 s).
- No mock: the old random shelf counts are removed. Without a provider every feature answers `503 AI_NOT_CONFIGURED`.
- Before any feature runs the admin records where the provider processes data (UAE / outside the UAE), the legal basis for outside the UAE, and that the contract excludes training on customer data (`409 AI_COMPLIANCE_INCOMPLETE` otherwise).
- Minimisation: phone numbers, emails, Emirates IDs and IBANs are removed from text before sending; files for document/cheque reading are not stored; the cheque prompt does not ask for account numbers.
- Every call is logged (feature, provider, model, data location, input summary, result, latency; never the image), including blocked attempts. The user's accept / correct decision is recorded.
- Results are drafts: order lines are reviewed before an order is created (web AI Order Import, phone "Type or speak the order"); cheque fields are checked by the salesman; AI shelf counts are confirmed or corrected before the audit is saved.
- Voice: dictation uses the phone keyboard's microphone (English, Arabic, Hindi, Urdu); the server only receives text.

## Not done
- Encryption of the phone's local database: the WatermelonDB SQLite adapter has no SQLCipher support. Rely on device encryption (on by default on current Android and iOS) and MDM; sign-in tokens are already in secure storage.
- Not tested against a real AI provider (no account or network access here): the tests use a local fake provider in both formats. Test with the chosen provider and model before switching features on.
- Data processing agreements, the employee monitoring policy, the record of processing activities and the DPO decision are business documents outside the software.
