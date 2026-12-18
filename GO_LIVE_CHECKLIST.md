# Go-Live Checklist

## Code gate — Engineering

- [ ] Run `npm run release:local` from the project root.
- [ ] Confirm GitHub Actions **Release Gate** passed for the intended commit.
- [ ] Confirm there are no unreviewed configuration changes or test failures.

## Data gate — Operations

- [ ] Create and verify a current backup with `npm run db:backup`.
- [ ] Run `npm run db:migration-status`, then `npx prisma migrate deploy`.
- [ ] **MANDATORY DocumentSeries Cutover**: 
  1. Run `node server/scripts/seedDocumentSeries.js --dry-run` against target database to verify extracted MAX numbers and sample records.
  2. Execute `node server/scripts/seedDocumentSeries.js --apply` as the LAST operational step immediately before opening API traffic to the new build, minimizing the cutover window between old ad-hoc numbering and new DocumentSeries generation.
  3. **Go-Live Troubleshooting Note**: If a unique-constraint violation occurs on `transfer_number` or `customer_code` during or immediately after deployment, this is a known symptom of activity occurring in the cutover window between dry-run and apply. Resolution: re-run `node server/scripts/seedDocumentSeries.js --dry-run` to inspect current true MAX, then re-run `--apply`.
- [ ] Confirm `GET /health` and `GET /ready` return HTTP 200 after deployment.
- [ ] Confirm private upload storage is durable and not publicly served.
- [x] **PgBouncer End-to-End Live Container Validation** *(Validated 2026-08-01)*: Verified against a fully torn-down state (`docker compose down -v`, zero residual volumes/containers). Both Docker images rebuilt from scratch. All 4 services (`postgres`, `pgbouncer`, `backend`, `webapp`) reached healthy/running state. All 11 migrations applied cleanly via `prisma migrate deploy` against a fresh database (`migrate status` confirmed: *Database schema is up to date*). Full test suite run: **25 tests passing, 0 failures** across `typecheck`, `test:security` (12), `test:smoke`, `storage.test.js` (4), `soft-delete.test.js` (1), `stock-concurrency.test.js` (1), `series-concurrency.test.js` (4), `series-continuity.test.js` (1), `middleware-jwt.test.js` (2). Live PgBouncer proof: `docker logs vansales-pgbouncer` showed real authenticated connections from the backend container (`172.18.0.4`) and active throughput stats (`3 xacts/s, 23 queries/s`). Backend `DATABASE_URL` confirmed pointing at `pgbouncer:6432` with `?pgbouncer=true`. `/health` → `200 ok`, `/ready` → `200 ready`, webapp `localhost:3000` → `200`.
- [ ] **Known Mobile Offline Cache Limitation**: Soft-deleted customers and products are excluded from future server delta sync responses (`POST /api/sync/pull`), but remain in a salesman's local mobile cache until their next full re-sync or local database reset. This is an accepted launch limitation.
- [ ] **Follow-up (non-blocking): Add Docker healthchecks for `backend` and `webapp`**: Neither service has a `healthcheck:` block in `docker-compose.yml`. `postgres` and `pgbouncer` report `(healthy)` in `docker ps`; `backend` and `webapp` show bare `Up` with no health status. Recommended additions: `backend` → hit `GET /health`; `webapp` → hit `GET /`). Also: upgrade `webapp`'s `depends_on` from a plain list to `condition: service_healthy` on `backend`. Not blocking for local dev or staging, but removes ambiguity in production readiness monitoring.

## UAT gate — Product owner

- [ ] Run `UAT_API_URL=https://api.example.com npm run uat:preflight`.
- [ ] Complete the Admin, Accountant, and Salesman scenarios in `CLIENT_UAT_GUIDE.md`.
- [ ] Record defects with `X-Request-Id`, role, device/browser, and reproduction steps.
- [ ] Reset temporary UAT credentials before client-wide sharing.

## Mobile gate — Mobile owner

- [ ] Set `EXPO_PUBLIC_API_URL` to the deployed HTTPS API URL.
- [ ] Run `npm --prefix mobile-app run release:preflight`.
- [ ] Build the preview APK with EAS and complete `mobile-app/MOBILE_RELEASE_CHECKLIST.md` on a physical device.

## Stop conditions

Do not share the release when readiness fails, migrations are pending, backups are unverified, an authorization or data-exposure issue is open, or the APK targets localhost/non-HTTPS API infrastructure.

## Sign-off

| Gate | Owner | Date | Evidence |
|---|---|---|---|
| Engineering |  |  |  |
| Operations |  |  |  |
| Product/UAT |  |  |  |
| Mobile |  |  |  |