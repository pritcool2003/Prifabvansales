# Release Notes Template

Copy this file for each shipped version. Fill only what changed. Do not invent features.

---

## Vansales Release Notes — `{VERSION}`

| Field | Value |
|-------|-------|
| Version | `{MAJOR.MINOR.PATCH}` |
| Channel | UAT / Pilot / Production |
| Release date | YYYY-MM-DD |
| Git tag | `v…` |
| API/Web commit | `{sha}` |
| Mobile EAS build | `{buildId}` |
| Android versionCode | `{n}` |
| iOS buildNumber | `{n}` |
| RC / UAT / Pilot sign-off | Link to evidence |

### Highlights

- …

### Who should update

| Audience | Action |
|----------|--------|
| Sales executives | Install APK/TestFlight build `{name}` |
| Back-office users | Hard refresh / clear cache after web deploy |
| Warehouse / Admin | See UserGuides for role changes (if any) |

### New capabilities

- … (only if present in this release)

### Fixes

- …

### Security / compliance

- …

### Breaking changes / migration steps

- [ ] `prisma migrate deploy`  
- [ ] DocumentSeries dry-run / apply (if required)  
- [ ] Env var changes: …  

### Known issues

| ID | Severity | Workaround |
|----|----------|------------|
| | | |

### Out of scope (unchanged)

Biometrics, mPOS, voice AI, guaranteed background sync interval, full Arabic mobile UI.

### Support

Escalation: see `docs/Operations/OPERATIONS_MANUAL.md`.
