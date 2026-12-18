# Vansales Platform — Client Demo Package
**Prepared**: July 2026  
**Version**: v0.9.0-pilot  
**Status**: Pilot / UAT Ready

---

## What Is This Package?

This is the **source code and configuration snapshot** of the Vansales platform built for your UAE distribution workflow. It covers the full three-tier stack:

| Tier | Technology | Port |
|------|-----------|------|
| Back-Office Web Dashboard | Next.js 13 + Tailwind UI | :3000 |
| API Server | Node.js + Express + Prisma | :3001 |
| Mobile Field App | Expo / React Native | :3002 (web preview) |
| Database | PostgreSQL 15 + Prisma ORM | :5432 |

---

## ✅ What Has Been Built & Is Demo-Ready

### Back-Office Dashboard (40+ modules)
- **Customer Management** — Create, edit, search, credit terms, aging reports
- **Product & Category Catalogue** — Stock levels, VAT class, pricing, low-stock alerts
- **Order Management** — Create, confirm, dispatch, deliver, cancel orders with full audit trail
- **Invoice Management** — Auto-generated from orders, UAE VAT-compliant, bilingual print templates (EN/AR)
- **Collections & Receipts** — Cash, cheque, bank transfer tracking with receipt numbers
- **Returns & Credit Notes** — Return capture with photo evidence, approval workflow
- **Debit Notes**
- **Van Stock Management** — Load planning, stock on van, variance tracking
- **Van Transfers** — Transfer requests, approvals, completion workflow
- **Route Management** — Route planning, customer assignment, journey plans
- **Route Optimization** — Distance/priority-based stop sequencing
- **Fleet Management** — Vehicle registry, assignment to salesmen
- **Sales Sessions** — Day start/end sessions with stock reconciliation
- **Settlements (End of Day)** — Cash variance, stock count, settlement approval
- **Expenses Management** — Field expense submission, approval, reimbursement
- **Purchase Orders** — Supplier management, PO creation
- **Warehouse Transfers**
- **Promotions & Discounts** — Scheme management
- **Customer Pricing** — Custom price lists per customer
- **Sales Targets** — Monthly target setting and progress tracking
- **Salesman Tracking** — Live GPS locations, attendance check-in/out
- **Merchandising Visits** — Visit capture with photo evidence
- **Compliance Module** — UAE regulatory compliance tools
- **E-Invoicing** — UAE e-invoice foundation
- **Analytics** — Sales forecast, ABC analysis, salesman performance scores
- **Reports** — Operational report generation
- **Settings** — Company profile (TRN, bilingual name, address), AI settings
- **Sync Issues Panel** — Monitor mobile sync conflicts
- **Integration Outbox** — ERP export event queue
- **User Management** — RBAC with Admin, Accountant, Salesman, Warehouse roles
- **Arabic Language Support** — Print templates fully bilingual; Arabic UI foundation present

### Mobile Field App (React Native / Expo)
- Salesman dashboard with daily KPIs
- Route list and today's customer stops
- Customer visit and order creation (works **offline**)
- Collection recording
- Returns with photo evidence
- Van stock view
- Day start / day end workflow
- GPS geofence check-in / check-out
- Offline sync queue with retry and conflict detection
- Bilingual print preview (invoice / receipt / return)
- Push notification foundation

### API Server
- JWT authentication (HttpOnly cookies + Bearer token for mobile)
- CSRF protection on all write operations
- Role-Based Access Control (RBAC) with permission matrix
- Rate limiting (auth, writes, uploads, location)
- Private file storage with MIME/signature validation
- UAE VAT calculation engine (5% standard, zero-rated, exempt)
- Idempotent sync endpoint (no duplicate records from mobile)
- ERP integration outbox with domain events
- Health (`/health`) and readiness (`/ready`) probes
- Graceful shutdown and crash handlers

### Data Model (PostgreSQL + Prisma)
- 76 database models across 11 phased migrations
- Finance foundation → Stock ledger → Offline sync → UAE compliance → Settlements → ERP integration
- Document series numbering (SO, SI, RC, CN, DN, EXP, PO, SET)
- Soft-delete pattern for users
- Full audit logging model

---

## ⚠️ What Needs Improvement Before Production Go-Live

The following items are **known gaps** — either intentionally deferred for this pilot phase or identified during the architecture review.

### Critical (Must Fix Before Production)
| # | Gap | Description |
|---|-----|-------------|
| 1 | **Environment config** | `next.config.js` rewrites API to `localhost:3001` unconditionally. Must be environment-aware for production deploy. |
| 2 | **Production URL fallback** | If `NEXT_PUBLIC_API_URL` is not set, the API client silently defaults to a placeholder URL. Build must fail if this is missing. |
| 3 | **Prisma query logging** | All SQL queries are logged in every environment. Must be restricted to `warn/error` in production. |
| 4 | **JWT validation in middleware** | Next.js middleware checks cookie presence only — does not verify JWT signature/expiry. Valid for pilot; must be strengthened for production. |
| 5 | **TypeScript compiled at runtime** | Backend uses `ts-node` in Docker. TypeScript should be pre-compiled in the production image. |
| 6 | **Hard deletes on financial entities** | Customers and products are hard-deleted, risking orphaned invoice/order records. Soft-delete must be applied consistently. |

### High Priority
| # | Gap | Description |
|---|-----|-------------|
| 7 | **No global Express error handler** | Unhandled route errors crash the process rather than returning a structured 500 response. |
| 8 | **No observability / alerting** | Backend logs to stdout only. Production needs Sentry (or equivalent) for error tracking and alerting. |
| 9 | **CI pipeline incomplete** | The `verify.yml` GitHub Actions workflow installs dependencies but runs no tests or build. |
| 10 | **Upload malware scanning** | File signature validation is in place, but no AV/malware scanning service is connected. |

### Stakeholder Spec Items 11–17 (status 2026-12-19, details: docs/takeover/SPEC_COVERAGE.md)
| # | Feature | Status |
|---|---------|--------|
| 11 | Biometric unlock (72-hour offline session) | Implemented; verify on devices |
| 12 | 30-second sync | Implemented while the app is open; closed-app interval is OS-limited (~15 min) |
| 13 | Bluetooth thermal printer bridge | Implemented (Android, RFCOMM); verify on printer models |
| 14 | mPOS / payment terminal | Terminal boundary + external terminal slip capture; integrated SDK needs an acquirer contract |
| 15 | Voice order / offline AI assistant | Deferred (needs a written specification) |
| 16 | Full Arabic mobile UI | Implemented with RTL for the main field flows; native-speaker review pending |
| 17 | App Store / Play Store production build | Config ready; build/submission need accounts and authorization |

---

## 🚀 How to Run Locally (Quick Start)

### Prerequisites
- Node.js 20+
- PostgreSQL 15 (or Docker)
- npm 10+

### Option A — Docker (Recommended)

```bash
# Copy environment file and fill in your values
cp .env.example .env

# Start everything
docker-compose up
```

Open `http://localhost:3000` — Login as admin (see `.env` for credentials).

### Option B — Manual

```bash
# 1. Install dependencies
npm install
cd mobile-app && npm install && cd ..

# 2. Set up database
cp .env.example .env
# Edit .env and set DATABASE_URL

# 3. Run migrations and seed
npx prisma migrate deploy
npx prisma db seed

# 4. Start backend + dashboard together
npm run dev
```

### Option C — Mobile Web Preview

```bash
cd mobile-app
npm run web
# Opens at http://localhost:3002
```

---

## 🔐 Default Credentials (Demo Only — Change Before Sharing)

These are created by the database seed. **Reset before any client handover.**

| Role | Email | Password |
|------|-------|----------|
| Admin | admin@vansales.ae | Check `.env` / seed file |
| Salesman | salesman@vansales.ae | Check `.env` / seed file |
| Accountant | accountant@vansales.ae | Check `.env` / seed file |

---

## 📋 UAT Scenarios

See [`CLIENT_UAT_GUIDE.md`](CLIENT_UAT_GUIDE.md) for full acceptance test scenarios covering Admin, Salesman, and Accountant roles.

---

## 📁 Package Contents

```
vansales-demo-package/
├── app/                    Next.js dashboard pages (40+ modules)
├── components/             Shared UI components
├── contexts/               React context providers
├── hooks/                  Custom React hooks
├── lib/                    API client (api.ts)
├── mobile-app/             Expo mobile app (source only, no node_modules)
├── prisma/                 Database schema + 11 migrations
├── public/                 Static assets
├── scripts/                Smoke tests, backup, UAT preflight
├── server/                 Express API + all services
│   ├── services/           VAT, settlements, sync, ERP outbox, etc.
│   ├── middleware/          Auth, RBAC, upload validation
│   └── prints/             Bilingual invoice/receipt templates
├── .env.example            Environment variable template
├── docker-compose.yml      Full stack Docker setup
├── Dockerfile              Web app container
├── Dockerfile.backend      API server container
├── package.json            Dependencies and scripts
├── next.config.js          Next.js configuration
├── CLIENT_DEMO_README.md   ← This file
├── CLIENT_UAT_GUIDE.md     UAT acceptance scenarios
├── DEPLOYMENT_READINESS.md Production deployment guide
├── GO_LIVE_CHECKLIST.md    Pre-production gate checklist
└── DATA_OPERATIONS.md      Backup and migration runbook
```

---

## 📞 Next Steps

1. **Demo Review** — Walk through implemented modules with the business team
2. **UAT Sign-Off** — Run the scenarios in `CLIENT_UAT_GUIDE.md` against the deployed pilot
3. **Gap Prioritisation** — Agree which of the "needs improvement" items are Phase 2 vs. Phase 3
4. **Hardware Integration Planning** — Printer, mPOS, and biometric unlock require vendor SDK access and device procurement
5. **Production Hardening** — Fix critical items listed above before go-live

---

*Package generated: July 2026 | Platform: Vansales v0.9.0-pilot*
