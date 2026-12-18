# Enterprise Van Sales — Go-Live Checklist (UAT → Pilot → Prod)

Van Sales–specific gate list. Complements repo root `GO_LIVE_CHECKLIST.md` and `docs/Production/GO_LIVE_PACKAGE.md`.

---

## A. After UAT sign-off (enter Pilot)

- [ ] [SIGN_OFF_TEMPLATE.md](./SIGN_OFF_TEMPLATE.md) signed **Accepted**  
- [ ] Pilot users (3–5 SALESMAN) + supervisor named  
- [ ] HTTPS API + web stable 48h  
- [ ] Preview APK redistributed with pilot naming (`docs/Release/BUILD_AND_ARTIFACT_NAMING.md`)  
- [ ] Sentry DSN live (web + mobile) — verify one event  
- [ ] Known issues register updated (`docs/Pilot/PILOT_ROLLOUT_PLAN.md`)  
- [ ] Daily monitoring owner assigned  

## B. Pilot exit (before Production)

- [ ] Pilot success criteria met  
- [ ] No open Critical; High waived in writing  
- [ ] Performance timings recorded (`docs/Performance/PERFORMANCE_TEST_PLAN.md`)  
- [ ] Backup restore drill done  
- [ ] Security checklist signed (`docs/Security/PRODUCTION_SECURITY_CHECKLIST.md`)  
- [ ] Support L1 trained (Sales Executive + Troubleshooting guides)  

## C. Production cutover (Van Sales critical path)

- [ ] Tag `vX.Y.Z`  
- [ ] `npm run db:backup` verified  
- [ ] `npx prisma migrate deploy`  
- [ ] DocumentSeries `--dry-run` then `--apply` (root GO_LIVE_CHECKLIST — mandatory)  
- [ ] Deploy API → `/health` + `/ready` 200  
- [ ] Deploy web → ADMIN login  
- [ ] Mobile production AAB/IPA or enterprise APK with HTTPS URL  
- [ ] Smoke: salesman login → sync → one order → Print Preview PDF → Day End path  
- [ ] BO: Settlements + Sync Issues reachable  
- [ ] Credit note create smoke (Accountant)  
- [ ] Rollback owner on bridge  

## D. Stop conditions (do not go live)

- Open Critical financial/sync/security defect  
- APK still pointing at localhost / HTTP  
- Migrations pending  
- Backup unverified  
- DocumentSeries cutover incomplete while traffic open  

## E. Sign-off

| Gate | Owner | Date |
|------|-------|------|
| UAT | | |
| Pilot | | |
| Production Go/No-Go | | |
