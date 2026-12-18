# Operations Manual

For SRE / Ops handover. Framework details: `mobile-app/src/services/ops/OPS.md`.

---

## Backup strategy

| Asset | Method | Frequency | Retention |
|-------|--------|-----------|-----------|
| PostgreSQL | `npm run db:backup` / managed snapshots | Daily + pre-deploy | Per policy (≥14 days pilot) |
| Private uploads | Volume/object snapshot | Daily | Match DB |
| Secrets | Secure vault export procedure | On change | — |

Verify restore **before** Pilot exit.

## Restore procedure

1. Stop API writers (maintenance).  
2. Restore DB from chosen snapshot.  
3. Restore private uploads to matching point-in-time if possible.  
4. Confirm `prisma migrate status` compatible with app version.  
5. Start API; check `/ready`.  
6. Spot-check orders/invoices/settlements.  
7. Notify mobile users to sync; watch Sync Issues.  

## Disaster recovery

| Scenario | RTO guidance | RPO guidance | Action |
|----------|--------------|--------------|--------|
| API host loss | < 1h | ≈ backup interval | Redeploy image; same DB |
| DB failure | < 4h | Last verified backup | Restore + validate |
| Region loss | Per org DR | Per org DR | Failover runbook (customer-specific) |
| Bad release | < 30m | 0 if no migration | Rollback app revision |

## Health checks

| Endpoint | Meaning |
|----------|---------|
| `GET /health` | Process liveness |
| `GET /ready` | DB connectivity |
| Mobile ops health | Backend, DB, offline queue, sync engine presence, auth token (via OpsService) |

## Alert rules (minimum)

| Alert | Condition |
|-------|-----------|
| API down | `/health` fails 2 consecutive probes |
| DB not ready | `/ready` 503 for 2 min |
| Elevated 5xx | Error rate threshold at proxy |
| Sentry spike | New issue spike / fatal |
| Disk | Private uploads volume >80% |
| Sync backlog | Ops/BO Sync Issues growth (manual + future automation) |

## Support escalation matrix

| Level | Who | When |
|-------|-----|------|
| L1 | Service desk / field supervisor | Login, usage, printer pairing |
| L2 | App support engineer | Sync failures, device permissions, print framework |
| L3 | Engineering on-call | Data integrity, authz, settlement, crashes |
| L4 | Vendor / infra | DB/cloud/TLS |

Include: `X-Request-Id`, role, device, build, document numbers.

## Logging validation

- [ ] API request IDs correlatable  
- [ ] Mobile ops logger levels respect remote config  
- [ ] No secrets in logs  

## Weekly ops tasks

- Review Sentry  
- Review Sync Issues  
- Confirm backups succeeded  
- Patch CVEs as needed (change control)  
