# M4.4.3 browser harness hardening: tsconfig.json restoration

Date: 2026-11-20. A narrow follow-up to M4.4.3 (accepted). Application business logic, the specs, the seed, `env.js`, `playwright.config.js` and the server were not changed. No Git, no production, no real `vansales` database, no migration, no M4.4.4 work.

## 1. Problem and inspection
When the harness starts Next.js with `NEXT_DIST_DIR=.next-e2e`, Next.js adds `".next-e2e/types/**/*.ts"` to the `include` list of the root `tsconfig.json`. M4.4.3 reverted it by hand; the teardown did not. Observed in this task: in both hardened runs the file differed from its snapshot at teardown (the guard reported `restored`, not `unchanged`), i.e. Next does modify the file during every run; the only difference the guard accepts is that include entry.

## 2. Change
Backups before editing: `D:\vsNG1\backups\m443-hardening-20261120\before` (`playwright.config.js`, `tsconfig.json`, `global-setup.js`, `global-teardown.js`, `env.js`); the changed files after: `...\after`.
| File | Change |
|---|---|
| `e2e/harness/tsconfig-guard.js` (new) | `snapshot()` stores the exact bytes (base64 plus sha) in the temp folder (mode 0600) and **refuses to start** if the file already contains `.next-e2e/` entries. `restore()` runs last in teardown, after the Next.js process is killed: identical file -> `unchanged`; the only difference is the e2e include entry (compared on the parsed documents) -> original bytes written back and the sha verified; **any other difference -> the file is left untouched and the run fails** with the differing keys, the two shas and the location of the saved original |
| `e2e/harness/global-setup.js` | calls `snapshot()` first and logs the sha |
| `e2e/harness/global-teardown.js` | calls `restore()` as the final step, after every other cleanup has completed (so an unexpected difference still leaves the stack and database cleaned up), and logs the result |

## 3. Verification
| Check | Result |
|---|---|
| Guard behaviour on **temporary copies** (`guard-check.js`; the real file is only read and proven untouched) | 6 of 6: unchanged -> unchanged; Next-style change with reformatted JSON -> restored byte for byte; `compilerOptions` edited besides the Next entry -> throws "NOT restored" naming `compilerOptions`, file untouched, snapshot kept; extra non-e2e include entry -> throws, untouched; already polluted at start -> snapshot refuses; no snapshot -> no-op |
| Browser suite, two consecutive runs through the harness | **2 of 2**: exit 0, 8 passed, 0 failed/flaky/skipped (03:00-03:04) |
| Root `tsconfig.json` before/after each run and after both | `29CA81D6FB83A312` every time (before run 1 = after run 1 = after run 2); also byte-identical to the pre-task backup |
| Teardown kills only harness-started processes | a sentinel `node` process started by the check script was **still alive** after both runs; the harness kills only the PIDs it records when spawning the API and web processes; nothing listened on 3100/3101 afterwards |
| Teardown drops only its own database | two sentinel databases (`vansales_sentinel_keep` and `vansales_e2e_zzsentinel`, the latter matching the harness prefix) **survived** both runs, while the databases the harness created were gone (the post-run list contained only the sentinels). The check script dropped the sentinels itself |
| Leftovers | no snapshot file, no `.next-e2e` folder, no e2e entry in `tsconfig.json` |
| Web typecheck after the runs | exit 0 |
| Unchanged since the M4.4.3 freeze | `returns-credit-notes.spec.js` (`7001E511...`) and `seed.js` (`41A77DD4...`) match the frozen hashes; `playwright.config.js` and `env.js` match the backups |
## 4. Record of a flawed first check
The first verification pass produced blank tsconfig hashes: my script's helper was named `H`, which PowerShell resolves to the `Get-History` alias, so "unchanged=True" compared two empty strings and proved nothing. That pass (kept as `hardening-runs-FIRST-PASS-blank-hashes.txt`; also 2 runs, 8/8, guard reported `restored (sha 29ca81d6...)`) is **not** counted as evidence. The helper was renamed and both runs repeated; the table above is from the repeat (`hardening-runs.txt`, script `hardening2.ps1`).
## 5. Limitations
- The 10-run browser evidence of M4.4.3 was produced with the previous teardown. The specs are byte-identical; only setup/teardown lifecycle code changed, and it was exercised by 4 further 8/8 runs (2 counted).
- The guard protects `tsconfig.json` only; Next may also touch `next-env.d.ts` (not observed to change here).
- If a run is killed hard before teardown, the snapshot stays in the temp folder and the next start refuses a polluted `tsconfig.json` with a clear message instead of guessing.
## 6. M4.3 production-gating list (unchanged)
Node 18 EOL Docker base image; Compose/PgBouncer untested; non-Windows hosts and arm64 untested; reconciliation FK `NOT VALID`, 84 missing FKs and schema drift; one unexplained earlier test failure; carried over: `.env` permissions, old JWT secret elsewhere, demo accounts' default password, physical-device testing, HTTPS/signing, production secret manager, production-size backup drills. Known limitations: non-transactional PO/EXP/CUST-generator/RT reservations; non-idempotent customer and van-transfer creation; manual customer-code collision blocks automatic creation.
