# Production Deployment Guide

Complements `DEPLOYMENT_READINESS.md`, `DOCKER_SETUP.md`, and `GO_LIVE_CHECKLIST.md`. Architecture frozen.

---

## Components

| Component | Path / runtime |
|-----------|----------------|
| API | `server/` Express + Prisma |
| Web | Next.js `app/` |
| DB | PostgreSQL (+ PgBouncer in Docker topology) |
| Mobile | Expo EAS → APK/AAB |

## Pre-deploy

1. Tag release (`docs/Release/VERSIONING_AND_BRANCHING.md`).  
2. CI Release Gate green.  
3. Backup database (`npm run db:backup`).  
4. Confirm env vars (`docs/Release/BUILD_CHECKLISTS.md`).  
5. Announce maintenance window if DocumentSeries cutover required.  

## Deploy sequence (API + Web)

1. `npx prisma migrate deploy`  
2. DocumentSeries `--dry-run` then `--apply` **immediately before** opening traffic (see GO_LIVE_CHECKLIST).  
3. Deploy API containers/process.  
4. Verify `GET /health` and `GET /ready` → 200.  
5. Deploy web (`next build` / standalone image).  
6. Verify login, CSRF write, scoped salesman read, authenticated file download.  
7. Verify `GET /api/mobile/runtime-config` returns expected flags.  

## Mobile deploy

1. Bake HTTPS `EXPO_PUBLIC_API_URL` + Sentry DSN.  
2. `npm --prefix mobile-app run release:preflight`  
3. EAS `preview` (Pilot) or `production` (store).  
4. Distribute APK/AAB per naming convention.  
5. Smoke on physical device.  

## Post-deploy validation

- [ ] BO dashboard loads  
- [ ] Mobile login + sync  
- [ ] One test order in non-prod; in prod use agreed smoke customer  
- [ ] Sentry receives events  
- [ ] Sync Issues page reachable  

## Rollback

See `docs/Release/VERSIONING_AND_BRANCHING.md` and `docs/Operations/OPERATIONS_MANUAL.md`.
