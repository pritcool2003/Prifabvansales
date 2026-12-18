# M4.2 Production deployment guide (HTTPS API, reverse proxy, secrets, monitoring)

**Status: configuration examples and a procedure. Nothing here was deployed, no DNS or certificate was created or changed, and the nginx / TLS examples have not been run (nginx is not installed on the test machine).** What *was* tested locally is called out under "Verified on the scratch API" below. Production changes need your explicit approval.

## 1. Target architecture
```
Android app (HTTPS, Bearer token)       Browser (HTTPS, cookies)
        |                                        |
        +--------------> api.<domain> <----------+---- app.<domain> (Next.js, rewrites /api/* to the API)
                              |                              |
                       nginx :443 (TLS, HSTS, limits)   nginx :443
                              |                              |
                  127.0.0.1:3001 backend (Express)   127.0.0.1:3000 webapp (Next.js)
                              |
              PgBouncer :6432 (transaction pool) -> PostgreSQL (private network, TLS)
                              |
                  S3-compatible private bucket  (or private_uploads volume)
```
The repository already contains `Dockerfile`, `Dockerfile.backend`, `docker-compose.yml` (postgres, pgbouncer, backend, webapp), `DEPLOYMENT_READINESS.md`, `GO_LIVE_CHECKLIST.md`, `INCIDENT_RESPONSE.md`, `DATA_OPERATIONS.md`. This guide adds what they lack for an internet-facing release; it does not replace them.

Findings from reviewing the existing files (fix before go-live):
1. `docker-compose.yml` publishes PostgreSQL (`5433`), PgBouncer (`6432`) and the backend (`3001`) on all host interfaces. Bind them to `127.0.0.1` (or remove the DB ports) so only nginx is reachable from outside.
2. `Dockerfile.backend` uses `node:18-alpine`; Node 18 is end-of-life. Use a supported LTS image (20 or 22) after running the suites.
3. Behind a proxy the API must be told to trust it (`TRUST_PROXY`, added in M4.2). Without it every client shares the proxy's IP for the per-IP login and write limits (tested, section 5).
4. `NEXT_PUBLIC_API_URL` / `INTERNAL_API_URL` must be set for the Next build; the build throws in production without them (already enforced in `next.config.js`).
5. The mobile build must be given the HTTPS URL explicitly (`EXPO_PUBLIC_API_URL`); the `.env` development URL must not be used (`scripts/release-preflight.js` enforces this).

## 2. HTTPS endpoint and TLS certificate
- Two DNS names, for example `api.example.com` (mobile + web back end) and `app.example.com` (web UI). Creating DNS records is a decision for you; not done.
- Certificates: Let's Encrypt via `certbot --nginx -d api.example.com -d app.example.com` (auto-renewed by the certbot timer), or a managed certificate (AWS ACM on an ALB, Cloudflare). Use TLS 1.2+ only; keep the private key readable by root only.
- Android only trusts certificates chained to the system store: a self-signed or private-CA certificate will fail on devices unless a `networkSecurityConfig` is added; use a public CA for the pilot.
- After issue, check the grade with `testssl.sh api.example.com` or SSL Labs and confirm renewal with `certbot renew --dry-run`.

## 3. Reverse proxy (nginx example, untested)
```nginx
# /etc/nginx/conf.d/vansales.conf
limit_req_zone $binary_remote_addr zone=login:10m rate=10r/m;
map $http_upgrade $connection_upgrade { default upgrade; '' close; }

server {                                   # redirect all plain HTTP
  listen 80; server_name api.example.com app.example.com;
  location /.well-known/acme-challenge/ { root /var/www/certbot; }
  location / { return 301 https://$host$request_uri; }
}

server {
  listen 443 ssl http2; server_name api.example.com;
  ssl_certificate     /etc/letsencrypt/live/api.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/api.example.com/privkey.pem;
  ssl_protocols TLSv1.2 TLSv1.3;
  ssl_session_timeout 1d; ssl_session_cache shared:SSL:10m; ssl_session_tickets off;

  # HSTS is also sent by the API (helmet). Hide the upstream copy and set one at the edge.
  proxy_hide_header Strict-Transport-Security;
  add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;   # add "preload" only after a stable period
  add_header X-Content-Type-Options nosniff always;

  client_max_body_size 12m;                # API JSON limit is 10 MB; photo uploads
  proxy_read_timeout 60s; proxy_send_timeout 60s;

  location = /api/auth/login { limit_req zone=login burst=10 nodelay; proxy_pass http://127.0.0.1:3001; include /etc/nginx/proxy_params_vansales; }
  location /               { proxy_pass http://127.0.0.1:3001; include /etc/nginx/proxy_params_vansales; }
}

server {
  listen 443 ssl http2; server_name app.example.com;
  ssl_certificate     /etc/letsencrypt/live/app.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/app.example.com/privkey.pem;
  proxy_hide_header Strict-Transport-Security;
  add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
  location / { proxy_pass http://127.0.0.1:3000; include /etc/nginx/proxy_params_vansales; }
}
```
```nginx
# /etc/nginx/proxy_params_vansales
proxy_set_header Host              $host;
proxy_set_header X-Real-IP         $remote_addr;
proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_http_version 1.1;
proxy_set_header Connection "";
```
Notes: `nginx -t` must pass before reload; keep the API's own `/health` open for the load balancer; the mobile app does not need CORS (native HTTP), CORS only matters for browsers.

## 4. Environment variables
Backend (`backend` service). Never put values in the repository; use the secret store (section 8).

| Variable | Production value / rule |
|---|---|
| `NODE_ENV` | `production` (enables `Secure` cookies, refuses `CORS_ORIGINS=*`, hides error details, unassigned salesmen see nothing) |
| `PORT` | `3001` |
| `DATABASE_URL` | PgBouncer URL, app role, TLS: `postgresql://app_user:...@pgbouncer:6432/vansales?pgbouncer=true&connection_limit=10&pool_timeout=15&sslmode=require` |
| `DIRECT_URL` | direct PostgreSQL URL with the **migration** role (used only by `prisma migrate deploy`) |
| `JWT_SECRET` | random, 48+ bytes (`openssl rand -base64 48`); the server exits if it is missing or the default |
| `JWT_ACCESS_TOKEN_EXPIRES_IN` / `JWT_REFRESH_TOKEN_EXPIRES_IN` | `15m` / `7d` (existing defaults) |
| `CORS_ORIGINS` | exact list, e.g. `https://app.example.com` (no `*`; each origin with scheme) |
| `TRUST_PROXY` | `1` when exactly one proxy (nginx) is in front |
| `AUTH_ACCOUNT_RATE_LIMIT_MAX`, `AUTH_IP_RATE_LIMIT_MAX`, `WRITE_USER_RATE_LIMIT_MAX`, `WRITE_IP_RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS` | defaults 10 / 200 / 300 / 3000 per 15 min; size `WRITE_IP_*` to the largest depot |
| `S3_BUCKET_NAME`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (`S3_ENDPOINT`, `S3_FORCE_PATH_STYLE` for MinIO/R2) | private bucket credentials; unset = local `private_uploads` volume |
| `SENTRY_DSN` | error reporting (request bodies, cookies and auth headers are stripped in `server/instrument.js`) |
| `ENABLE_PUBLIC_REGISTRATION` | leave unset / `false` |
| `SEED_ADMIN`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | set for the first start only, then remove |
| `SALESMAN_UNASSIGNED_SEES_ALL` | leave unset |
| `FF_*`, `MOBILE_LOG_LEVEL`, `MOBILE_PRINTER_TYPE`, `PUBLIC_API_URL` | feature flags served to the app at `/api/mobile/runtime-config`; `PUBLIC_API_URL` = the HTTPS API URL |

Web app: `NEXT_PUBLIC_API_URL` (public API base, no `/api` suffix), `INTERNAL_API_URL` (e.g. `http://backend:3001`), `NEXT_PUBLIC_SENTRY_DSN`, `NODE_ENV=production`. Mobile build: `EXPO_PUBLIC_API_URL=https://api.example.com` (see `ANDROID_RELEASE.md`).

## 5. Verified on the scratch API (this round)
- **CORS allowlist**: a preflight from an allowed origin returns `Access-Control-Allow-Origin` with credentials; a preflight from `https://evil.example` returns no `Access-Control-Allow-Origin` (blocked by the browser).
- **HSTS and security headers** are emitted by the API (`Strict-Transport-Security: max-age=31536000; includeSubDomains`, CSP, `X-Content-Type-Options`, `X-Frame-Options`).
- **TRUST_PROXY**: with a per-IP login limit of 3, client A (X-Forwarded-For 203.0.113.10) exhausted the limit after 3 failures; without `TRUST_PROXY` the unrelated client B (203.0.113.99) was blocked too (HTTP 429 on its first attempts); with `TRUST_PROXY=1` client B was unaffected.
- Not verified: nginx configuration, certificate issue/renewal, HSTS at the edge, TLS grade, PgBouncer in transaction mode under the suite, S3 permissions, Sentry delivery.

## 6. Database connection security
- PostgreSQL in a private network, no public port. `pg_hba.conf`: `hostssl` only, `scram-sha-256`, source restricted to the backend/PgBouncer hosts.
- TLS from PgBouncer to PostgreSQL and from the backend to PgBouncer when they are on different hosts (`sslmode=require`, or `verify-full` with the CA file).
- Two roles: `vansales_app` (SELECT/INSERT/UPDATE/DELETE on the schema, no DDL) for `DATABASE_URL`; `vansales_migrate` (DDL) only for `DIRECT_URL` during deployments. Revoke `CREATE` on schema `public` from the app role.
- PgBouncer runs in **transaction pool mode**: the application uses `SELECT ... FOR UPDATE` and Prisma interactive transactions, which work in that mode because each transaction keeps one server connection; keep `pgbouncer=true` in `DATABASE_URL`, never use session-level features (advisory locks across statements, `SET`), and keep `connection_limit` x backend instances below `DEFAULT_POOL_SIZE` plus reserve. This was not load-tested with PgBouncer in this round (the performance suite used a direct connection).
- Apply schema changes only with `prisma migrate deploy` after a backup (never `db push`), see `M4_2_BACKUP_RESTORE_GUIDE.md`.

## 7. Storage access
- Preferred: private S3-compatible bucket with "block all public access", server-side encryption, versioning, a lifecycle rule for old versions, and an IAM policy limited to `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject`, `s3:ListBucket` on that bucket. Files are served only through the authenticated `GET /api/files/:filename` route; never expose the bucket URL.
- Fallback: the `private_uploads` volume (`./private_uploads:/app/private_uploads`): owned by the container user, mode 700, monitored for free space, included in the backup (guide).

## 8. Application secrets
- Keep secrets in a secret manager or the host's root-only `.env` (mode 600, outside the repository, outside images); compose already refuses to start without `POSTGRES_PASSWORD`, `BACKEND_DATABASE_URL`, `BACKEND_DIRECT_URL`, `JWT_SECRET`, `CORS_ORIGINS`.
- Rotate `JWT_SECRET` by deploying a new value (all sessions end; users log in again); rotate the DB and S3 credentials on a schedule and after any leak.
- Android signing keystore and its passwords live in the company vault with an offline copy, never on the build server's disk beyond the build (see `ANDROID_RELEASE.md`).
- Recovery of the secrets themselves is covered in the backup guide.

## 9. Logging and error monitoring
- The API writes one JSON line per request (`ts, rid, method, path, status, duration, user`); `X-Request-Id` is returned to the client. Ship container logs with the Docker logging driver (Loki, CloudWatch, ELK) and keep at least 30 days. Do not log request bodies.
- Sentry via `SENTRY_DSN` (API) and `NEXT_PUBLIC_SENTRY_DSN` (web); mobile Sentry is wired but the Android build used `SENTRY_DISABLE_AUTO_UPLOAD`, so release source maps are not uploaded until `SENTRY_AUTH_TOKEN` is configured.
- Alerts to configure: `/health` down, 5xx rate, p95 latency, PostgreSQL connections and disk, backup older than 26 hours, pending stock conflicts older than a day, sync failures, certificate expiry under 14 days.

## 10. Deployment procedure (requires approval at step 1 and 6)
1. Approve infrastructure, DNS names and the maintenance window.
2. Provision the host(s); install Docker and nginx; open only 80/443 (and SSH from the office).
3. Place secrets (section 8); create the DB roles (section 6).
4. Take a baseline backup of any existing database (guide section 1) and restore-test it.
5. `docker compose build` then start postgres and pgbouncer; run `npx prisma migrate deploy` with the migration role; start backend and webapp.
6. Configure nginx and certificates; reload; obtain the certificate **before** pointing the apps at HTTPS.
7. Smoke tests: `curl -I https://api.example.com/health` returns 200 with HSTS; `curl -I http://api.example.com` returns 301 to https; CORS preflight from a foreign origin has no allow-origin header; login works; a test order, GRN and collection round-trip; `GET /api/inventory/integrity` and `/api/receivables/reconciliation` return `ok: true`.
8. Build the mobile release against the HTTPS URL with `scripts/release-android.js` and install on physical devices (matrix document).
9. Start with the pilot group; watch logs and alerts; keep the rollback path from the backup guide ready.

## 11. Status classification
| Item | Status |
|---|---|
| TRUST_PROXY support | Implemented, automated/local-tested (rate-limit behaviour), not production-configured |
| CORS allowlist, HSTS headers in the API | Implemented, locally verified |
| nginx, TLS certificate, DNS, HSTS at the edge | Blocked: awaiting approval and infrastructure; examples untested |
| PgBouncer/TLS database path, DB roles | Documented, not configured, not load-tested |
| S3 bucket and IAM policy | Documented, not configured |
| Logging shipping, alerts, Sentry | Documented, not configured |
