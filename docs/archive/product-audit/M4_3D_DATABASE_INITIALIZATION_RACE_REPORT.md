# M4.3D Database initialization and the M3 test race: report

Date: 2026-11-19. **Result: fixed and proven.** Database initialization is now awaitable, idempotent and conflict-safe at the database level; the API only listens and reports ready after it succeeded; a failure is fatal and visible. `m3` went from failing about half of its runs to **10 of 10 consecutive passes**, and the full isolated server suite from 1 green run in 4 to **5 of 5 consecutive green runs (16 files, 134 tests each)**. No migration, business data, production configuration or existing process (ports 3000 and 3001) was touched; the M4.3C launch guard is unchanged; no Git; M4.4 not started.

## 1. Phase 1 investigation (done before any edit)
| Question | Finding |
|---|---|
| Where does initialization run, and how often? | `initializeData()` was called exactly once per process, **from the `DatabaseWrapper` constructor, at `require('./database')`**. So every API process, every test file and every one of the 9 scripts that load `database.js` ran it, and several processes can run it at the same moment. Its only caller was the constructor |
| Awaitable? | No: fire-and-forget. Its `try/catch` only logged, so no caller could wait for it or learn that it had failed |
| Can requests arrive before it finishes? | **Yes.** `index.js` called `app.listen` without waiting. The listen callback printed "Database initialized and ready" **unconditionally**, and `/ready` only ran `SELECT 1`. On a fresh database, a request in the first moments would hit `Active document series not configured for SO/MAIN` |
| What does it seed, and does it modify existing rows? | Company settings (id 1) and nine default series (SO, SI, RC, CN, DN, EXP, PO, SET, APR; branch MAIN, padding 5, next number 1, active). Both used `upsert(... update: {})`: they **never modified an existing row** (counters, prefixes, padding, branch and active flags were safe) |
| Why did it collide? | Prisma runs an upsert with an empty `update` as SELECT then INSERT, which is not atomic. Two concurrent writers can both see "missing" and both INSERT, so one fails on the unique key `(type, branch, active)` (`P2002`). Seven test files (`m3`, `m41`, `m421`, `inventory`, `receivables`, `stock-concurrency`, `launch-safety`) upsert overlapping series immediately after `require`; `m3` is the most exposed because its setup is fast and its loop is the longest. A second failure shape ("Response from the Engine was empty") appeared on the initialization side of the same collision |
| Other startup paths | development (`npm run server`, `server:dev`, `dev`) and production (`node server/index.js`) all go through the same constructor; `soft-delete` and `storage` tests `require('./index')` without listening; scripts (`server/scripts/*`) load `database.js` and relied on the automatic seeding |
| Related, not changed | `services/inventoryService.js nextNumber()` uses the same `upsert(update: {})` pattern to provision non-default series (e.g. `ST`) on first use, so two simultaneous first uses could still collide; `routes/series.js` and `scripts/seedDocumentSeries.js` use plain create/update |

## 2. Exact changes (backups: `D:\vsNG1\backups\m43d-20261119-212232`)
| File | Change |
|---|---|
| `server/database.js` | **Initialization rewritten.** The nine default series and the company defaults are module constants. `initializeData()` is now **memoized and awaitable**: concurrent and repeated calls on one instance share a single run, a failure is logged, kept in `initError`, rejects to every caller with the original error, and clears the memo so the next call retries. `isInitialized()` reports success. The constructor still starts it automatically (scripts and tests that never wait keep working; `this.ready` carries the promise and its rejection is only marked handled so a failure cannot crash a script) and accepts `{ autoInitialize: false }`. **Seeding is `INSERT ... ON CONFLICT DO NOTHING`** (`createMany({ skipDuplicates: true })`) for both company settings and the series, preceded by one `findMany` so that in the steady state nothing is inserted and no serial values are consumed. Existing rows are never read back or rewritten. The class and the default list are exported for tests (`db.DatabaseWrapper`, `db.DEFAULT_DOCUMENT_SERIES`) |
| `server/index.js` | `/ready` returns **503** `database_initialization_pending` until `db.isInitialized()`; the listener is started inside `db.initializeData().then(...)`, so **the API does not listen before required initialization succeeded**; on failure it prints `FATAL: database initialization failed; the API will not start and is not ready.` and exits with code 1; a SIGTERM/SIGINT that arrives before the listener exists exits cleanly instead of throwing. The "Database initialized and ready" line is now true. (Three edits, anchored on unique ASCII text; the file's existing log lines were not touched) |
| Seven test files | `m3`, `m41`, `m421`, `inventory`, `receivables`, `launch-safety` (in `test.before`) and `stock-concurrency` (before its series upsert): one added line `await db.initializeData();` so setup waits for the defaults before seeding overlapping series |
| `server/db-init.test.js` (new) | 12 regression tests (section 3) |
Not changed: migrations, the schema, `server/launchGuard.js` (hash identical to M4.3C), `package.json`, the Dockerfile, any business data. The decision to use the database's own `ON CONFLICT DO NOTHING` rather than catching `P2002` means no error is classified or swallowed: any other database error propagates unchanged (tested).

## 3. Regression tests (`server/db-init.test.js`, isolated per-file scratch database)
| # | Test | Verifies |
|---|---|---|
| 1 | shared instance after awaiting | nine defaults with the documented values, company settings exist |
| 2 | initialization called twice, plus a second starter | no duplicates, `seriesCreated = 0`, the table is **byte-identical** (ids and values) |
| 3 | concurrent calls on one instance | share one run (same promise) |
| 4 | missing defaults | only the two deleted series (PO, APR) are recreated with the documented defaults; an edited SO series keeps `X-`, padding 7, next number 42 |
| 5 | existing data under 6 simultaneous starters | counters, formats, branch and active status are never reset: a customised SI series (next number 1234, prefix `INV-`, padding 8), a retired inactive SO series, a DXB-branch SO series and customised company settings are all byte-identical; `reserveDocumentNumber('SI')` returns `INV-00001234` and the counter moves to 1235 |
| 6 | 25 rounds x 6 simultaneous starters from an empty table | no starter ever fails; each default is inserted by exactly one starter (sum of created = 9, company settings = 1); never a duplicate row |
| 7 | initialization racing with test setup | 20 rounds where two starters initialize, then the `m3`-style upserts run: never collides; 20 further rounds with the unsafe ordering (both at once): **initialization itself never fails** (only the legacy test-side upsert can) |
| 8 | failure | `initializeData()` rejects with the original error, `isInitialized()` is false, `initError` is set, the error is logged, and a retry after the cause is gone succeeds |
| 9 | unrelated errors | an error from the series insert (even one that looks like `P2002`) is not swallowed |
| 10 | real API, healthy database | listens only after initialization (log order: "Database initialization completed" before "Server running"), `/ready` 200 |
| 11 | real API, a reachable database with no tables | the process logs `FATAL: database initialization failed`, exits non-zero, never listens, never claims "ready"; nothing answers on its port |
| 12 | `/ready` while initialization is not done | 503 with `database_initialization_pending`, then 200 |
All 12 pass; in the full suite the file runs in about 55-60 s under parallel load (20 s alone).

## 4. Before / after
| Evidence | Before (original code) | After |
|---|---|---|
| `m3` alone, consecutive runs | **3 of 6 failed** (M4.3C A/B on the original code); 21 of 21 tests lost each time | **10 of 10 passed** (21 of 21 each time) |
| Full isolated server suite | **1 green run in 4** (M4.3C), failing only on `m3` | **5 of 5 consecutive green runs: 16 files, 134 tests each** (the previous 122 plus the 12 new) |
| Concurrent starters, identical conditions (25 rounds x 6 simultaneous starters, scratch database) | **old upsert loop: 119 of 150 starters failed with `P2002`, in 24 of 25 rounds** | **new initialization: 0 of 150 failed**, always exactly nine series |
| API readiness | listened first, printed "ready" unconditionally, failure only logged | listens only after success; failure is fatal (exit 1) and `/ready` 503 until then |
| Existing series | untouched | untouched (tests 2, 4, 5; and on `vansales` all 9 defaults and the company settings already exist, so initialization would insert nothing) |

## 5. Phase 4 launch compatibility (real npm scripts, scratch database, test ports 3298-3300, then stopped)
| Launch | Result |
|---|---|
| `npm run server` | up, `/ready` 200 after 5.2 s; initialization logged before the listener; `[launch-guard] ts-node project=server/tsconfig.json target=ES2022 allowJs=false` |
| `npm run server:dev` (nodemon) | up, `/ready` 200 after 7.7 s; same checks |
| `npm run dev` wrapper (`concurrently --kill-others`, API half) | up, `/ready` 200 after 6.7 s; same checks. **The Next.js client half was deliberately not started**: `next dev` would share the `.next` directory with the Next server already running on port 3000 and could disturb it. NOT TESTED: the client half |
| Production mode (Docker layout: compiled side-car JS, `NODE_ENV=production`, no ts-node) | covered by `launch-safety.test.js` in every full-suite run (5 of 5): it copies the current `database.js` and `index.js` into the production layout, starts it, and checks readiness and item storage |
(My first attempt at the wrapper check failed because my harness joined the arguments unquoted so `concurrently` saw three commands; rerun with one quoted command it passed. The first `npm run server` start on a clone of the test template reported "default series created: 4, already present: 5": the template already holds five default series from earlier migrations, and those were preserved.)

## 6. Remaining limitations
- **Related race not fixed:** `inventoryService.nextNumber()` still provisions non-default series (for example `ST`) with an unsafe upsert on first use; two simultaneous first uses in an empty database could collide. Suggested follow-up: `createMany({ skipDuplicates: true })` there as well.
- **Scripts that never wait:** the constructor still starts initialization automatically, so a script that does not `await db.initializeData()` can run before the defaults exist, and if initialization fails it only sees the logged error (scripts that need the defaults should await it). The API and the tests that seed series do wait.
- **Per-instance memo:** concurrent safety across processes and instances comes from the database (`ON CONFLICT DO NOTHING`), not from the memo.
- **Sequence gaps:** only if two starters insert the same missing series at the same instant does `ON CONFLICT DO NOTHING` consume serial ids (a harmless gap); the steady state consumes none.
- **Test-author rule:** a test that needs a specific prefix or padding for a default type (SO, SI, RC, CN, DN, EXP, PO, SET, APR) cannot overwrite the default any more (the default is created first and `update: {}` keeps it); use a different branch or type. No existing test depended on that (the suite is green).
- Not tested: `npm run dev`'s Next.js half, a real `docker build`, non-Windows hosts.

## 7. Boundaries kept
No Git; no migration applied, resolved or changed; no business data modified (`vansales`: 18 of 18 migrations finished, same record counts as after the last smoke test, foreign key still `NOT VALID`, 0 outside sessions; only read-only queries); no production configuration changed; ports 3000 (PID 31220) and 3001 (PID 30488) never touched; all servers and databases used were scratch ones (the throwaway PostgreSQL 15.18 container, now stopped, plus clone databases that were dropped); every edited file was backed up first.
