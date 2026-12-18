# Versioning, Branching, Tagging & Rollback

**Applies to:** `vansales-backoffice` (web/API) and `vansales-executive` (mobile `1.0.1` in `app.json`)  
**Baseline:** RC1

---

## Versioning strategy (SemVer)

Format: `MAJOR.MINOR.PATCH` (+ optional pre-release)

| Component | When to bump |
|-----------|----------------|
| **MAJOR** | Breaking API/schema changes requiring coordinated cutover |
| **MINOR** | Backward-compatible feature capability (post-freeze: rare; needs change control) |
| **PATCH** | Bug fixes, security patches, hotfix |

### Pre-release labels

| Label | Use |
|-------|-----|
| `1.0.1-rc.1` | Release candidate (RC1 baseline already certified) |
| `1.0.1-uat.N` | UAT builds |
| `1.0.1-pilot.N` | Pilot ring builds |
| `1.0.1` | Production store/internal production |

Mobile Expo `version` (`app.json`) and server/API release tags **must match the marketing version** for a coordinated release. Android `versionCode` / iOS `buildNumber` increment independently (see [BUILD_AND_ARTIFACT_NAMING.md](./BUILD_AND_ARTIFACT_NAMING.md)).

---

## Git tagging strategy

```text
tag: v{MAJOR}.{MINOR}.{PATCH}[-{channel}.{N}]
examples:
  v1.0.1-rc.1
  v1.0.1-uat.2
  v1.0.1-pilot.1
  v1.0.1
```

Rules:

1. Tags are immutable; never move a published tag.  
2. Tag only after CI **Release Gate** is green on the commit.  
3. Annotated tags preferred: `git tag -a v1.0.1 -m "Production 1.0.1"`.  
4. Mobile EAS release name should align with Sentry release `vansales-executive@{version}+{platform}` (see ops OPS.md).

---

## Release branch strategy

```text
main (or master)
  └── release/1.0.1          # stabilization for UAT/Pilot/Prod
        ├── hotfix/1.0.1.x   # production emergency only
        └── (PR back to main after release)
```

| Branch | Purpose |
|--------|---------|
| `main` | Integration trunk; protected; CI required |
| `release/x.y.z` | Freeze for UAT → Pilot → Prod; only Critical/High fixes |
| `hotfix/x.y.z+N` | Branched from production tag; minimal fix; merge to release + main |

**Architecture is frozen:** no feature branches into `release/*` without Change Advisory approval.

---

## Hotfix strategy

1. Identify Critical/High production defect.  
2. Branch `hotfix/{version}` from the production tag.  
3. Fix **only** the defect; no refactors.  
4. Run: `typecheck`, `typecheck:mobile`, `test:security`, relevant smoke.  
5. Tag `v{version}+hotfix.{N}` or bump PATCH (`1.0.2`).  
6. Deploy API/web; rebuild mobile if client affected.  
7. Merge hotfix back to `release/*` and `main`.  
8. Update [CHANGELOG.md](./CHANGELOG.md) and Known Issues (Pilot register).

---

## Rollback strategy

### API / Web

1. Keep previous container/image or deployment revision.  
2. If migration is **backward compatible**, redeploy previous app revision.  
3. If migration is **not** reversible, restore DB from backup **before** replaying traffic (see Operations backup/restore).  
4. Confirm `GET /health` and `GET /ready` = 200.  
5. Communicate rollback in incident channel.

### Mobile

1. Pilot/UAT: instruct users to install previous APK (internal distribution).  
2. Store: staged rollout halt / previous production track if available.  
3. Server must remain compatible with N-1 mobile for at least one pilot cycle.

### Document series / data cutover

If DocumentSeries cutover fails, follow `GO_LIVE_CHECKLIST.md` dry-run/apply recovery notes. Do not invent alternate numbering.

---

## Coordination rule

Never release mobile pointing at a new API that is not already healthy, and never cut DocumentSeries while API traffic is open without the mandatory dry-run → apply window described in `GO_LIVE_CHECKLIST.md`.
