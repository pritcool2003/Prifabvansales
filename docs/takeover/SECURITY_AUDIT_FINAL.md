# SECURITY AUDIT — FINAL (takeover, 2026-12-18)

Method: code review of authentication, authorization and data scoping; a generated inventory of all 351 Express routes with the guards in their middleware chain (`scripts/route-authz-inventory.js`); and a live probe that called every route lacking a declared role/permission guard as SALESMAN, WAREHOUSE, AUDITOR, USER and SUPERVISOR against a scratch database. Probe outputs before and after: `docs/takeover/evidence/authz-probe-{before,after}-2026-12-18.txt`.

## Findings and status
| Area | Finding | Status |
|---|---|---|
| Authorization | ≈60 routes reachable by any authenticated role (incl. the permission-less USER role): writes to credit/debit notes, special prices, discounts, promotions, brands, vehicles, sales targets, sales sessions, e-invoice generation; reads of all credit/debit notes, audit log, live salesman locations, dashboards, analytics, competitor data | **Fixed** (c009519): role groups OFFICE, MANAGERS, OVERSIGHT, FIELD, FIELD_AND_WAREHOUSE, BACKOFFICE, STAFF, AUDIT_READERS; after the fix only `/api/auth/me`, `/api/notifications*` and `/api/files/:filename` remain open to every role (self-scoped / unguessable names) |
| Authorization | Salesman could read any user record | Fixed: own record only |
| Data scoping | Sync bootstrap shipped all customers' special prices to every device | Fixed: salesman's customer scope only |
| Data scoping | Salesman could create beat plans with arbitrary customers (beat plans define mobile customer scope) | Fixed: office-only plan maintenance |
| Account lifecycle | Soft-deleted users could sign in, refresh and keep using tokens | Fixed (e5b7ea4); role changes also force re-authentication within 10 s |
| Business authorization | Salesmen could set credit limit/days/rebate/ERP code on customers they create | Fixed |
| Financial integrity | Non-office users could submit discounts; special-price difference charged twice | Fixed (VS-PRICING-1) |
| Input validation | Product, special-price, discount, promotion, journey-plan writes passed raw bodies to Prisma (500s, mass assignment of `stockQuantity`) | Fixed: whitelists + 400 codes |
| Stock integrity | Product update could overwrite stock without a ledger entry | Fixed: `STOCK_VIA_LEDGER_ONLY` |

## Preserved protections (verified present and unchanged)
- Helmet security headers; CORS allow-list (`*` refused in production); CSRF double-submit cookie for cookie-authenticated browser writes (bearer-token mobile calls exempt).
- Rate limits: per-IP and per-account login limits, write limits for orders/collections/returns/settlements/approvals/integrations, upload and location limits.
- Pagination caps on list endpoints (default/max page sizes, `X-Total-Count`).
- JWT access tokens 15 min, rotating refresh tokens stored server-side, httpOnly/secure/strict cookies in production; the server refuses to start without a strong `JWT_SECRET`.
- Uploads: size limits, signature (magic-byte) validation, private storage (S3 or local `private_uploads/`), served only to authenticated users with `nosniff`.
- Mobile: production builds refuse non-HTTPS API URLs (`apiSecurity.ts`); cleartext traffic disabled; account-bound sync queue and statement cache.
- Launch guard (compiler configuration canary) and fail-closed database initialization.
- SQL: Prisma query builder and tagged-template raw queries (parameterized); no string-concatenated SQL found in request paths.
- SSRF: the API makes no outbound HTTP requests from request handlers (only S3 via the SDK to a configured endpoint). No DNS-pinning code exists in this codebase; with no outbound fetch there is nothing to pin. (The earlier audit mention of DNS pinning could not be matched to code.)

## Automated security tests
| File | Tests | Covers |
|---|---|---|
| `server/security-regression.test.js` (existing) | 13 | headers, CORS, CSRF, limits, secrets |
| `server/security-authz-matrix.test.js` (new) | 4 | 64 routes × 7 roles; own-record rule; bootstrap price scoping; deleted account and role-change revocation |
| `server/vs-pricing-1-pricing-routes.test.js` | 7 | special-price permissions and validation |
| `server/takeover-products-plans.test.js` | 4 | product whitelist, stock via ledger, beat-plan permissions, PO list permissions |
| `server/m445b-access-*.test.js` (existing) | 25 | salesman statement/ledger scoping |
| `server/middleware-jwt.test.js` (existing) | 2 | JWT middleware |

## Remaining items (see KNOWN_LIMITATIONS.md)
- P2: `GET /api/files/:filename` serves any stored file to any authenticated user (names are random; no per-document ownership check).
- P2: Web pages do not hide navigation entries per role; the API refuses, so users may see 403 messages.
- P3: Account checks are cached for up to 10 s (configurable `ACCOUNT_CHECK_TTL_MS`).
- Production prerequisites (human): secrets in a secret manager, HTTPS termination with `TRUST_PROXY`, rotate any credentials that ever existed in `.env` files, remove demo/seed accounts, CORS origins list, Sentry DSN.
