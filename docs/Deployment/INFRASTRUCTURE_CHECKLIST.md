# Infrastructure Checklist

| Item | Requirement | Done |
|------|-------------|------|
| PostgreSQL | Managed or HA; backups enabled | ☐ |
| PgBouncer | Used when matching Docker/prod pattern; `DATABASE_URL` correct | ☐ |
| API hosts | CPU/RAM sized for sync bursts; private uploads volume durable | ☐ |
| Web hosts | Next standalone or equivalent | ☐ |
| TLS | Certificates valid; HTTPS only public | ☐ |
| Reverse proxy | Routes `/api` to API; web to Next | ☐ |
| CORS | Explicit origins | ☐ |
| Object/files | `private_uploads/` not web-public | ☐ |
| DNS | API + web hostnames documented | ☐ |
| Time sync | NTP; Dubai business TZ respected in prints where configured | ☐ |
| Monitoring | Uptime on `/health`, `/ready` | ☐ |
| Log retention | Per org policy | ☐ |
| Sentry | Projects for web + mobile | ☐ |
| EAS / Apple / Google | Accounts + signing | ☐ |
| Network | Mobile clients can reach API on cellular | ☐ |

### Non-blocking follow-up (from GO_LIVE_CHECKLIST)

- Docker `healthcheck` for `backend` and `webapp` services  
