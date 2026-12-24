# Licensed modules (2026-12-24)

Each customer company runs its own VanSales installation. The vendor issues each customer a signed licence key that lists the modules they bought. The server checks the key against the vendor's public key, which is built into the product. A customer cannot add modules, extend the expiry, or use another company's key if that key is bound to a TRN.

## Modules
| Key | Module | What switches off when it is not licensed |
|---|---|---|
| VAN_SALES | Van sales (core, always on) | nothing: routes, van stock, invoicing, collections, returns, end of day, reports |
| PRESALES | Pre-sales | creating orders of type PRE_SALE |
| DELIVERY | Delivery | `/api/deliveries`, `/api/mobile/deliveries`, delivery signatures (sync), Deliveries menus |
| MERCHANDISING | Merchandising | `/api/merchandising`, planograms, competitors, AI shelf analysis, shelf audits (sync), Shelf Insights, AI settings, phone Merchandising and the Shelf tab |
| SURVEYS_ASSETS | Surveys and assets | `/api/surveys`, `/api/assets`, survey answers and asset checks (sync), field-kit surveys and assets, the related menus and phone tabs |
| AI_ASSIST | AI assistant | all AI features (also need a configured provider and the PDPL confirmations, see PRIVACY_AND_AI.md) |
| B2B_PORTAL | B2B customer portal | `/api/portal`, `/api/portal-admin`, recurring-order runs, Customer Portal menu |

The shared photo upload (`/api/merchandising/photos`) stays open while either MERCHANDISING or SURVEYS_ASSETS is licensed. A module that is off answers `403 MODULE_NOT_ENABLED`; its data is kept and comes back when a licence that includes it is installed.

## Status
| Status | When | Modules on |
|---|---|---|
| NOT_CONFIGURED | the build has no vendor public key (`server/licensing/vendorPublicKey.js` is `null`) | all |
| VALID | signature, company TRN (if bound) and dates check out | core + licensed |
| GRACE | expired up to 14 days ago | core + licensed, with a warning |
| EXPIRED / INVALID / MISSING | after the grace period / bad key / no key | core only |

## Vendor: one-time setup
1. `node scripts/licence-keygen.js <folder outside the repo>` writes `vansales-licence-private.pem` (mode 600) and prints the public key. The script refuses to write inside the repository or to overwrite an existing key.
2. Paste the printed `module.exports = \`-----BEGIN PUBLIC KEY-----...\`;` into `server/licensing/vendorPublicKey.js` and commit it. From that build on, installations without a valid licence run the core module only.
3. Keep the private key secret and backed up. Anyone holding it can issue licences, and if it is lost, no new licences can be issued for builds that carry this public key.

## Vendor: issuing a licence
```
node scripts/issue-licence.js --private-key <file> --company "Al Noor Trading LLC" --trn 100123456700003 \
  --modules PRESALES,DELIVERY,MERCHANDISING --expires 2027-12-31 --id LIC-2026-001
```
`--trn` binds the key to the TRN in the customer's Settings → Company (optional). The script prints the key (`VSL1.…`).

## Customer: installing
An admin pastes the key under Insights & Settings → Licence & Modules, or the server operator sets `VANSALES_LICENCE=<key>`. A key installed on the page takes precedence over the variable. Installing is recorded in the audit log.

## Notes
- Outside production, `LICENCE_PUBLIC_KEY_PEM` can replace the built-in public key (tests, staging). In production only the built-in key counts.
- The server caches the licence state for 60 seconds. Installing a key refreshes it at once; a TRN change takes effect within a minute.
- The phone caches the module list, so its menus stay correct offline. The server checks again when the work syncs.
- This is a commercial control, not copy protection: a customer with access to the server code could change it. It stops modules being switched on through settings or the API.
