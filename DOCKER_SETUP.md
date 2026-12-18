# Docker Local Setup Guide

This guide covers everything you need to bring the full application stack up locally using Docker
Compose, including the non-obvious pitfalls. It is written for someone doing this for the first
time, not as a post-hoc debugging log.

The stack is: **PostgreSQL 15** → **PgBouncer 1.25** (connection pooler) → **backend** (Express/
Prisma) → **webapp** (Next.js). All four run as Docker services.

---

## Prerequisites

- Docker Desktop installed and running
- A `.env` file in the project root (see below)

---

## 1. Environment Variables

Create a `.env` file in the project root with the following variables. Every variable below is
**required** — the compose file will refuse to start with a descriptive error if any are missing.

```env
# Postgres password used by the database container and all connection strings
POSTGRES_PASSWORD=your_password_here

# Runtime DATABASE_URL for the backend — routes through PgBouncer inside Docker.
# The ?pgbouncer=true flag disables Prisma's prepared-statement mode, which is
# required for PgBouncer transaction-pool mode. Do not omit it.
# connection_limit and pool_timeout are Prisma-side settings, not PgBouncer settings.
BACKEND_DATABASE_URL=postgresql://vansales:your_password_here@pgbouncer:6432/vansales?pgbouncer=true&connection_limit=10&pool_timeout=15

# Migration URL for the backend — bypasses PgBouncer and goes straight to Postgres.
# Prisma's `migrate deploy` requires a direct connection; it cannot run through a
# transaction-mode pooler. Use the service name `postgres` (Docker internal).
BACKEND_DIRECT_URL=postgresql://vansales:your_password_here@postgres:5432/vansales

# JWT signing secret
JWT_SECRET=your_jwt_secret_here

# CORS origins the backend will accept (comma-separated)
CORS_ORIGINS=http://localhost:3000
```

> **Note**: `DATABASE_URL` and `DIRECT_URL` (without the `BACKEND_` prefix) are also read from
> `.env` by Prisma CLI tools running on the **host machine** (not inside Docker). Those point at
> the host-mapped ports — see Section 3.

---

## 2. Port Mapping — Host Postgres Conflict

If your host machine is already running a native PostgreSQL process bound to port **5432**, Docker
cannot also map the containerised Postgres to the same port. The compose file avoids this conflict
by mapping Postgres to **5433** on the host:

```yaml
ports:
  - "5433:5432"   # host:container — Postgres is still on :5432 inside Docker
```

PgBouncer is mapped normally:

```yaml
ports:
  - "6432:6432"
```

**Consequence for host-side tooling** (Prisma CLI, `psql`, any script running outside Docker):
use port **5433**, not 5432. Your `.env` for host-side access should read:

```env
DIRECT_URL=postgresql://vansales:your_password_here@localhost:5433/vansales?schema=public
DATABASE_URL=postgresql://vansales:your_password_here@localhost:6432/vansales?pgbouncer=true&connection_limit=10&pool_timeout=15
```

These are separate from `BACKEND_DATABASE_URL` / `BACKEND_DIRECT_URL`, which use Docker-internal
hostnames (`pgbouncer`, `postgres`) and are only valid inside the Docker network.

---

## 3. PgBouncer Configuration Gotchas

The image used is `edoburu/pgbouncer:v1.25.2-p0` (pinned). Two settings are non-obvious:

### `LISTEN_PORT` is required

The `edoburu/pgbouncer` image does **not** default to port 6432. If you omit `LISTEN_PORT`, the
container starts on its own default (typically 5432), which will silently break the healthcheck
and the backend connection string. Always set it explicitly:

```yaml
environment:
  LISTEN_PORT: 6432
```

### `AUTH_TYPE: scram-sha-256` is required

PostgreSQL 15 defaults to `scram-sha-256` authentication. If `AUTH_TYPE` is omitted or set to
`md5`, PgBouncer's auth handshake with Postgres will fail. Set it to match Postgres:

```yaml
environment:
  AUTH_TYPE: scram-sha-256
```

### `POOL_MODE: transaction` requires `?pgbouncer=true` in the connection string

In transaction-pool mode, PgBouncer does not hold server connections open between client
transactions. Prisma uses prepared statements by default, which requires a persistent server
session. Setting `?pgbouncer=true` on the `DATABASE_URL` tells Prisma to disable prepared
statements. Omitting this causes cryptic errors like `prepared statement "s0" already exists`.

---

## 4. NEXT_PUBLIC_API_URL vs INTERNAL_API_URL

Next.js has two distinct API call contexts:

| Context | When it runs | What "localhost" means |
|---|---|---|
| Browser (client components) | In the user's browser | The user's own machine |
| Server (SSR / API routes) | Inside the Docker container | `localhost` → the webapp container itself |

This means a single `API_URL=http://localhost:3001` variable cannot serve both contexts when
running in Docker:

- **`NEXT_PUBLIC_API_URL=http://localhost:3001`** — used by browser-side code. The browser
  fetches from the host port, which Docker has mapped correctly. ✅
- **`INTERNAL_API_URL=http://backend:3001`** — used by Next.js server-side rewrites and API
  routes inside the container. `backend` resolves via the Docker internal network. ✅

If your Next.js code uses server-side API calls (rewrites, server components, `getServerSideProps`),
it must read from `INTERNAL_API_URL`, not `NEXT_PUBLIC_API_URL`. The `NEXT_PUBLIC_` prefix bakes
the value into the client bundle at build time — it cannot be changed at runtime.

---

## 5. Running Migrations

Migrations must be run against the **direct** Postgres connection, not through PgBouncer.
PgBouncer in transaction-pool mode does not support the session-level locking that
`prisma migrate deploy` requires.

**From the host machine** (after `docker compose up -d`):

```bash
# Uses DIRECT_URL from .env (localhost:5433)
npx prisma migrate deploy
npx prisma migrate status
```

Do not use `prisma db push --accept-data-loss` in any real environment — it drops and recreates
tables. Always use `migrate deploy` against the migration history.

---

## 6. Bringing the Stack Up

```bash
# First time (or after a clean teardown)
docker compose build
docker compose up -d

# Check all four services are healthy/running
docker compose ps
```

Expected output:

```
NAME                 IMAGE                          STATUS
vansales-backend     project-backend                Up
vansales-db          postgres:15-alpine             Up (healthy)
vansales-pgbouncer   edoburu/pgbouncer:v1.25.2-p0   Up (healthy)
vansales-webapp      project-webapp                 Up
```

> `postgres` and `pgbouncer` show `(healthy)` because they have `healthcheck:` blocks defined.
> `backend` and `webapp` do not yet have healthchecks — they show bare `Up`. This is a known
> follow-up (tracked in `GO_LIVE_CHECKLIST.md`), not an error.

Then deploy migrations:

```bash
npx prisma migrate deploy
```

---

## 7. Full Teardown

To reset everything to a clean slate (destroys all data in volumes):

```bash
docker compose down -v
```

Verify nothing is left over:

```bash
docker ps -a       # should show no project containers
docker volume ls   # should show no project volumes
```

---

## 8. Smoke Verification After Stack-Up

```bash
# Backend health
curl http://localhost:3001/health   # → {"status":"ok",...}
curl http://localhost:3001/ready    # → {"status":"ready",...}

# Webapp
curl -o /dev/null -w "%{http_code}" http://localhost:3000   # → 200

# PgBouncer live connections (should show xacts/s and queries/s)
docker logs vansales-pgbouncer --tail 20
```

Full test suite (runs against the live Docker stack via host-mapped ports):

```bash
npm run typecheck
npm run test:security
npm run test:smoke
node --test server/storage.test.js
node --test server/soft-delete.test.js
node --test server/stock-concurrency.test.js
node --test server/series-concurrency.test.js
node --test server/series-continuity.test.js
node --test server/middleware-jwt.test.js
```

---

## 9. Healthcheck Gap (Known)

`backend` and `webapp` do not have `healthcheck:` blocks in `docker-compose.yml`. This is a
non-blocking known gap. As a result:

- `docker compose ps` shows `Up` (not `Up (healthy)`) for these two services.
- `webapp`'s `depends_on` uses a plain list rather than `condition: service_healthy`, meaning it
  starts as soon as the other containers exist, not once they are verified healthy.

Neither issue affects local development or staging validation. The fix (adding `/health`-based
healthchecks and upgrading `depends_on` conditions) is tracked in `GO_LIVE_CHECKLIST.md`.
