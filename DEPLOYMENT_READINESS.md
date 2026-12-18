# Deployment Readiness

## Required production configuration

- `DATABASE_URL`: managed PostgreSQL connection string.
- `JWT_SECRET`: unique random value of at least 32 characters.
- `CORS_ORIGINS`: comma-separated HTTPS web origins. Wildcards are rejected in production.
- `NEXT_PUBLIC_API_URL` and `EXPO_PUBLIC_API_URL`: public HTTPS API base URL without `/api`.

## Release sequence

1. Run `npx prisma migrate deploy` against the target database.
2. Run `npm run typecheck`, `npm run test:security`, and `npm run build`.
3. Deploy the API. Confirm `GET /health` and `GET /ready` return 200.
4. Deploy the web app and verify login, a CSRF-protected write, a scoped salesman record, and an authenticated file download.

## Operations

- `/health` is process liveness; `/ready` also checks database connectivity.
- Private uploads are stored in `private_uploads/`; mount durable private storage in production.
- File-signature validation is in place. Add managed malware scanning before opening uploads to untrusted external users.