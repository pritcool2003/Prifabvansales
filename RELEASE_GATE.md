# Release Gate

Every pull request and change to `main` must pass the automated release gate:

```bash
npm ci
npm --prefix mobile-app ci
node --check server/index.js
npm run typecheck
npm run typecheck:mobile
npm run test:security
npm run build
```

The workflow is defined in `.github/workflows/release-gate.yml`. It intentionally excludes database migration execution, backup creation, UAT endpoint checks, EAS APK builds, and physical-device validation because those require deployment-specific credentials or hardware.

Before client sharing, complete the remaining manual gates in `DEPLOYMENT_READINESS.md`, `CLIENT_UAT_GUIDE.md`, and `mobile-app/MOBILE_RELEASE_CHECKLIST.md`.