# M4.2.1 Server test isolation: instructions and evidence

Date: 2026-11-19. Replaces the "run serially" workaround of M4.2.

## 1. Root cause (evidence, not assumption)
Test files in `server/*.test.js` run as separate processes. `node --test` starts several at once, and until now they all pointed at **one database**. Two files, `m3.test.js` and `m41.test.js`, both rewrite the single global system setting `inventory.allocation` (`allowSplit`, `allowPartial`, `autoAllocateOnApproval`, ...) and use the same warehouse/van tables, so one file changes the policy under the other file's feet.

| Experiment (scratch cluster `localhost:55432`, new database from the migrated template each time) | Result |
|---|---|
| `m3` + `m41` **concurrently, one shared database**, 3 runs | **Failed 3 of 3** (2, 1 and 1 failing tests of 28): "multi-warehouse: split fulfilment ...", and "partial fulfilment: the undelivered quantity becomes a back-order ...". The failing set differs between runs, which is what a race looks like. |
| Same two files, **one shared database, run serially**, 3 runs | **Passed 3 of 3** (28/28). Same code, same data: only the concurrency changed. |
| Whole suite concurrently on one shared database, 2 runs (earlier in the session) | Failed in both, in `m3` and `m41`, with different tests each time (including "two simultaneous requests for the same back-order ..."). |
| Whole suite, **one database per file, 4 files in parallel**, quiet machine, 4 runs (3 + the final run) | **116/116 passed in every run** (82-118 s). |
| Whole suite, one database per file, **serial**, 1 run | 116/116 (202 s while the emulator was running). |

So the three M4.1 failures are caused by the shared database and are removed by isolation. They were not product defects.

## 2. What was implemented: an isolated database per test file (`scripts/run-tests.js`)
- A template database `vansales_test_template` is built once with `prisma migrate deploy`. Every test file gets its own database cloned from that template (`CREATE DATABASE ... TEMPLATE`, about a second), runs against it, and the database is dropped afterwards. Files can therefore run in parallel without sharing a single row or system setting.
- Safety: the runner refuses port 5432 (the default cluster) unless `--allow-default-port` is given deliberately, refuses a non-local host, creates only databases whose names start with `vansales_t_`, and drops nothing else. It never uses your application database.
- Tests no longer carry a JWT secret: `server/test-env.js` generates a random per-process secret (see `M4_2_1_BACKUP_SECURITY.md`, finding F6).
- On any failure the **full** output of the failing file is written to `%TEMP%\vansales-test-logs` (or `--log-dir=<dir>`), and the path is printed.

## 3. How to run
One-time: a scratch PostgreSQL cluster (PostgreSQL 16+; 18 used here). It must be separate from the application database:
```
initdb -D D:\scratch-pg\data -U postgres --pwfile=<file holding a throw-away password> -A scram-sha-256 -E UTF8
pg_ctl -D D:\scratch-pg\data -o "-p 55432 -c listen_addresses=localhost" -l D:\scratch-pg\pg.log start
```
Then (PowerShell):
```
$env:TEST_ADMIN_URL = "postgresql://postgres:<password>@localhost:55432/postgres"
npm run test:server              # parallel, isolated database per file (default jobs = min(4, cores/2))
npm run test:server:serial       # same isolation, one file at a time
node scripts/run-tests.js --jobs=2 server/m3.test.js server/m41.test.js   # selected files
node scripts/run-tests.js --rebuild-template    # after adding a migration
node scripts/run-tests.js --keep                # keep the per-file databases for inspection (drop them yourself, names start vansales_t_)
```
Running a single file by hand needs its own database: clone the template and point `DATABASE_URL` and `DIRECT_URL` at it, then `node --test server/<file>.test.js`.
Do **not** run `node --test server/*.test.js` against one shared database: it is the configuration that fails (section 1).
Template cleanup warning: never delete databases with a pattern such as `vansales_t_%` in SQL `LIKE` (the underscore is a wildcard and matches `vansales_test_template`; the runner rebuilds the template automatically if that happens).

## 4. Residual limitation, shown by evidence: a saturated machine
With isolated databases but the host deliberately saturated (as many busy-loop processes as CPU cores, plus 4 parallel files), 3 full-suite runs failed with 2, 4 and 2 failing tests (only in `inventory.test.js` and `m3.test.js`); the same suite on a quiet machine passes. Full logs were captured for the last 2 of those runs (4 failing-file logs), and they show the cause for every failure: Prisma's **interactive-transaction time limit** (5 s default) expiring because the process was starved of CPU, for example `Transaction already closed: ... The timeout for this transaction was 5000 ms, however 15184 ms passed since the start of the transaction` (present in all four captured failing-file logs, 2 to 6 such lines per file). This is not cross-file interference (the databases are separate) and not a data defect; it is an overload symptom. It also means that on a production host so overloaded that a single stock transaction takes more than 5 s, requests would fail rather than corrupt data (the transaction rolls back). Mitigation: run with `--jobs=2` or `--serial` on a busy or small machine; do not run the suite while the emulator and a Gradle build are running. I did not raise the transaction timeout in the product code.
The earliest isolated runs of this milestone (while the Android emulator and API were running) had the same 1-4 failures; those logs were not captured at the time, so their cause is inferred from the later reproduction, not proven.

## 5. Status
| | Implemented | Automated-tested | Notes |
|---|---|---|---|
| Per-file isolated databases | Yes | The suite passes 116/116 in 4 quiet parallel runs and 1 serial run | CI wiring is not done (there is no CI configuration in this project) |
| Serial execution option | Yes (`--serial`) | Yes | |
| Behaviour under CPU starvation | Characterised | Reproduced in 3 deliberately loaded runs (plus 3 earlier un-captured runs) | Residual limitation above |
