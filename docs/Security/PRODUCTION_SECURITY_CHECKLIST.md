# Production Security Checklist

Complete before Production Go/No-Go. Evidence from `npm run test:security` (12 tests) is necessary but not sufficient.

---

## Authentication

- [ ] Web uses cookie session model (no JWT in browser localStorage)  
- [ ] Mobile uses SecureStore on native builds  
- [ ] Logout revokes/removes mobile push token registration path  
- [ ] Lockout / password policy per org standard (process)  

## Authorization

- [ ] Role checks: ADMIN / ACCOUNTANT / SALESMAN / WAREHOUSE as implemented  
- [ ] Salesman scoped collections/returns ownership filters verified in UAT  
- [ ] Warehouse cannot approve returns / change settings (security regression)  

## HTTPS / transport

- [ ] Public API and web on HTTPS only  
- [ ] Mobile `EXPO_PUBLIC_API_URL` HTTPS (`release:preflight`)  
- [ ] HSTS at reverse proxy (ops)  

## JWT / secrets

- [ ] `JWT_SECRET` ≥32 chars, unique per environment  
- [ ] Secrets not in git  
- [ ] CI secrets rotated on staff change  

## Permissions (mobile)

- [ ] Camera/location rationale strings accurate  
- [ ] Permissions requested via DeviceService / PermissionManager — not ad hoc in screens  

## Uploads

- [ ] Private uploads not publicly served  
- [ ] Authenticated file access only  
- [ ] File-signature validation enabled  
- [ ] Malware scanning plan documented if untrusted external uploadors  

## Input validation

- [ ] Spot-check API rejects oversized payloads / invalid IDs  
- [ ] CSRF protection on web writes (as implemented)  

## Environment variables

- [ ] `CORS_ORIGINS` explicit HTTPS list (no `*` in production)  
- [ ] `NEXT_PUBLIC_API_URL` / `EXPO_PUBLIC_API_URL` correct  
- [ ] Sentry DSNs present; `beforeSend` scrubbing retained  

## Dependency review

- [ ] `npm run audit:prod` reviewed; Critical vulns waived or patched  
- [ ] `npm run audit:mobile` reviewed  
- [ ] No unexpected new native modules since RC1 freeze  

## Monitoring

- [ ] Sentry test event received (web + mobile)  
- [ ] `/health` and `/ready` monitored  

## Sign-off

Security owner: ______ Date: ______
