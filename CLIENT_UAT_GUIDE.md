# Client UAT Guide

## Authoritative detailed UAT pack

For complete Van Sales test cases, execution, sign-off, and production readiness gates use:

**[docs/UAT/EnterpriseVanSales/README.md](./docs/UAT/EnterpriseVanSales/README.md)**

This short guide remains the executive overview for inviting client testers.

---

## Before inviting testers

- Deploy the API and web app using the production variables in `DEPLOYMENT_READINESS.md`.
- Run `npx prisma migrate deploy`, `npm run test:security`, and `npm run uat:preflight` with `UAT_API_URL` set to the public API URL.
- Create separate temporary accounts for `ADMIN`, `ACCOUNTANT`, `SUPERVISOR`, `WAREHOUSE`, and `SALESMAN`. Share credentials through a secure channel and reset them after UAT.
- Build/install the Android preview only after setting `EXPO_PUBLIC_API_URL` to the public HTTPS API URL (not Expo Go for offline).

## Acceptance scenarios (summary)

| Role | Scenario | Expected result |
|---|---|---|
| Admin | Create a product, customer, and beat plan/route | Records visible in BO and available to assigned sales staff after sync. |
| Salesman | Login, Day Start, view route, create order offline, reconnect | Order syncs once; no duplicate. |
| Salesman | Collection + return with photo | Scoped to salesman; return follows approval path. |
| Salesman | Print Preview → PDF → Share | Document output without financial recalculation. |
| Salesman | Day End settlement | Submitted online or queued offline. |
| Accountant | Credit note create; settlement approve/reject; reports | `/dashboard/credit-notes`, Settlements, `/api/reports/*`. |
| Supervisor | Operational reports / approvals per permission matrix | Allowed report/approval actions succeed. |
| Warehouse | Stock adjust via stock ledger; cannot approve returns | `STOCK_ADJUST` ok; `RETURN_APPROVE` denied. |
| Admin | Private upload open | Authenticated only; not public. |
| All roles | Restricted action | API 403; no data leak. |

## UAT evidence to collect

Role, device/browser, date/time, test case ID (`VS-…`), reproduction steps, screenshot, document numbers, `X-Request-Id`. No passwords or tokens.

## Out of scope (do not raise as product defects)

Customer storefront login, wishlist, loyalty, referrals, wallet, consumer shipping zones, biometrics, mPOS SDK, voice/on-device AI, full Arabic mobile UI, Expo Go offline acceptance, guaranteed 30s background sync.

Bluetooth thermal **hardware** may be waived for UAT if PDF/Share passes; framework path remains in scope.

## Current UAT limits

Controlled pilot path after UAT sign-off — see `docs/Pilot/PILOT_ROLLOUT_PLAN.md` and `docs/archive/RC1_CERTIFICATION_REPORT.md`.
