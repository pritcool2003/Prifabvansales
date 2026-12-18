# Incident Response Guide

## First response

1. Record the UTC time, affected role, endpoint or screen, and the `X-Request-Id` returned by the API.
2. Check `GET /health`; then `GET /ready`. A failed readiness check indicates database or infrastructure trouble.
3. Search API logs by `rid`. Never place passwords, tokens, cookies, database URLs, or documents in tickets.

## Severity

- **Critical:** data exposure, data corruption, all-user authentication failure, or unavailable API.
- **High:** orders, collections, settlement, or sync cannot complete.
- **Normal:** non-blocking screens, reports, or presentation issues.

## Recovery

- Stop public sharing for suspected exposure; rotate `JWT_SECRET`, invalidate sessions, and preserve logs.
- Take a backup before database remediation and follow `DATA_OPERATIONS.md`.
- Roll back only after confirming the database migration state.
- Record request IDs, timeline, mitigation, and follow-up test before closure.