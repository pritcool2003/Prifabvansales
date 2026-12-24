# Vansales

Vansales is a back-office and field-sales application for van sales operations. The repository contains:

- A Next.js back-office dashboard in `app/`
- An Express/Prisma API server in `server/`
- A PostgreSQL data model and migrations in `prisma/`
- A React Native/Expo mobile app in `mobile-app/`

## Current Status

The app is a pilot-ready foundation, not a complete implementation of the stakeholder PDF specification.

Implemented core areas:

- Admin/back-office dashboard modules for customers, products, orders, invoices, collections, returns, van stock, routes, reports, compliance, settlements, sync issues, and integrations.
- Mobile field app screens for dashboard, route, customers, orders, collections, returns, van stock, day start/end, sync status, and print preview.
- Offline-first mobile storage for native builds using WatermelonDB with SQLite.
- Sync manifest, bootstrap, queued push, idempotency, retry, and conflict status foundations.
- Order creation with local save, temporary document number, VAT display, stock reservation, and sync queue.
- GPS/geofence check-in and check-out for route stops.
- Return capture with original invoice reference and photo evidence.
- End-of-day settlement with cash variance and stock count submission.
- UAE-oriented invoice/receipt/return print previews with VAT, TRN, AED, Dubai timezone, and bilingual print support where configured.
- Back-office approval, permission, reporting, and integration outbox foundations.

Known gaps against the stakeholder PDF:

- No real biometric unlock or 72-hour offline biometric session.
- Background sync is not a guaranteed 30-second silent background service on mobile OSes.
- Bluetooth thermal printing is available via the vendor-independent Printing Framework (`printerService` / ESC/POS adapter); physical printer UAT and optional native BT transport still required.
- mPOS provider SDK integration is not implemented.
- Voice order, offline AI assistant, and on-device Gemma model are not implemented.
- AI suggestions/load planning are foundational and should be treated as advisory, not a complete production AI workflow.
- Full Arabic app UI is not implemented; Arabic support is strongest in print templates.
- App Store and Play Store packaging still need production build validation.

## Engineering takeover (2026-12-18)

Current status, fixes, test evidence, limitations and the GO/NO-GO recommendation: **[docs/takeover/FINAL_HANDOVER.md](./docs/takeover/FINAL_HANDOVER.md)** (index of the 12 takeover documents: PROJECT_TAKEOVER, IMPLEMENTATION_LOG, COMPLETED_FEATURES, BUG_FIX_REPORT, SECURITY_AUDIT_FINAL, PERFORMANCE_REPORT_FINAL, DATABASE_MIGRATION_REPORT, MOBILE_OFFLINE_SYNC_REPORT, AUTOMATED_TEST_REPORT, PRODUCTION_RELEASE_CHECKLIST, KNOWN_LIMITATIONS, FINAL_HANDOVER in `docs/takeover/`).

## Production readiness package

RC1 is certified **GO FOR UAT**. The full handover pack (release, UAT, field testing, pilot, production, ops, user guides) lives at:

**[docs/INDEX.md](./docs/INDEX.md)**

Related: [GO_LIVE_CHECKLIST.md](./GO_LIVE_CHECKLIST.md), [DEPLOYMENT_READINESS.md](./DEPLOYMENT_READINESS.md), [CLIENT_UAT_GUIDE.md](./CLIENT_UAT_GUIDE.md), [docs/archive/RC1_CERTIFICATION_REPORT.md](docs/archive/RC1_CERTIFICATION_REPORT.md).

## Project Structure

```text
app/              Next.js back-office dashboard routes
components/       Shared dashboard and UI components
contexts/         Web app providers
hooks/            Shared React hooks
lib/              Web API client and utilities
mobile-app/       React Native/Expo field-sales app
prisma/           Prisma schema and database migrations
public/           Static web assets
scripts/          Smoke-check and maintenance scripts
server/           Express API, services, routes, middleware
```

Generated folders such as `.next/`, `.expo/`, logs, and TypeScript build info are intentionally not kept in the cleaned workspace.

## Run Locally

**Default for day-to-day development: Option A (native).** Use Option B (Docker) when you need to validate the connection pooler, run a pre-staging smoke check, or bring up a fresh environment from scratch — see [DOCKER_SETUP.md](./DOCKER_SETUP.md).

### Option A — Native (npm)

Install dependencies if needed:

```bash
npm install
cd mobile-app
npm install
```

Start backend and web dashboard:

```bash
npm run dev
```

Or run backend and clients separately:

```bash
npm run server
npm run client
cd mobile-app
npm run web
```

Default local endpoints:

- Back-office dashboard: `http://localhost:3000`
- API server: `http://localhost:3001`
- Mobile web preview: `http://localhost:3002`

### Option B — Docker Compose (full stack including PgBouncer)

For a containerised environment that mirrors production more closely (PostgreSQL + PgBouncer +
backend + webapp all running in Docker):

```bash
docker compose build
docker compose up -d
npx prisma migrate deploy   # runs against localhost:5433 (host-mapped port)
```

See **[DOCKER_SETUP.md](./DOCKER_SETUP.md)** for the full guide, including required `.env`
variables, the host-Postgres port conflict workaround, PgBouncer configuration gotchas, and the
`NEXT_PUBLIC_API_URL` vs `INTERNAL_API_URL` split.

## Verification

Current smoke checks:

```bash
npm run test:phase1-field
npm run test:phase5
npm run test:phase6
npm run test:phase7
```

These checks validate core field contracts, settlement, back-office controls, and integration readiness. They do not replace full mobile native-device QA.

## Notes For Native Mobile Testing

Expo Go and web preview do not exercise the full offline stack. Use a custom dev client or native build for:

- WatermelonDB SQLite persistence
- Background sync/background location behavior
- Push notifications
- Native camera/barcode behavior
- Future printer or mPOS bridges
