# PERFORMANCE REPORT — FINAL (takeover, 2026-12-18)

## Conditions (documented, not production)
- Host: Linux sandbox, 2 CPU cores, API and PostgreSQL 16 on the same machine, API in `NODE_ENV=production` (no query logging), `connection_limit=10`.
- Database: scratch `vansales_perf` = 19 migrations (all foreign keys enforced) + `server/scripts/perf-seed.sql` → 10,000 products, 5,000 customers, 20 salesmen, 3 warehouses, 30,000 warehouse-stock rows, 6,000 van-stock rows, 40,000 orders, 40,000 invoices, 13,000 collections, 100,000 stock-ledger movements; `ANALYZE` run. The measured salesman has 250 customers in territory, 300 van-stock lines and 2,000 orders.
- Database time zone UTC (see note at the end).
- **Prisma engine caveat:** Prisma's native engines could not be downloaded in this sandbox, so the API ran with Prisma's WebAssembly query compiler and the node-postgres driver adapter. Production uses the native engine; absolute numbers there will differ (typically similar or faster). Treat these as relative, repeatable measurements.
- Tools: `server/scripts/perf-measure.js` (existing; 7 sequential calls per endpoint, min/p50/max) and `scripts/perf-write-bench.js` (new). Raw output: `docs/takeover/evidence/perf-read-2026-12-18.txt`, `perf-write-2026-12-18.txt`.

## Read paths (ms, p50 of 7; target 200–300 ms for common operations)
| Endpoint | p50 | max | Response |
|---|---|---|---|
| GET /api/dashboard/stats | 37 | 38 | 8 KB |
| GET /api/dashboard/activity | 29 | 31 | 1 KB |
| GET /api/products?limit=50 | 10 | 11 | 31 KB |
| GET /api/products?search=… | 14–15 | 26 | |
| GET /api/customers?limit=50 | 8 | 9 | 46 KB |
| GET /api/customers?search=… | 11–13 | 14 | |
| GET /api/orders?limit=50 | 27 | 33 | 81 KB |
| GET /api/invoices?limit=50 | 27 | 43 | 91 KB |
| GET /api/collections?limit=50 | 15 | 22 | 86 KB |
| GET /api/inventory/warehouse-stock (paged) | 16 | 18 | 73 KB |
| GET /api/stock-ledger?limit=50 | 31 | 57 | 37 KB |
| **GET /api/inventory/integrity** (whole-ledger check) | **121** | 140 | 100 KB |
| **GET /api/receivables/reconciliation** (whole-ledger check) | **48** | 59 | 26 KB |
| GET /api/mobile/dashboard (salesman) | 19 | 23 | 8 KB |
| GET /api/mobile/customers / products / van-stock / orders / invoices | 9 / 24 / 17 / 19 / 31 | ≤ 33 | 187–379 KB |
| GET /api/sync/bootstrap (full first page) | 225 | 341 | 2.2 MB |

The earlier optimizations of the integrity and receivables reconciliation endpoints (SQL aggregates, M4) are preserved: 121 ms and 48 ms on 100k ledger rows here (the M4.8 report recorded 3.5–7.6 s before them on a noisier laptop).

## Write paths and sync
| Operation | n | p50 | p95 | max | Result |
|---|---|---|---|---|---|
| Offline order sync push, sequential | 30 | 23 | 28 | 29 | 30/30 synced |
| Offline order sync push, 10 concurrent (same salesman) | 10 | 149 | 213 | 213 | 10/10 synced, unique numbers |
| Replayed push (same key) | 10 | 3 | 3 | 3 | 10/10 replayed, nothing written |
| Incremental sync pull (`since` = 1 min) | 7 | 22 | 30 | 30 | 82 KB (vs 2.2 MB full) |
| Office collection against an open invoice | 20 | 30 | 42 | 42 | 20/20 |

## Assessment against the targets
- Common API operations: all below 60 ms p50; well inside 200–300 ms.
- Complex reports: integrity and reconciliation stay fast at 100k ledger rows; list endpoints are paged.
- Mobile sync: incremental (`since`) pulls transfer only changes (82 KB); the full first sync is paged (500 rows per entity per page, ≈225 ms per page).
- Concurrency: concurrent order pushes serialize correctly on van stock and document numbers (10/10, no duplicates).
- No regression introduced: the new account check adds one indexed primary-key lookup per user per 10 s; pricing checks add one indexed query per order.

## Not measured here
Production hardware, PgBouncer in transaction-pooling mode, many devices syncing at once, the Next.js front end under load, and mobile device performance (no device).

## Note on database time zone
With the scratch cluster in a non-UTC time zone, timestamps written by SQL (`now()` into `timestamp without time zone`, as the seed script does) appear hours in the future to the application, which made "incremental" pulls return everything. The application itself writes UTC through Prisma, but **production PostgreSQL must run with `timezone = 'UTC'`** (added to PRODUCTION_RELEASE_CHECKLIST.md).
