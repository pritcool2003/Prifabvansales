# Enterprise Device Services Framework

Vendor-independent device capability layer for camera, gallery, location, notifications, barcode, and permissions.

## Architecture

```
Business Screen / Auth / Navigator
        ↓
DeviceService  (only public API)
        ↓
Adapters (Camera / Gallery / Location / Notification / Barcode / PermissionManager)
        ↓
SDK (Expo today — swappable)
```

Screens must **never** import `expo-camera`, `expo-image-picker`, `expo-location`, `expo-notifications`, or barcode libraries directly.

## Usage

```ts
import { deviceService } from '../services/device';

const photo = await deviceService.capturePhoto({ quality: 0.65, saveToOfflineQueue: true });
const gallery = await deviceService.pickFromGallery({ selectionLimit: 3 });
const location = await deviceService.getSecureLocation();
const { token } = await deviceService.registerPush();
```

## Swap a provider

```ts
DeviceService.configureForTests(() => DeviceService.create({
  camera: new MyVendorCameraAdapter(permissions),
  // ...
}));
```

Or replace the Expo adapter classes under `adapters/` and construct `DeviceService` with them in one place.

## Notification deep links

```ts
deviceService.setNavigationHandler((route, params) => navigation.navigate(route, params));
```

Notification payload should include `{ route: 'Orders', params?: {} }` (or `screen`).

## Offline media queue

`capturePhoto` / `pickFromGallery` with `saveToOfflineQueue: true` appends to AsyncStorage.
Read via `deviceService.listOfflineMedia()`.
