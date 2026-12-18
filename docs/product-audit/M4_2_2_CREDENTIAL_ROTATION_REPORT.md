# M4.2.2 Credential rotation report

Date: 2026-11-19. No secret value appears in this report, in any command line, or in any log written during this work. Fingerprints are not given for the new secret. File-level backups before changes: `D:\vsNG1\backups\m422-20261119-163359\config-docs-before-m422.tar` (documents and configuration files only, no `.env`); the previous `.env` is preserved encrypted (section A.7).

## A. JWT_SECRET (approved) - ROTATED

### A.1 New secret
Generated with the operating-system cryptographic random generator: **48 random bytes** (base64, 64 characters; the server requires at least 32 characters). It was generated inside one PowerShell process and written straight into the secret store; it was never echoed, never passed as an argument and never written to a log.

### A.2 Secret store (what "approved secret store" means here)
No secret manager exists in this project and none had been named. I used the only mechanism available on this machine that is outside the repository and not readable by other accounts: **Windows DPAPI files under `%USERPROFILE%\.vansales-secrets\`** (`JWT_SECRET.dpapi`). The folder has an ACL granting only the owning user; DPAPI binds the content to this Windows user on this machine, so copying the file elsewhere does not expose the value. Consequences you should decide on: it is a single-machine, single-user store, so the future production host and CI need their own secret store (a cloud secret manager or the host's secret facility); and recovery of the value requires this Windows account. **If you designate a different "approved" store, tell me and I will move it; the value can be re-generated at any time (all sessions simply end).**

### A.3 Where the old JWT_SECRET was used (complete inventory)
| Location | Held the secret? | Action |
|---|---|---|
| `project\.env` (read by the API through Prisma's `.env` loading, and by Next.js, whose `middleware.ts` verifies the cookie token with `process.env.JWT_SECRET`) | **Yes (only live copy)** | Value removed; a comment points to the store. Previous file kept encrypted (A.7). |
| `server\index.js` (signs and verifies access/refresh tokens), `middleware.ts` (Next edge verification) | No (read `process.env.JWT_SECRET`) | none |
| `docker-compose.yml` (`JWT_SECRET: ${...:?is required}`), `.github/workflows/verify.yml`, `vercel.json`, `.env.example`, `DOCKER_SETUP.md`, other documents | **No** (checked by comparing contents with the old value: none contains it; they hold placeholders or references) | none |
| Test sources (3 tests + 1 scratch script) | Yes until M4.2.1 | already removed in M4.2.1 (tests generate a random per-process secret, `server/test-env.js`) |
| `backups\baseline-20261106\project-src.tar` and earlier tars of test files | Yes | tar handled in section B; the remaining tars hold only test files that carried the old value, which is now dead |
| Mobile app, emulator app | No (the phone holds tokens, not the secret) | tokens issued under the old secret are rejected (A.6) |
| Running services | None were running on the real configuration (the Docker stack is down, no API/Next process was running at the start). | n/a |
There is no other environment on this machine that used the secret. I cannot see other machines, a Vercel project, GitHub Actions secrets, or a production host; if any of them was ever configured with the old value, it must be updated there too (**open item**, see section E).

### A.4 Configuration changes made
1. `project\.env`: `JWT_SECRET=` line replaced by a comment (no value). The API and Next.js now **fail to start without the secret** (existing fail-fast check in `server/index.js`), which is intended.
2. New `scripts/with-secrets.ps1`: loads every `<NAME>.dpapi` from the store into the child process environment only (variables already set win), prints nothing. Start services with it:
   `powershell -File scripts\with-secrets.ps1 node server/index.js` (or `npm run dev`).
3. Test environment: **authentication behaviour unchanged.** Server tests still use a random per-process secret from `server/test-env.js` (recorded in M4.2.1); they never read the store.
4. File permission note: I could not change the ACL of `project\.env` (Windows "Access is denied": the file's permissions are inherited from `D:\vsNG1` and my account lacks permission-change rights). It remains readable by every local user and writable by authenticated users. **Needs an elevated command from you** (given in section E).

### A.5 Controlled restart sequence used (scratch environment, real rotated secret)
Stop API -> start API with the new secret (loaded by `with-secrets.ps1`) -> readiness check -> clients re-authenticate. Next.js would be restarted after the API in the same way (it was not running). The only live API in this session was the scratch API on `localhost:3001` against a scratch database; no production service exists to restart.

### A.6 Verification (executed)
| Check | Result |
|---|---|
| Token issued before rotation (login on the old secret) | session endpoint: **200** before, **401 after** rotation |
| Refresh token issued before rotation | **401** after rotation |
| New login | 200; session endpoint with the new token 200 |
| Refresh with the new refresh token | 200 |
| Logout | 200; the refresh token is revoked afterwards (refresh answers 401). **Note:** the already-issued *access* token keeps working until it expires (15 min): this is how the existing stateless design works; it was not changed. |
| No token | 401 |
| Mobile app (emulator, signed-in session from before the rotation) | Returned to the sign-in screen with "Your session has expired. Sign in again to continue. Work saved on this device is kept and will sync after you sign in." |
| **Cold start** of the app with a token that the server now rejects | **Defect found**: plain sign-in screen without the message. **Fixed** (`AuthContext.tsx`, one line), APK rebuilt, re-tested: the message now appears on a cold start too. Tokens were first obtained on a temporary throw-away secret, then the API was switched to the real rotated secret while the app was closed. |
| Pending mobile order created offline before the rotation (`SO` for 13.65) | Stayed in the Sync Center as Pending through the rotation and the expiry screen; after signing in again it **synchronised** (server order `SO-25-00004`, total 13.65). A second, older conflict item also stayed on the device untouched. |
| Retry behaviour | The server saw a handful of 401s at the moment of expiry (2 refresh attempts each), then nothing further. |
| Automated | `server/m421.test.js` 15/15; mobile typecheck clean; web typecheck clean. |
Not tested: Next.js web UI login after rotation (Next was not started); natural expiry of the 15-minute access token with a valid refresh token; behaviour on a physical device.

### A.7 Recoverability of the previous configuration
The previous `.env` (it still holds the database password) is preserved **encrypted** as `%USERPROFILE%\.vansales-secrets\archive\dotenv-before-m422.dpapi` (DPAPI, this user only). The old JWT secret needs no recovery: it is intentionally dead.

## B. PostgreSQL password (conditional) - NOT ROTATED, finding reported
The instruction was to rotate only if the password is shared with a real environment. Findings:
| Question | Finding |
|---|---|
| Where does the exposed password exist? | `project\.env` only (`DATABASE_URL`, `DIRECT_URL`, `POSTGRES_PASSWORD`, `BACKEND_*`), plus the old baseline tar (removed, section C). It is **not** in `docker-compose.yml`, the GitHub workflow, `DOCKER_SETUP.md`, `.env.example`, any log, dump, manifest or document (the workflow and documents carry *different* placeholder passwords; compared by content). |
| Which environments does it serve? | The local **Docker Compose stack** defined in this project: PostgreSQL 15 container (published on port 5433), PgBouncer container (6432), API and web containers. `.env` points at `localhost:5433` and `localhost:6432`. |
| Is that stack running? | **No.** Docker's engine is not running, and ports 5433/6432/3001/3000 are closed. |
| Does the password work on the PostgreSQL that *is* running? | A PostgreSQL 18 service listens on port 5432. I made **one read-only connection attempt** (session forced read-only) with this role and password: **authentication failed**. So it does not open that cluster. |
| API services, PgBouncer, backup jobs, scheduled tasks | API and PgBouncer: only inside the stopped Compose stack. Backup jobs: none scheduled (backups are manual runs of `scripts/backup-postgres.js`). Scheduled tasks: none found for this project. |
| Shared with production? | **No evidence of it**: no production host name, no managed-database URL and no deployment ever existed in the repository or in M4.2 (nothing was deployed). I cannot prove a negative outside this machine: **if you ever reused this password anywhere else, tell me and treat it as shared**. |
Conclusion: strictly local, not reused as far as can be verified, stack stopped -> **no rotation performed**. The exposure channels (the old script, the old tar) are closed. The password is still readable by other local Windows users through `.env` until the ACL is tightened (section E). 
**Rotation plan, ready if you decide to rotate or if the stack is ever exposed beyond localhost** (the Compose file publishes the database and PgBouncer ports on all interfaces, so the stack should not run on an untrusted network with this password):
1. Take a verified backup (`scripts/backup-postgres.js`) and restore-test it (`scripts/restore-postgres.js`).
2. Stop the API and web containers; keep PostgreSQL up.
3. `ALTER ROLE vansales PASSWORD '<new>'` through a psql session whose input is a file/stdin (never an argument); update the PgBouncer userlist/auth file and the DPAPI store; update `.env` placeholders.
4. Start PgBouncer, then the API; verify login, an order, and a backup run.
5. **Rollback:** `ALTER ROLE vansales PASSWORD '<old>'` using the archived previous `.env` (`dotenv-before-m422.dpapi`), restore the PgBouncer file, restart; if the database is damaged, restore the step-1 backup into a new database.
Rotating a Docker-initialised role's password changes it in the database only; `POSTGRES_PASSWORD` in the Compose file only matters at first initialisation.

## C. Old backup containing `.env` - handled
| Step | Result |
|---|---|
| Location and permissions | `D:\vsNG1\backups\baseline-20261106\project-src.tar`, 5,560,320 bytes. Permissions were inherited from `D:\vsNG1`: Administrators and SYSTEM full control, **Authenticated Users modify, Users read** (any local account could read the credentials). |
| What it contained | 973 entries: the project source at baseline (no `node_modules`), including `project/.env` (database password, old JWT secret), `project/mobile-app/.env` (a development API URL only) and the public Android `debug.keystore`. No private signing key. |
| Other clean recovery copy? | None for the baseline source: later tars contain subsets only. So I created one. |
| Clean copy | `project-src-sanitized.tar` in the same folder: **971 entries = the original minus the two `.env` files**, verified by extracting both and comparing every file (no difference except the two `.env`). |
| Encrypted preservation of the original | The complete original was DPAPI-encrypted to `%USERPROFILE%\.vansales-secrets\archive\project-src-baseline-20261106.tar.dpapi` (+ `.sha256`), and a decrypt round trip reproduced the identical SHA-256 (`6C7540DA...A9635`). |
| Removal | Only after both checks, the exposed plaintext `project-src.tar` was **deleted** (ordinary file deletion, not a secure wipe: on an SSD overwriting cannot be guaranteed; the old JWT secret in it is dead and the database password is covered by section B). |
| New backup procedures exclude secrets | New `scripts/backup-source.js`: excludes `.env` and variants (keeps `.env.example`), keystores/certificates/private keys, `keystore.properties`, `*.dpapi`, `private_uploads`, `node_modules`, builds; then verifies the archive by entry names **and** by searching all content for every password/secret/token/key value found in the local `.env`, deleting the archive if anything matches. Run result on this project: 1,060 entries, only `.env.example` matched ".env", name check passed, content check passed. Not tested: a negative test with a planted secret (the tar excludes would stop most plants before the checks run). The M4.2.1 and M4.2.2 file backups were made with the same exclusions. The database backup script never touches `.env` (it writes only dumps and manifests). |
| Other copies of the old secrets | `backups\...` tars of M2-M4.2.1 hold only test files, which carried the old JWT value (now dead). Nothing else contains the database password (scan in M4.2.1). |

## D. What was changed
`project\.env` (JWT value removed, comment added); new secret store folder and files outside the repository; `scripts/with-secrets.ps1`, `scripts/backup-source.js`, `scripts/inspect-reconciliation-orphans.js` (new); `mobile-app/src/contexts/AuthContext.tsx` (cold-start expiry message); the baseline backup folder (plaintext tar replaced by the sanitized one); `DATA_OPERATIONS.md`. A scratch emulator build was rebuilt for the re-test (test key, insecure scratch URL, not distributable; the temporary cleartext overlay was removed again).

## E. Open items and next approvals
1. **Elevated permission fix** (needs you, I have no rights): run in an Administrator PowerShell
   `icacls D:\vsNG1\project\.env /inheritance:r /grant:r "%USERNAME%:F" "SYSTEM:F" "Administrators:F"`
2. Update the old `JWT_SECRET` anywhere else it might have been configured (Vercel project, GitHub Actions secrets, a production host): none is visible from here.
3. Decide whether DPAPI is acceptable as the secret store for now, and name the production secret manager.
4. Database password: confirm it was never reused elsewhere; if it was, or if the Compose stack will be exposed beyond localhost, approve the rotation plan in section B.
