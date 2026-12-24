# M4.2.1 Backup security: credential exposure review and handling

Date: 2026-11-19. Scope: the PostgreSQL backup tooling and where the database password (and, found on the way, the JWT secret) can leak. Only a scratch cluster (`localhost:55432`, created for this milestone) was used for every run. No production database was contacted, no production credential was changed.

## 1. What was inspected
| Item | How |
|---|---|
| The original `scripts/backup-postgres.js` | The pre-M4.2 file survives only inside `D:\vsNG1\vansales-client-demo-20260729.zip` (17 lines). Extracted and run. |
| The current script (M4.2 rewrite + M4.2.1 hardening) | Read and run. |
| Logs, generated files, documents, backups | A scan of every file under `D:\vsNG1` (1,713 files: all server / Metro / Gradle / emulator logs, dumps, dump manifests, documentation, the backups folder) for the literal values of every password/secret in `project/.env` (raw and URL-encoded). Skipped: `node_modules`, `.next`, Android build output, the scratch PostgreSQL data directory, MinIO store. Output listed file names only, never the values. |
| Shell history | `PSReadLine\ConsoleHost_history.txt` (PowerShell) scanned. Git Bash / zsh history files do not exist on this machine. cmd.exe keeps no history file. History of terminals I cannot see (other users, other machines, IDE terminals that keep their own history) was **not** checked. |
| Zip archives | Entry names listed (only `.env.example` files are inside). Compressed content cannot be searched by a raw byte scan, so absence of the password inside the zips is established by file name only. |

## 2. Findings
| # | Finding | Evidence | Status |
|---|---|---|---|
| F1 | **The original script put the full connection URL, including the password, on the `pg_dump` command line.** Anyone who can list processes on the host (Task Manager "command line" column, `wmic`, `Get-CimInstance Win32_Process`, `ps`) sees it for the duration of the dump. Process lists are also captured by some monitoring and crash tools. | Original script run under an argument-capturing hook against the scratch cluster: the argument list handed to `pg_dump` contained the password (1 match). Source line: `spawnSync('pg_dump', [..., databaseUrl])`. | **Confirmed exposure channel. Fixed in M4.2** (PGPASSWORD environment variable, no URL in arguments). |
| F2 | The original script also failed on every normal Prisma URL (`?schema=public&pgbouncer=true&connection_limit=...` is not valid libpq syntax). Operators were therefore likely to retry with hand-edited URLs typed on the command line. | Reproduced in M4.2. | Fixed in M4.2 (Prisma-only parameters removed). |
| F3 | `DATA_OPERATIONS.md` told operators to run `DATABASE_URL="..." npm run db:backup`, which writes the password into shell history. | Document text. | **Fixed in M4.2.1** (document now prescribes a secret file / secret store, never an inline URL). No hit was found in the PowerShell history file that exists on this machine. |
| F4 | The database password in `project/.env` is also present in `backups\baseline-20261106\project-src.tar`, a full copy of the project made by an earlier milestone, which includes `.env`. | Byte scan hit. The same tar also holds the JWT secret. | **Confirmed at-rest copy of the password outside `.env`.** Not deleted (it is a backup I did not create in this milestone). Restrict access or delete it after you decide. The backups I created in M4.2.1 deliberately exclude `.env`. |
| F5 | No password was found in: any server/Metro/Gradle/emulator log, any dump or dump manifest (`*.dump`, `*.dump.json`), any `.md` document, the PowerShell history. | Scan result (only `.env` and the baseline tar matched for the DB password). | No action. |
| F6 | **The JWT signing secret was hard-coded as a fallback in three test files and one scratch script** (`middleware-jwt.test.js`, `soft-delete.test.js`, `storage.test.js`, `scratch/test_edge_jwt.js`), and the value equals the one in `.env`. It is also inside every backup tar of those files. In addition, part of that line was printed in this session's tool output while I was investigating. | Byte scan hit; source grep. | **Source fixed in M4.2.1**: tests now use a random per-process secret (`server/test-env.js`) and no secret literal remains in source. **The value must be treated as exposed** (see section 4). |
| F7 | The current script passes the password through `PGPASSWORD`. Environment variables of a process are readable only by the same user or an administrator, which is the accepted floor for `pg_dump`, but they are inherited by child processes and appear in some crash dumps. | By design. | Accepted risk; the stronger option (a `.pgpass` / `PGPASSFILE` with mode 0600) is documented below. |

## 3. Credential handling now
`scripts/backup-postgres.js` (changes in M4.2 and M4.2.1):
- The password never appears in the `pg_dump` argument list; it is passed as `PGPASSWORD`. **Automated test** (`server/m421.test.js`, "backup script: the database password never reaches ...") runs the real script against the isolated test database with an argument-capturing hook and asserts: password absent from the arguments, no `postgres://` URL in the arguments, password absent from stdout/stderr and from the manifest.
- Dump and manifest are written with mode `0600` (effective on POSIX; on Windows rely on the ACL of the backup folder).
- The script prints the file name, size and SHA-256 only, never the URL.
- Prisma-only URL parameters are stripped (libpq compatibility); `sslmode` is honoured.

Operating rules:
1. Never type a connection string with a password on a command line or into a ticket/chat. Do not write `DATABASE_URL="..." npm run db:backup`.
2. Preferred: a PostgreSQL password file. Windows `%APPDATA%\postgresql\pgpass.conf`, Linux `~/.pgpass` (mode 0600), line `host:port:database:user:password`, then set only `DATABASE_URL=postgresql://backup_user@host:5432/vansales` (no password in the URL; `PGPASSFILE` may point elsewhere). The script then leaves `PGPASSWORD` empty and libpq reads the file. For scheduled jobs use the secret store of the scheduler or the host.
3. Use a dedicated `backup_user` role with `pg_read_all_data` only; it is the credential that backups exercise, so it is the one that can be rotated independently of the application role.
4. Store dumps outside the project tree on encrypted storage; never put `.env` into a backup that is not itself encrypted (this is what happened with the baseline tar).
5. After any suspected exposure, rotate (section 4) and check `pg_stat_activity` / the PostgreSQL log for unknown client addresses.

## 4. Credential rotation requirement (needs your approval; nothing was rotated)
| Credential | Rotate? | Why | Effect of rotating |
|---|---|---|---|
| PostgreSQL password of the role in `project/.env` (`vansales`) | **Yes, if this password is, or will be, used by any non-local database.** The exposure channels are real (F1, F4). For a purely local developer database the practical risk is low, but the value has existed in plaintext in several places. I cannot tell from here whether the same password protects a real environment. | Confirmed exposure channels F1 and F4. | Update `.env` / secret store, `docker-compose` `POSTGRES_PASSWORD`, PgBouncer userlist, restart the API; no data change. |
| `JWT_SECRET` | **Yes** before any pilot: replace the development value with a fresh 32+ byte random secret held in the secret store. | F6: the value was committed in test sources and backups and was partly shown in this session. | All issued tokens become invalid; every user (and every phone) must sign in again, which the app now handles with the "sign-in required" flow without losing queued work. |
| Android test keystore (`secrets-m41\m41-test-release.jks`) | Not applicable to production: it is a test key; a production upload key has not been created. | | |
| Production keys / credentials | Not touched. | | |

## 5. Backup and restore test repeated (isolated scratch databases)
| Step | Result |
|---|---|
| Source | Scratch database `vansales_m421_emu` on the scratch cluster (88 tables, 81 rows after the emulator session: 3 orders, ledger rows, 6 users, 3 customers, ...). |
| Backup with `scripts/backup-postgres.js` using a URL that carries Prisma parameters | OK, 238,500 bytes, SHA-256 recorded in the manifest. |
| Argument/password check on that same backup | Password not in arguments, output or manifest (automated test + manual hook run). |
| Restore with `scripts/restore-postgres.js ... --create --source-url=...` into `vansales_m421_restore_test` | Checksum verified, restore 1.7 s, **88/88 tables identical row counts, 18/18 migrations identical, 48/48 foreign keys (includes the new reconciliation FK), 313/313 indexes, 5 sequences restored**. |
| Refusal test | Target named `vansales_prod` refused ("does not look like an isolated restore target"). |
| Password-file mode | Backup with a passwordless URL and `PGPASSFILE` pointing to a one-line password file: OK (manual run). |
| Not tested | Production-size data, off-site/encrypted storage, WAL/PITR, a password file inside a real scheduled job. |
