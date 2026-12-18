# Project Overview (baseline audit, 2026-11-06)
Vansales: single-tenant back-office + field-sales product. No git repo found in D:\vsNG1\project (no history/branches) - **first action: `git init` + baseline commit/backup before any change.**
- Web: Next.js 13 (app router), Radix/shadcn UI, Tailwind, ~100 pages under app/dashboard (~22k LOC).
- API: Express monolith `server/index.js` (3.9k LOC, ~167 inline routes) + 29 route files, 25 services, a small DDD slice (delivery, vehicle) in TS.
- DB: PostgreSQL via Prisma 6, ~76 models in schema.prisma (+ stray schema_*.prisma fragments), 11 migrations (Apr 2026+). Money = Decimal(10,2); no Float.
- Mobile: Expo 54 / RN 0.81, WatermelonDB (SQLite), Redux, sync engine, ESC/POS printing framework, Sentry.
- Docs already present: docs/ (RC1 "GO FOR UAT", 80.8/100, static/contract validation only, no device/printer UAT).
- Tests: node smoke scripts (phase1/5/6/7), 5 node:test files (security, stock/series concurrency, soft-delete, storage). No UI/e2e suite. Not executed in this audit (no DB confirmed).
