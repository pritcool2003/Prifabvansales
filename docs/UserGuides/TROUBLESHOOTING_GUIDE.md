# Troubleshooting Guide

## API / Web

| Symptom | Checks |
|---------|--------|
| Web cannot load data | `NEXT_PUBLIC_API_URL`; proxy rewrites; CORS |
| `/ready` 503 | Database / PgBouncer connectivity |
| 403 on BO action | Role permissions |
| Upload not opening | Auth session; private storage path |

## Mobile

| Symptom | Checks |
|---------|--------|
| Offline screens unavailable | Using Expo Go? → install EAS APK |
| Login works, no data | Sync failure; API URL; auth token |
| Duplicate orders | Capture `X-Request-Id`; check idempotency / queue |
| Camera/gallery fails | OS permission; DeviceService error message |
| Location missing | Permission; GPS enabled |
| Barcode blank | Camera permission; lighting; format supported |
| Push never arrives | Project ID; notification permission; server token register |
| Print discover empty | Bluetooth on; printer on; native BT module; use PDF fallback |
| App red screen / boundary | Retry; send Sentry ID / time to support |

## Settlement / Day End

| Symptom | Checks |
|---------|--------|
| Settlement queued offline | Reconnect and sync; verify BO Settlements |
| Pre-settlement sync warning | Clear pending queue first |

## Data quirks (known)

- Soft-deleted masters may remain on device until full re-sync (accepted limitation).  

## Collect before escalating

Build version, platform, role, online/offline, document numbers, `X-Request-Id`, Sentry event ID.
