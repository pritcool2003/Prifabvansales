# Pilot Rollout Plan

**Entry:** UAT acceptance signed (`docs/UAT/ACCEPTANCE_CRITERIA.md`)  
**Exit:** Criteria below met → Production Go/No-Go  

---

## Rollout plan

| Wave | Audience | Duration | Build |
|------|----------|----------|-------|
| Pilot-0 | Internal Ops + 1 supervisor | 2–3 days | preview APK |
| Pilot-1 | 3–5 sales executives, 1 route set | 1–2 weeks | preview APK |
| Pilot-2 (optional) | Expand to ≤15 executives | 1 week | same or patch |

Back-office UAT URL may become Pilot URL with production-like sizing.

## Success criteria

- ≥95% days: executives complete Day Start → orders → Day End without Critical blockers  
- Offline orders sync with **0 duplicate** incidents (or all explained)  
- Settlement submissions succeed or safely queue  
- Sync Issues remain manageable (no unexplained backlog growth)  
- No open Critical security defects  
- Sentry noise triageable; crash-free sessions acceptable to PO  

## Exit criteria (to Production consideration)

- [ ] Pilot success criteria met for agreed window  
- [ ] Known Issues Register reviewed; Critical/High empty or waived  
- [ ] Performance medians recorded  
- [ ] Backup restore drill completed  
- [ ] Security checklist signed  
- [ ] Support L1/L2 trained with UserGuides  

## Known Issues Register (seed from RC1)

| ID | Severity | Issue | Workaround | Owner | Target |
|----|----------|-------|------------|-------|--------|
| M1 | Medium | No offline login | Login while online first | PO | Future |
| M2 | Medium | Soft-delete cache lag | Full re-sync / reset | Eng | Future |
| M3 | Medium | Sentry off without DSN | Set DSN before Pilot-1 | Ops | Pilot-0 |
| H3 | High | Device UAT incomplete at RC1 | Complete field package | QA | Pilot-0 |

## Risk register

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| Bluetooth print unreliable | Med | Med | PDF/share fallback; waiver |
| Sync conflicts under dual device | Low | High | One device per salesman policy |
| Bad DocumentSeries cutover | Low | High | Dry-run/apply window |
| Battery drain from GPS | Med | Med | Monitor field battery script |
| Store listing overclaim | Med | Med | Honest copy review |

## Rollback plan

1. Halt APK distribution; instruct prior APK if needed.  
2. Freeze BO config changes.  
3. API/web rollback per release strategy if server regression.  
4. Preserve DB backups; do not “fix forward” data without eng.  

## Daily monitoring checklist (Pilot)

- [ ] `/health` `/ready`  
- [ ] Sentry new issues  
- [ ] Sync Issues count  
- [ ] Pilot chat: blockers  
- [ ] One smoke order path  

## Weekly review template

| Topic | Notes |
|-------|-------|
| Orders created / synced | |
| Settlements | |
| Top defects | |
| Printer/GPS/camera findings | |
| Performance notes | |
| Go/No-Go trend | Continue / Extend / Abort |
