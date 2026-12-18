# UAT Acceptance Criteria

Sign-off requires **all Must** items. Should items may be waived with written risk acceptance for Pilot only (not Production).

---

## Must (blocking)

1. ADMIN, ACCOUNTANT, and SALESMAN scenarios in `CLIENT_UAT_GUIDE.md` pass on UAT HTTPS.  
2. Mobile preview APK uses HTTPS API; `release:preflight` passed for that build.  
3. Offline order create → reconnect → **exactly one** server order (idempotency).  
4. Collection and return create under salesman scope; BO cannot see cross-salesman leakage.  
5. Day End settlement submits online; offline path queues without crash.  
6. Invoice Print Preview: PDF generate + share works without recalculating financials.  
7. No Critical security defects (authz bypass, public private files, JWT in web localStorage).  
8. `/health` and `/ready` remain 200 throughout UAT window (or incidents documented).  
9. Temporary UAT passwords reset after UAT.  

## Should (Pilot may proceed with waiver)

1. Thermal Bluetooth print succeeds on ≥1 device+printer pair from printer matrix.  
2. Push notification registration + tap navigation verified.  
3. Sentry receives ≥1 mobile and ≥1 web test event.  
4. Performance targets in `docs/Performance/PERFORMANCE_TEST_PLAN.md` measured on pilot device.  

## Must not (fail acceptance if claimed)

- Claiming biometrics, mPOS, voice AI, or full Arabic UI as delivered.  
- Accepting Expo Go as proof of offline WatermelonDB behavior.  

## Sign-off

| Role | Name | Date | Signature |
|------|------|------|-----------|
| UAT Lead | | | |
| Product Owner | | | |
| Engineering | | | |
| Mobile Owner | | | |
