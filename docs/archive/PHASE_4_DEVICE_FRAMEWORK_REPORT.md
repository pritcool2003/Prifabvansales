# Phase 4 — Enterprise Device Services Framework

**Status:** Complete — awaiting approval before Phase 5  
**Scope:** Vendor-independent device capability layer for mobile  
**Frozen modules (untouched):** Financial Engine, Printing Framework, Customer Pricing, Promotion, VAT, Returns business logic, Settlement, Offline Sync, Authentication flows

---

## Objective

Screens and business code must not bind to Expo Camera, ImagePicker, Location, Notifications, or barcode SDKs. All device I/O goes through `DeviceService` → adapters → SDK.

## Architecture delivered

```
Business Screen / Auth / Navigator
        ↓
    DeviceService
        ↓
 CameraAdapter | GalleryAdapter | LocationAdapter
 NotificationAdapter | BarcodeAdapter | PermissionManager
        ↓
 Expo adapters today (swappable)
```

### Package layout

| Component | Path |
|-----------|------|
| Facade | `mobile-app/src/services/device/DeviceService.ts` |
| Types | `mobile-app/src/services/device/types.ts` |
| Contracts | `*Adapter.ts`, `PermissionManager.ts`, `mediaAdapters.ts` |
| Expo adapters | `mobile-app/src/services/device/adapters/*` |
| Docs | `mobile-app/src/services/device/DEVICE.md` |
| Smoke test | `mobile-app/scripts/device-framework-smoke.js` |

### Capability coverage

| Domain | Features |
|--------|----------|
| **Camera** | Capture, quality/compression, EXIF metadata, permission via manager, offline media queue |
| **Gallery** | Single + multi select, preview URIs to screens, offline queue |
| **Location** | Current position, continuous/background tracking, accuracy levels, cache, permission centralization |
| **Notifications** | Registration, push token, refresh, FG/BG listeners, tap → navigation handler, badge |
| **Barcode** | QR, EAN, UPC (A/E), Code128 (+ related formats), scanner view module via adapter |
| **Permissions** | Central `PermissionManager` — screens never request Expo permissions directly |

## Screen / context migrations

| Consumer | Change |
|----------|--------|
| `NewReturnScreen` | `deviceService.capturePhoto` / `pickFromGallery` (camera + gallery chooser) |
| `MerchandisingScreen` | Same (multi gallery + camera) |
| `CreateOrderScreen` | Scanner module + `parseBarcode` / formats via `deviceService` |
| `RouteScreen` (+ web) | `deviceService.getSecureLocation()` |
| `AuthContext` | Push register / listeners / logout token removal via `deviceService` |
| `AppNavigator` | Location tracking start/stop; `NotificationNavigationBridge` for tap deep links |
| `locationService.ts` | Thin shim → `deviceService` (compat) |

## Provider swap

```ts
DeviceService.configureForTests(() => DeviceService.create({
  camera: new VendorCameraAdapter(permissions),
  gallery: new VendorGalleryAdapter(permissions),
  // ...
}));
```

Replace Expo adapter classes under `adapters/` without changing screens.

## Validation

1. `npm run typecheck:mobile`
2. `node mobile-app/scripts/device-framework-smoke.js`

## Out of scope (Phase 5+)

- Mobile Sentry / ops runbooks
- Self-review GO/NO-GO matrix

## STOP

Phase 4 ends here. Do not start Phase 5 until approved.
