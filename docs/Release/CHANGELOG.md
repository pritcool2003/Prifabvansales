# Changelog

All notable releases for Vansales. Format based on Keep a Changelog; versions follow SemVer ([VERSIONING_AND_BRANCHING.md](./VERSIONING_AND_BRANCHING.md)).

## [Unreleased]

### Planned (process only)

- Customer UAT execution  
- Pilot ring deployment  
- Production go-live  

---

## [1.0.1-rc.1] — 2026-08-03 — RC1 Certified

### Status

**GO FOR UAT** — see `docs/archive/RC1_CERTIFICATION_REPORT.md` (score 80.8/100).

### Added (production readiness roadmap Phases 1–5)

- Navigation closure: back-office sidebar (Settlements, Sync Issues, Returns, PDC, Load Requests); mobile More menu (Load Planning, Warehouse, Vehicle, Profile).  
- Document output: invoice PDF / share / preview (A4 + thermal HTML) without financial recalculation.  
- Vendor-independent **Printing Framework** (`printerService`, ESC/POS Bluetooth reference adapter, print queue).  
- Vendor-independent **Device Services Framework** (camera, gallery, location, notifications, barcode, permissions).  
- Vendor-independent **Operations Framework** (logging, monitoring/Sentry adapter, analytics abstraction, feature flags, remote config, health checks, crash recovery).  
- Public `GET /api/mobile/runtime-config` for remote configuration.  

### Fixed

- RC1 High: `AuthenticatedMain` Stack screen root uses a single `View` (not a Fragment).  

### Known limitations (accepted)

- Offline login not supported (online auth required).  
- Expo Go cannot run WatermelonDB offline modules — use EAS/custom native build.  
- Soft-deleted customers/products may remain in local cache until full re-sync.  
- Sentry inactive until DSNs configured.  
- Bluetooth printer **hardware** UAT pending.  
- Not in scope: biometrics, mPOS SDK, voice/AI assistant, full Arabic mobile UI.  

### Verification evidence

- Mobile + root TypeScript: 0 errors  
- Security regression: 12/12  
- Field / settlement / backoffice / integration smokes: pass  
- Device + Ops framework smokes: pass  

---

## Template for next entries

```markdown
## [X.Y.Z] — YYYY-MM-DD

### Added
### Changed
### Fixed
### Security
### Deprecated
### Removed
### Known Issues
```
