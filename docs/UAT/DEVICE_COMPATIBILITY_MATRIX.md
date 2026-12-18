# Device Compatibility Matrix

Fill results during UAT/Pilot. Minimum: **3 Android devices** before Pilot; iOS if in scope.

| Device | OS | RAM | Role | Install | Login | Offline order | Camera | GPS | Barcode | Print | Notifications | Notes | Result |
|--------|----|-----|------|---------|-------|---------------|--------|-----|---------|-------|---------------|-------|--------|
| Pixel 6 / equiv | Android 13+ | 6GB+ | Primary | | | | | | | | | | |
| Samsung A-series | Android 12+ | 4GB+ | Mid-tier | | | | | | | | | | |
| Rugged / handheld (if used) | — | — | Field | | | | | | | | | | |
| iPhone (if scoped) | iOS 16+ | — | Secondary | | | | | | | | | | |

## Explicit exclusions

| Runtime | Allowed for acceptance? |
|---------|-------------------------|
| Expo Go | **No** for offline/sync WatermelonDB |
| Android emulator only | Insufficient for GPS/camera/print sign-off |
| Browser mobile web preview | Online-only; not field acceptance |

## Package / permissions to verify

- Application ID `com.vansales.executive`  
- Camera, fine/coarse location  
- Notifications (when configured)  
