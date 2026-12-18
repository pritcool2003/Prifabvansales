# Installation Guide

## Back-office + API (summary)

Follow `README.md` (native npm) or `DOCKER_SETUP.md` (compose with Postgres/PgBouncer).

Production: use `docs/Deployment/PRODUCTION_DEPLOYMENT_GUIDE.md` and `DEPLOYMENT_READINESS.md`.

Minimum verify:

```bash
curl -s https://<api-host>/health
curl -s https://<api-host>/ready
```

## Mobile — Sales Executive app

### Prerequisites

- Android device (iOS if in program)  
- **EAS-built APK/AAB** — not Expo Go for offline field use  
- Network to HTTPS API on first login  

### Install (Android preview/pilot)

1. Download named APK from release channel.  
2. Allow install from the distribution source.  
3. Open **Vansales Executive** (`com.vansales.executive`).  
4. Grant camera/location when prompted during use.  
5. Login with provided salesman credentials **while online**.  
6. Wait for initial sync before going to field.  

### Update

Install newer APK over existing (versionCode must increase for Play). Clear app data only if instructed (loses offline queue).

### Uninstall

Standard OS uninstall. Warn users to sync first.
