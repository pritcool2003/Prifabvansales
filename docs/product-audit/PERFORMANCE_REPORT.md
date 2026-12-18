# Performance report (M4.8)

Environment: single developer laptop (Windows 11), PostgreSQL 18 on a scratch cluster (port 55432), API and DB on the same machine, Android emulator and Metro running in the background (so numbers are noisy and only good for relative comparison). Database: `vansales_perf`, a copy of the scratch test DB plus `server/scripts/perf-seed.sql`. Nothing here touches the user's own or production databases.

## Dataset
| Entity | Rows |
|---|---|
| Products | 10,714 (10,000 seeded) |
| Customers | ~5,300 (5,000 seeded) |
| Warehouses / salesmen | 3 added / 20 added |
| Warehouse stock rows | 30,000+ |
| Van stock rows | 6,000 (20 salesmen x 300 products) |
| Orders / order items | 40,000+ / 80,000+ |
| Invoices / invoice items | 40,000+ / 80,000+ |
| Collections | 13,000+ |
| Stock ledger movements | 100,000+ |

Reproduce: create a copy of a migrated scratch DB, run `psql -f server/scripts/perf-seed.sql`, start the API against it, then `node server/scripts/perf-measure.js <label>`, `node server/scripts/perf-writes.js <ids.json>` and `node server/scripts/perf-qcount.js <api.log>`.

## Results (median of 5 sequential calls, ms)
| Endpoint | Baseline | After | Note |
|---|---|---|---|
| GET /api/dashboard/stats | 63 | 97 | 21 SQL statements, constant per request (run-to-run noise) |
| GET /api/dashboard/activity | 113 | 88 | |
| GET /api/dashboard/fleet-status | 63 | 63 | 102 KB response |
| GET /api/products?limit=50 | 54 | 47 | |
| GET /api/products?search=... | ignored (50 unrelated rows) | 71-83 | **new `search` parameter** |
| GET /api/customers?limit=50 | 41 | 32 | |
| GET /api/customers?search=... | ignored | 45-53 | **new `search` parameter** |
| GET /api/orders?limit=50 | 125 | 101 | 5 SQL statements |
| GET /api/invoices?limit=50 | 121 | 107 | 4 SQL statements |
| GET /api/collections?limit=50 | 55 | 55 | |
| GET /api/inventory/warehouse-stock | **3,234 (11.5 MB)** | **66 (100 KB)** | now paged (default 200, max 1000, `X-Total-Count`) |
| GET /api/stock-ledger?limit=50 | 99 | 129 | |
| GET /api/inventory/integrity | 3,513 | 3,691 | whole-ledger diagnostic, not fixed |
| GET /api/receivables/reconciliation | 3,212 | 7,594 | whole-ledger diagnostic, not fixed; variance large under load |
| GET /api/mobile/* (salesman) | 5-40 | 11-132 | measured on the small UI test salesman, **not** a 20-salesman load |
| GET /api/sync/bootstrap | 86 | 262 | 1.6 MB; same small salesman |
| POST /api/orders sequential x30 | n/a | p50 42, max 182 | office order |
| POST /api/orders 8 concurrent | n/a | p50 277, max 360 | 8/8 succeeded |

Query counts per request (N+1 check): constant and small for every list endpoint (2-5; dashboard stats 21). No N+1 found in the endpoints measured.

## Findings and changes
1. **Unpaged warehouse stock** returned every row (11.5 MB, 3.2 s at 30k rows). Fixed with paging. No web screen used it.
2. **Product and customer lists ignored `search`.** Back-office pickers could only see the first page (the receivables screen showed 50 customers). Added case-insensitive `search` on name/code/barcode/sku (products) and name/code/phone/email (customers). Plain `contains` on this volume is fast; at larger volumes a trigram index would be needed.
3. **Write rate limiter counted reads.** It is mounted on whole prefixes (`/api/orders`, `/api/collections`, ...), so list and detail GETs consumed the 200 requests / 15 minutes per IP budget meant for writes, and a depot sharing one IP would hit it quickly. It now skips GET/HEAD/OPTIONS. The per-IP write budget itself is unchanged; a depot behind one NAT address may still need a higher or per-user limit.
4. **Not fixed:** `inventory/integrity` and `receivables/reconciliation` load the whole ledger / every invoice into memory (3.5 s and 3-7 s at this size, growing linearly). They are on-demand diagnostics; they should become SQL aggregates or a nightly job before volumes grow much beyond this.
5. Existing indexes cover the hot filters (orders by status/date/customer/salesman, ledger by product/location/reference, stock by warehouse/product). No index was added.

## Not measured
- Mobile endpoints under the 20 seeded salesmen (they have no login credentials); bootstrap size for a salesman with a full territory.
- Concurrent sync pushes from many devices; sustained load; the web UI render time.
- Numbers come from one noisy machine and 5 samples each. Treat the baseline and after columns as indicative.

---

# Addendum (M4 follow-up): reconciliation queries and concurrent load

## Reconciliation rewritten as set-based SQL
| Operation (perf DB: 100k ledger rows, 40k invoices) | Before | After |
|---|---|---|
| `GET /api/inventory/integrity` | 3,513-3,691 ms, 6 MB | **181 ms, 101 KB** |
| `GET /api/receivables/reconciliation` | 3,000-7,594 ms | **78 ms**, 27 KB |

- `verifyInventoryIntegrity` replays the authoritative `stock_ledger` inside the database (`GROUP BY location, product, batch`, full outer join against `warehouse_stocks` / `van_stocks`). No balances are cached or trusted. Detail lists are paged (`limit` default 500, max 5000; `offset` for drift); `driftTotal`, `checkedLedgerEntries` and `ok` are exact. The `ok` flag and every count still cover the whole data set.
- `reconcileCustomers` computes invoice settlement (direct collections + active on-account allocations + active credit-note allocations) with grouped sub-queries and compares it with the stored status and grand total in SQL; receipt / credit-note / debit-note over-application are separate grouped queries. Only violations are returned (`limit` per check, `truncated` flag).
- **Equivalence proof**: the original in-memory algorithms are kept (`reconcileCustomersReference`; the integrity replay in `scripts/integrity-equivalence.js`). On the test DB the violation sets are identical (69 drift rows / 7 violations); on the perf DB the drift count matches exactly (43,826) and the paged SQL drift set equals the in-memory set; receivable invoice violations match (13,672 invoices; SQL page is a subset of the reference set). Perf-DB violations are expected: the seeded stock rows have no matching ledger history.
- No index was added: both checks must read every ledger row / invoice by design, and existing indexes are used for the per-product and per-customer scopes. An incremental (windowed by `seq`) reconciliation remains possible later but was not needed at this size.

## Concurrent load (20 virtual users sharing one authenticated session, 15 s per scenario, perf DB, API and DB on the same laptop)
| Scenario | req/s | p50 | p95 | p99 | errors |
|---|---|---|---|---|---|
| Dashboard + reports mix | 108 | 176 | 327 | 669 | 0 |
| Product / customer search | 78 | 242 | 431 | 587 | 0 |
| Inventory stock by product | 697 | 27 | 41 | 48 | 0 |
| Order / invoice / collection list pages | 52 | 386 | 536 | 590 | 0 |
| Order submission (office orders) | 64 | 283 | 524 | 698 | 0 |
| Integrity diagnostic (4 users) | 4.3 | 966 | 1,030 | 1,159 | 0 |
| Reconciliation diagnostic (4 users) | 21 | 116 | 363 | 374 | 0 |

Resource usage (CPU / memory) was not captured; the numbers are from one busy laptop and a single 15 s run each. Not covered: concurrent mobile sync pushes from many salesmen, concurrent collections, sustained multi-minute load, a physical server.

## Other findings
- **Login limiter**: 20 attempts / 15 min / IP. A depot behind one NAT address will lock out after a few staff log in; the load test itself hit it. Needs a per-account or higher limit before rollout.
- **Write limiter**: now configurable with `WRITE_RATE_LIMIT_MAX` (default 200 per 15 min per IP, unchanged) because 20 concurrent users exhausted it within a second (HTTP 429).
- **Dashboard stats (21 SQL statements)**: statements are small (p50 36-97 ms single-user, p99 669 ms at 20 concurrent users). They are not changed: the count is constant, there is no N+1, and merging them would trade readability for little. Revisit only if dashboard p95 becomes a problem at real load.
- Product/customer `search` uses `contains` (sequential scan); p95 431 ms at 20 users. A trigram index would help at larger volumes.
