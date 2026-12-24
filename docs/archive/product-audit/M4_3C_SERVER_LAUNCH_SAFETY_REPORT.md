# M4.3C Server launch safety: report

Date: 2026-11-19. **Result: the failure mode is permanently closed by two independent defences, proven by regression tests that fail on the old launcher and pass on the new one.** One unrelated, pre-existing flaky test (`m3`) was found and is documented, not fixed (section 8). Nothing touched `vansales` data, migrations, production configuration, or the processes on ports 3000 and 3001; no Git; M4.4 not started.

## 1. Investigation
### 1.1 Every supported backend launch method
| Launch | Command | Working directory | NODE_ENV | ts-node | Status |
|---|---|---|---|---|---|
| Development (canonical) | `npm run server` (runs `cd server && node index.js`; a `preserver` hook first runs `scripts/clean-server-build.js`) | `server/` | unset | yes | correct, now guarded |
| Development with reload | `npm run server:dev` (`cd server && nodemon index.js`) | `server/` | unset | yes | same working directory; **not started in this task** (NOT TESTED) |
| Web + API together | `npm run dev` (`concurrently "npm run server" "npm run client"`) | via `npm run server` | unset | yes | same; not started (NOT TESTED) |
| Production image | `Dockerfile.backend`: `npm run build:server` (`tsc -p server/tsconfig.json`, writes a `.js` beside every `.ts`), then `CMD ["node", "server/index.js"]`, `ENV NODE_ENV=production`, dev dependencies omitted (ts-node not installed); `docker-compose.yml` builds the same file with `NODE_ENV: production` | `/app` (the root) | production | **no** | unaffected by design |
| CI | `node --check server/index.js` (`verify.yml`, `release-gate.yml`) | root | | no | syntax only |
| **Unsafe, previously possible** | `node server/index.js` from the repository root in development (the `with-secrets.ps1` header comment even suggested it) | root | unset | yes | **was the failure case**; now safe (section 3) |
| Tests | `npm run test:server` / `node --test` | root | test | **not used** (services required directly) | unaffected |

### 1.2 Why the root configuration is selected (measured)
`server/index.js` registered ts-node with `compilerOptions` only. ts-node therefore searched for `tsconfig.json` **from the working directory**. Same registration call, measured from each directory:
| cwd | tsconfig chosen | target | allowJs | probe: `for...of` over a 2-entry Map / spread |
|---|---|---|---|---|
| repository root | `project/tsconfig.json` (Next.js) | **ES5** | **true** | **0 iterations / length 0** |
| `server/` | `project/server/tsconfig.json` | ES2022 | false | 2 / 2 |
The root config is for Next.js (`target: es5`, `allowJs: true`, no `downlevelIteration`). Its `exclude: ["server"]` does not help, because ts-node ignores `include`/`exclude` and compiles whatever is `require`d. With `allowJs: true` every server `.js` file went through the TypeScript ES5 emitter, where `for (const x of aMap)`, `[...aSet]` and `Array.from(map.values())`-style iteration silently yield nothing.

### 1.3 Exposure beyond reconciliation (task item 4)
A scan of the 80 non-test server JS files found **19 that create a Map/Set and iterate or spread it**, so every one of them was exposed to the same silent failure under the wrong configuration: `services/stockLedgerService.js` (18 iteration sites), `receivables.js` (14), `inventoryService.js` (14), `fulfillmentService.js` (12), `collectionService.js` (9), `orderService.js`, `returnService.js`, `openingBalanceService.js`, `backorderService.js`, `operationalReportService.js`, `compliancePrintService.js`, `noteLifecycleService.js`, `database.js`, `index.js`, `syncConflictService.js`, `routes/analytics.js`, `customerScope.js`, `settlementService.js`, `pdcService.js` (regex-based count, an upper bound). So the hazard was not limited to the two records that were noticed. Other compatibility facts: 47 server files use `??` or `?.` and the server TS files (16) type-check cleanly under the server's own config (`tsc --noEmit -p server/tsconfig.json`, exit 0); production and the tests never use ts-node.

## 2. Exact changes
Backups before editing: `D:\vsNG1\backups\m43c-20261119-210122` (index.js, package.json, with-secrets.ps1, both tsconfig files, the three documents).
| File | Change |
|---|---|
| `server/index.js` (+9 lines, nothing else) | `require('ts-node').register({ project: path.join(__dirname, 'tsconfig.json'), compilerOptions: {...unchanged...} })`, and its return value is kept in `tsNodeService`; right after the block: `require('./launchGuard').enforce(tsNodeService);` (before `reflect-metadata` and every other module) |
| `server/launchGuard.js` (new, 5.3 KB) | `enforce(service)` runs at startup. **Defence 2a:** if ts-node is active, the configuration file must be `server/tsconfig.json`, the effective `target` must be at least ES2015 and `allowJs` must be off (this checks the EFFECTIVE options, so an environment override cannot slip through). **Defence 2b:** a behavioural canary (Map `for...of` with destructuring, Set `for...of`, `map.entries()`, spread of `keys()` and of a Set, `Array.from(values())`) must give the right counts; it is loaded after the ts-node hook, so it runs through the same transpiler as the server code. On any problem it prints a clear `LAUNCH GUARD:` message and exits with code 1. On success it prints one line, e.g. `[launch-guard] ts-node project=server/tsconfig.json target=ES2022 allowJs=false; Map/Set iteration check passed (cwd=..., NODE_ENV=...)` |
| `server/launch-safety.test.js` (new) | 6 tests, section 4 |
| `scripts/with-secrets.ps1` | comment only: the example now says `npm run server` instead of `node server/index.js` |
Not changed: the root `tsconfig.json`, the Next.js configuration, `server/tsconfig.json`, `package.json`, the Dockerfile, any migration, any business data. Defence 1 (explicit `project`) makes the working directory irrelevant; defence 2 is independent of how a wrong configuration might arise in future (environment variables, a changed config, a different loader).
**Finding while testing (why defence 2 checks effective options):** an explicit `project` is not enough on its own. `TS_NODE_COMPILER_OPTIONS='{"target":"es5","allowJs":true}'` still overrides the options of the selected file and reproduces the zero-iteration bug. The guard catches it (section 5, mode C). `TS_NODE_PROJECT` is overridden by the explicit option (mode D).

## 3. Launch commands (documented in `DATA_OPERATIONS.md`)
| Purpose | Command |
|---|---|
| **Canonical development launch** | `npm run server` from the repository root (it runs `cd server && node index.js`) |
| Same, with the secrets from the DPAPI store | `powershell -File scripts\with-secrets.ps1 npm run server` |
| Dedicated test port | `$env:PORT="3199"; npm run server` (with explicit `DATABASE_URL`/`DIRECT_URL` for the database you mean to hit) |
| Production | `npm run build:server` then `NODE_ENV=production node server/index.js` (as the Docker image does) |
| Not supported | setting `TS_NODE_PROJECT` / `TS_NODE_COMPILER_OPTIONS` for the API (the guard refuses a wrong effective configuration) |
Starting `node server/index.js` from the repository root now **works correctly** (it no longer depends on the working directory) but `npm run server` remains the single documented command.

## 4. Regression tests (`server/launch-safety.test.js`, isolated database per file, real servers spawned)
| # | Test | Proves |
|---|---|---|
| 1 | guard unit test with fabricated ts-node services | refuses: root tsconfig path, ES5 target even from the right file, `allowJs`, no configuration file; accepts the real server configuration; no ts-node (production) is fine |
| 2 | canary test | the canary **fails when its own source is recompiled to ES5 (map `for...of` = 0, the exact original bug) and passes on ES2022 and in this process** |
| 3 | launch from the **repository root**, development | server starts; the guard line names `server/tsconfig.json`, ES2022, `allowJs=false`; **HTTP reconciliation with exactly two items stores exactly two items** (response 2, database 2, retrieval 2); **settlement creation preserves its items** (linked reconciliation 2 items, 2 settlement inventory lines, retrieved settlement 2 lines) |
| 4 | launch from **`server/`**, development (`npm run server` layout) | same assertions |
| 5 | **production mode** in the Docker layout (server tree copied to a temp directory, TS compiled beside the sources with `tsc`, `NODE_ENV=production`, no ts-node, `NODE_PATH` to the repo's modules) | server starts, guard reports "ts-node not used", same item assertions |
| 6 | wrong configuration forced through `TS_NODE_*` variables is **never silent** | either the items are still stored correctly, or the process exits non-zero with `LAUNCH GUARD` and a message naming `npm run server` (this run: the second branch) |
**Before/after proof.** The same file was run against a temporary copy of the pre-fix launcher (`M43C_SERVER_ENTRY=index.pre-m43c.js`, deleted afterwards):
| Test | Pre-fix launcher | Fixed launcher |
|---|---|---|
| 3 root launch | **FAIL: `ITEMS LOST: the database holds 0 item(s) for a reconciliation created with 2 (HTTP response carried 0)`** (the server also took about 38 s to become ready, recompiling everything to ES5) | PASS |
| 4 `server/` launch | items stored correctly; failed only on the missing guard line | PASS |
| 6 environment override | FAIL: items lost (0 of 2) | PASS (refused to start) |
| 5 production | not meaningful for "before" (production never used ts-node; my evidence filter also excluded the temporary file) | PASS |
| 1, 2 guard and canary | fail (module absent) | PASS |
Final state: **6 of 6 pass** (18 s), confirmed again on the restored tree after cleanup.

## 5. Guard output in each launch mode (real server, throwaway clone database)
| Mode | Result |
|---|---|
| A. development, cwd = repository root (`node server/index.js`) | up after 5.1 s; `[launch-guard] ts-node project=server/tsconfig.json target=ES2022 allowJs=false; Map/Set iteration check passed` |
| B. development, cwd = `server/` | up after 6.1 s; same line |
| C. root cwd + `TS_NODE_COMPILER_OPTIONS` forcing ES5/allowJs | **refused: exit code 1 after 2.8 s**: `LAUNCH GUARD: The compile target is older than ES2015 (ES5 breaks Map/Set iteration).` with the working directory, the tsconfig used, target ES5 and allowJs true, then "Start the API with the supported command ... npm run server" and "Do not set TS_NODE_PROJECT or TS_NODE_COMPILER_OPTIONS for the API." |
| D. root cwd + `TS_NODE_PROJECT` pointing at the root config | up; the explicit project wins (ES2022) |

## 6. Existing server test suites (isolated scratch databases: PostgreSQL 15.18 container, one database per file, never `vansales`)
- 15 files, **122 tests** (the previous 116 plus the 6 new ones).
- Four full runs after the change: **one fully green (122 of 122)**; the other three each failed **only `m3.test.js`** (21 of 21) with the identical signature `Unique constraint failed on (type, branch, active)` at `m3.test.js:42` colliding with `database.js:82`. The other 14 files passed in all four runs (101 of 101 in the failing runs).
- Web and mobile typechecks were not rerun (no TypeScript or web/mobile file changed); `tsc --noEmit -p server/tsconfig.json` passes; `node --check server/index.js` (the CI check) passes.

## 7. What was NOT tested
`npm run server:dev` (nodemon) and `npm run dev`; the real Docker image build (the production test reproduces its layout, but `docker build` itself was not run); the guard under Linux/macOS (Windows only); mobile and web UIs.

## 8. Unrelated pre-existing problem found: `m3.test.js` is intermittently red
**Not caused by this change; not fixed (outside the scope; core code).** `server/database.js` calls `initializeData()` from its constructor without awaiting it; it upserts the default document series (SO, SI, RC, CN, DN, EXP, PO, SET, APR). `m3.test.js`'s `before` hook upserts overlapping series (SO, CN, ST, RC, SI, SET) at the same moment. Prisma's upsert is a SELECT followed by an INSERT, so the two can collide on the unique key and the whole file then fails at once (21 of 21). Evidence it predates this work: with the **original** `index.js` restored and my new files moved out of the tree, `m3` alone failed **3 of 6** runs (the same rate as with my change, 3 of 6); `m3` never loads `index.js` or the guard (checked by search); `database.js` was not touched. The earlier M4.3A and M4.2.1 runs happened to pass. Suggested separate fix (needs approval): make the series seeding race-safe (catch Prisma `P2002` and retry, or `createMany({ skipDuplicates: true })`) and/or let tests await a readiness promise from `database.js`.

## 9. Boundaries kept
`vansales` untouched by this task (final check: 18 of 18 migrations finished, same record counts as after M4.2.3, 0 outside sessions, FK still NOT VALID); no migration applied, resolved or edited; no production configuration changed; no business data modified; no Git; ports 3000 (PID 31220) and 3001 (PID 30488) never touched; all servers started for tests used random ports and scratch databases and were stopped; the temporary pre-fix launcher copy and the throwaway clone database were removed; the scratch PostgreSQL container is stopped (not removed).

## 10. Recommendations
1. Approve the small, separate fix for the `m3` startup race (section 8) so that the server suite is reliably green.
2. Keep `npm run server` as the only documented launch; consider adding `NODE_ENV=production` smoke tests of the real Docker image to the release gate.
3. Consider removing `scripts/clean-server-build.js`'s deleting behaviour from the `preserver` hook or documenting it prominently (noted in M4.2.3; it deleted nothing here).
