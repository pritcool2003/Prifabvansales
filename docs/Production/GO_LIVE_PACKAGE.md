# Production Go-Live Package

Use with `GO_LIVE_CHECKLIST.md`. This document adds meeting and launch-day structure.

---

## Production Go-Live Checklist

- [ ] Pilot exit criteria met  
- [ ] Tag `vX.Y.Z` created  
- [ ] Release notes published  
- [ ] Infrastructure checklist complete  
- [ ] Security checklist signed  
- [ ] Backup verified same day  
- [ ] Migrations + DocumentSeries plan timed  
- [ ] Mobile production AAB/IPA ready (if store) or enterprise distribution  
- [ ] Support roster on-call  
- [ ] Rollback owner named  

## Go/No-Go meeting checklist

| Question | Yes/No |
|----------|--------|
| Critical defects open? | |
| High defects waived with risk acceptance? | |
| `/ready` stable last 48h? | |
| Backup restore proven? | |
| Sentry live? | |
| Mobile HTTPS preflight pass? | |
| Training complete? | |
| Comms to field ready? | |

**Decision:** GO / NO-GO / DEFER  
**Attendees signatures:** Eng / Ops / PO / Support  

## Launch day checklist

| Time | Action |
|------|--------|
| T-2h | Freeze merges; confirm tag |
| T-1h | Final backup |
| T-0 | Migrate; DocumentSeries apply; deploy API; verify health/ready |
| T+15m | Deploy web; verify login |
| T+30m | Enable mobile distribution / store rollout % |
| T+1h | Smoke: login, order, print preview, settlement path |
| T+2h | Monitor Sentry + Sync Issues |
| EOD | Launch report |

## Post deployment validation

- [ ] Admin login  
- [ ] Salesman mobile login + sync  
- [ ] One controlled transaction  
- [ ] File upload auth path  
- [ ] Runtime-config endpoint  
- [ ] Settlements / Sync Issues pages  

## Post launch monitoring (72h)

Hourly day 1: health, Sentry, sync backlog, support tickets.  
Daily day 2–3: defect triage, performance complaints.

## Support checklist

- [ ] L1 script from FAQ + Troubleshooting  
- [ ] Known Issues shared  
- [ ] Escalation matrix posted  

## Incident management procedure

1. Detect (alert, user, Sentry).  
2. Triage severity (Critical/High/…).  
3. Communicate status channel.  
4. Mitigate (rollback, feature flag, config).  
5. Preserve evidence (`X-Request-Id`, Sentry ID).  
6. Resolve + postmortem within 5 business days for Critical.  

Financial data incidents escalate immediately to Eng + PO.
