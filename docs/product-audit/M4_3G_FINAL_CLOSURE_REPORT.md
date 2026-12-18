# M4.3G Final numbering and migration closure report

Date: 2026-11-19. Read-only closure audit of M4.3 plus focused smoke tests on disposable PostgreSQL 15.18 copies. **Recommendation (section 6): M4.4 can begin**, with the production-gating items below kept on the list. No source file changed in this milestone (the only new file is a test file); no Git, no production access, no migration or schema change; `vansales` business data untouched; the reconciliation FK was not validated and the schema drift was not repaired.

## 1. Local development database `vansales` (read-only verification)
| Check | Result |
|---|---|
| Target | Docker `vansales-db` (`postgres:15-alpine`, healthy), PostgreSQL 15.18, database `vansales`, port 5433, system identifier 7668999167304208418 |
| Migrations | **18 of 18 finished**, 0 rolled back |
| Document series | **all 11 exist**: SO next 3, EXP 1, PO 1, SET 2, APR 1, SI 1, RC 1, CN 1, DN 1, **ST** (`ST-`, padding 5, next 1), **CUST** (`CUST-`, padding 4, next 1); no duplicate `(type, branch, active)` |
| `ST` / `CUST` | exactly **one active MAIN series each** (total one row each) |
| Unchanged since M4.3F | row-level comparison of **all 88 tables** against the snapshot taken just before the M4.3F apply: the only difference is the 2 added series rows (the 9 older series are byte-identical); all 11 series equal the values left by M4.3F |
| Business records | customers 0, van transfers 0, users 9, audit rows 24, orders 0, reconciliations 1 and settlements 1 (the tagged test records of M4.2.3), GRNs 0, load requests 0, opening balances 0, returns 0; 0 outside sessions; FK still `NOT VALID` |
| Test records created in `vansales` in this milestone | **none** |

## 2. Smoke tests on disposable restored copies of `vansales`
Method: a read-only dump of `vansales` (server's own `pg_dump` 15, SHA-256 `47fdcc10...e42526`, kept in `D:\vsNG1\backups\m43g-20261119`) restored twice into the scratch PostgreSQL (`m43g_restore1`, `m43g_restore2`), both verified equal to `vansales` (18 migrations, 11 series, ST/CUST next 1, 0 customers, 0 transfers, 88 tables). The real API ran against the copies (`node index.js` from `server/`). Both copies were dropped afterwards.
**Exact first numbers on a pristine copy (`m43g_restore2`):**
| Call | Result |
|---|---|
| `POST /api/customers` (no code supplied) | HTTP 201, **`CUST-0001`** |
| `GET /api/customers/generate-code` | HTTP 200, `CUST-0002` (the route is reachable, not captured by `/:id`) |
| `POST /api/customers` (no code) | HTTP 201, `CUST-0003` |
| `POST /api/van-transfers` A to B, 3 units / 1 unit | HTTP 201, **`ST-00001`**, `ST-00002` |
| `PUT .../approve`, `PUT .../complete` | HTTP 200, 200; van stock A 10 to 7, B 0 to 3 |
| `PUT .../complete` replay | HTTP 409 "Only APPROVED transfers can be completed (status: COMPLETED)" |
| Uniqueness | customer codes and transfer numbers all unique; series afterwards CUST next 4, ST next 3 |
**Focused test file `server/numbering-closure.test.js` (10 tests), run directly against the other restored copy: 10 of 10 pass.** It covers: generate-code reachability and consecutive reservation; customer creation without a code and 20 simultaneous creations (unique consecutive codes); rollback (a failed create reserves nothing); duplicate-request behaviour; 20 simultaneous van transfers (unique consecutive `ST` numbers, one item each, no stock moved at creation); rejected requests consume no number; rollback under concurrency with an injected failure (10 committed, consecutive, no orphan lines, counter +10 only); the lifecycle (approve once, 5 simultaneous completes execute once, stock moves once, early completion and replays refused); and a **route-shadowing guard** that walks every route of the live app (about 300+ routes, mounted routers with their prefixes) and fails if an earlier `:param` route shadows a later literal route of the same method. Proof that the guard works: against the pre-M4.3F `index.js` (route order restored from the backup) the guard and the generate-code test **fail** (8 of 10 pass); with the current file all 10 pass and **no route in the live app is shadowed**.
Cleanup: restored copies dropped; the file creates its data only in its own scratch database; nothing was written to `vansales`.

## 3. Unresolved M4.3 findings (nothing is silently marked resolved)
"Blocks M4.4" means: must be fixed before starting the next development milestone. "Blocks production" means: must be resolved or consciously accepted before any production release.
| # | Finding | Classification | Blocks M4.4 | Blocks production | Status and reasoning |
|---|---|---|---|---|---|
| 1 | Non-transactional number reservations: `PO` (route, root client), `EXP` (sync, root client), `CUST` via `GET /generate-code` (reserves by design), `RT` (returns). Customer creation itself reserves inside its transaction (verified) | **Known limitation**; wrapping in transactions is a **deferred improvement** | No | No, unless a gap-free rule is required for those documents | A failure after reservation leaves a gap, never a duplicate (tested for RT in M4.3F; PO/EXP not separately tested) |
| 2 | Accepted return-number gap behaviour (`RET-` reserved outside the return's transaction) | **Known limitation (accepted decision, M4.3F)** | No | No | Internal reference, not a statutory sequence; credit notes use `CN`, reserved in-transaction. Revisit only if policy demands gap-free |
| 3 | One unexplained failure in the 30 affected-file runs of M4.3F (run 6 of the first loop, coinciding with a 39 s stall) | **Known limitation: OPEN, cause not found** | No | No, but unresolved | Since then 20 of 20 affected runs, 5 of 5 full runs (M4.3F), and in this milestone 10 of 10 focused runs and 5 of 5 full runs all passed. Diagnostics were added to the relevant assertions; if it recurs, the failure message will name the cause. I do not claim it is fixed |
| 4a | Docker base image **Node 18** (end of life since April 2025); development and tests run on Node 24 | **Blocker for production release** | No | **Yes** | Not changed (production configuration); the image builds and runs correctly on 18 |
| 4b | Image 577 MB; `typescript`, `nodemon`, `concurrently` are declared under `dependencies` so they ship; `ts-node` is present transitively; the Dockerfile comment saying ts-node is not installed is wrong | **Deferred improvement** | No | No (harmless: production never registers ts-node) | `devDependencies` hygiene and a corrected comment are a future cleanup |
| 5a | Not covered: OB `ALIGN` mode, multi-line and partial-receipt warehouse transfers, return approval/inspection/restock flows | **Known limitation (coverage gaps in core stock and finance flows)** | No (recommend scheduling early in M4.4) | Yes until covered, because they move stock and credit | Existing suites (m3, inventory, receivables) cover parts; no dedicated concurrency or end-to-end suite |
| 5b | Not covered: Docker Compose and PgBouncer | **Known limitation**, **blocker for production if the deployment uses PgBouncer** | No | **Yes if PgBouncer is used** | The repository's compose file and `.env` use PgBouncer (6432). New code relies on interactive transactions, `FOR UPDATE` and transaction-level advisory locks (these are compatible with transaction pooling, but it has not been tested) |
| 5c | Not covered: non-Windows hosts, linux/arm64 images | **Known limitation** | No | Yes for any non-Windows production host until run once | The Docker run was linux/amd64 only |
| 6a | Reconciliation-items FK is still `NOT VALID` | **Known limitation** | No | Decision needed | Enforced for every new or changed row; existing rows unchecked; **0 orphans today**; validating it worked on a rehearsal copy; needs your separate approval |
| 6b | Schema drift against `schema.prisma`: **84** missing foreign keys, 2 extra indexes, 1 extra column (`debit_notes.vat_breakdown_json`), 11 default/nullability differences (287-line diff, identical to M4.3B; **0 missing tables, columns or indexes**) | **Known limitation now; deferred improvement (a rehearsed, approved plan exists in `M4_2_MIGRATION_DRIFT_ASSESSMENT.md`)** | No | **Yes for database-level integrity claims** | The seed (`ST`, `CUST`) added no drift |

### New findings of this milestone
| # | Finding | Classification | Blocks M4.4 / production |
|---|---|---|---|
| A | A **manually supplied customer code that equals the next series number blocks automatic creation**: `POST /api/customers` without a code fails with HTTP 500 (unique `customer_code`), and because the reservation rolls back with the failed create the series stays blocked until an admin moves it (`PATCH /api/series/:id {next_no}`, tested). Not self-healing | **Known limitation**; skip-on-collision is a **deferred improvement** | No / No (document the runbook) |
| B | `POST /api/customers` and `POST /api/van-transfers` have **no idempotency key**: the same request twice creates two documents with two distinct numbers (tested; numbers are never duplicated). The sync retry-safe list also excludes customers and van transfers | **Known limitation**; **deferred improvement** | No / Decide for mobile offline use |
| C | A code from `generate-code` that is never used is a permanent gap | **Known limitation (by design)** | No / No |
| D | When a series is missing the remedy is in the server log only; the API answers a generic 500 | **Deferred improvement** | No / No |
| E | Route shadowing: **none in the live app** (guard added) | Verified, guarded | No / No |

### Carried over from earlier milestones (not touched here, still open)
`.env` file permissions (needs an elevated `icacls`), other places where the old JWT secret may be configured, demo accounts that use the seed script's documented default password (must not exist in production), physical-device testing of the mobile app, HTTPS API and Android signing key, production secret manager decision, backup/restore drills at production size.

## 4. Final regression
| Check | Result |
|---|---|
| Focused customer-code and van-transfer file, 10 consecutive runs (scratch template database) | **10 of 10 passed** (10 of 10 tests each) |
| Same file against a restored copy of `vansales` | **10 of 10 tests passed** |
| Complete isolated server suite, 5 consecutive runs | **5 of 5 green: 22 files, 184 of 184 tests each, 0 failures** (94 to 98 s) |
| Web typecheck / mobile typecheck / `tsc -p server/tsconfig.json` / `node --check server/index.js` | all pass (exit 0) |
| Failures recorded in this milestone | none in the final runs. During development: none of the new tests failed on the current code |

## 5. Files and artefacts
Created: `server/numbering-closure.test.js` (the only code change), this report. Updated: `DATA_OPERATIONS.md`, `DEVELOPMENT_CHANGELOG.md`, `TESTING_STRATEGY.md`. Backups: `D:\vsNG1\backups\m43g-20261119` (read-only dump of `vansales`). No existing source file was modified (hash of `server/index.js` equals its M4.3F value). Scratch PostgreSQL container stopped (kept); all test databases dropped; existing processes on ports 3000 (PID 31220) and 3001 (PID 30488) never touched.

## 6. Recommendation: can M4.4 begin?
**Yes.** All numbering and migration work of M4.3 is verified: `vansales` is at 18 of 18 migrations with all 11 series; first numbers and the full flows were proven on restored copies; the regression suite is green (184 tests, 5 of 5 runs). None of the open items blocks starting development. Conditions I recommend attaching to M4.4:
1. Keep the **production-gating list** visible (items 4a, 5a, 5b, 5c, 6b and the carried-over items) and do not claim production readiness before they are resolved or consciously accepted.
2. Schedule early: dedicated tests for return approval/inspection, partial-receipt transfers and OB `ALIGN`; a rehearsal against **PgBouncer** (the repository's own compose stack); a Node 20/22 base image.
3. Keep the standing rules (backups before edits, isolated databases, no Git, explicit approval for anything on `vansales`) and watch for any recurrence of the unexplained test failure.
4. Decide whether `customers` and `van transfers` need idempotency before offline mobile creation relies on them (finding B).
