# Monitoring & Sentry Validation

## Sentry setup validation

### Web / API (Next + Node)

- [ ] `NEXT_PUBLIC_SENTRY_DSN` set  
- [ ] `sentry.client.config.ts` / `sentry.server.config.ts` / `sentry.edge.config.ts` loaded  
- [ ] Trigger test error in UAT; event appears  
- [ ] Confirm PII scrubbing (no cookies/auth headers in event)  
- [ ] Source maps upload when `SENTRY_AUTH_TOKEN` / org / project set  

### Mobile

- [ ] `EXPO_PUBLIC_SENTRY_DSN` set in EAS  
- [ ] `@sentry/react-native` + Expo plugin present  
- [ ] Release name pattern `vansales-executive@{version}+{platform}`  
- [ ] User context set after login (`setUserContext` / ops)  
- [ ] Breadcrumbs via logging sink  
- [ ] Capture test exception; event appears  
- [ ] Expo Go may disable native Sentry — validate on EAS build  

## Logging validation

- [ ] Ops bootstrap logs on app start  
- [ ] Remote `logLevel` applied after `/api/mobile/runtime-config`  
- [ ] Error boundary logs + crash record  

## Health check validation

- [ ] External uptime check on `/health` and `/ready`  
- [ ] Mobile `opsService.health.runAll()` exercised by support build/tools if available  

## Dashboards (recommended)

1. Uptime API/Web  
2. Sentry unresolved issues  
3. Deploy version markers  
4. Backup success  

## Feature flags / remote config

- [ ] `GET /api/mobile/runtime-config` reachable without auth  
- [ ] Flags match ops expectations (`bluetooth_print`, `barcode_scan`, etc.)  
