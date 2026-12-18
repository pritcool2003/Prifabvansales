/**
 * Enterprise DeviceService facade.
 * Screens and contexts must use this — never Expo SDKs directly.
 */

import { Platform } from 'react-native';
import { CameraAdapter, GalleryAdapter } from './mediaAdapters';
import { LocationAdapter } from './LocationAdapter';
import { NotificationAdapter } from './NotificationAdapter';
import { BarcodeAdapter } from './BarcodeAdapter';
import { PermissionManager } from './PermissionManager';
import { ExpoPermissionManager, listOfflineMediaQueue } from './adapters/ExpoPermissionManager';
import {
  ExpoCameraAdapter,
  ExpoGalleryAdapter,
  UnavailableCameraAdapter,
  UnavailableGalleryAdapter,
} from './adapters/ExpoMediaAdapters';
import { ExpoLocationAdapter, getSecureLocationCompat } from './adapters/ExpoLocationAdapter';
import { ExpoNotificationAdapter } from './adapters/ExpoNotificationAdapter';
import { ExpoBarcodeAdapter } from './adapters/ExpoBarcodeAdapter';
import {
  CapturedMedia,
  CapturePhotoOptions,
  DeviceLocation,
  GalleryPickOptions,
  LocationOptions,
  NotificationPayload,
  NotificationTapHandler,
  PermissionName,
  PermissionStatus,
  PushRegistration,
} from './types';

export type NavigationDeepLinkHandler = (routeName: string, params?: Record<string, unknown>) => void;

export type DeviceServiceDeps = {
  permissions?: PermissionManager;
  camera?: CameraAdapter;
  gallery?: GalleryAdapter;
  location?: LocationAdapter;
  notifications?: NotificationAdapter;
  barcode?: BarcodeAdapter;
};

export class DeviceService {
  private static instance: DeviceService;

  readonly permissions: PermissionManager;
  readonly camera: CameraAdapter;
  readonly gallery: GalleryAdapter;
  readonly location: LocationAdapter;
  readonly notifications: NotificationAdapter;
  readonly barcode: BarcodeAdapter;

  private navigationHandler: NavigationDeepLinkHandler | null = null;

  private constructor(deps?: DeviceServiceDeps) {
    this.permissions = deps?.permissions || new ExpoPermissionManager();
    const isWeb = Platform.OS === 'web';
    this.camera = deps?.camera || (isWeb ? new UnavailableCameraAdapter() : new ExpoCameraAdapter(this.permissions));
    this.gallery = deps?.gallery || (isWeb ? new UnavailableGalleryAdapter() : new ExpoGalleryAdapter(this.permissions));
    this.location = deps?.location || new ExpoLocationAdapter(this.permissions);
    this.notifications = deps?.notifications || new ExpoNotificationAdapter();
    this.barcode = deps?.barcode || new ExpoBarcodeAdapter();
  }

  /** Factory for DI / tests — swap adapters without touching screens. */
  static create(deps?: DeviceServiceDeps): DeviceService {
    return new DeviceService(deps);
  }

  static getInstance(): DeviceService {
    if (!DeviceService.instance) {
      DeviceService.instance = new DeviceService();
    }
    return DeviceService.instance;
  }

  /** Test/DI hook — swap adapters without touching screens. */
  static configureForTests(factory: () => DeviceService) {
    DeviceService.instance = factory();
  }

  setNavigationHandler(handler: NavigationDeepLinkHandler | null) {
    this.navigationHandler = handler;
  }

  // ── Permissions ──────────────────────────────────────────
  checkPermission(name: PermissionName): Promise<PermissionStatus> {
    return this.permissions.check(name);
  }

  requestPermission(name: PermissionName): Promise<PermissionStatus> {
    return this.permissions.request(name);
  }

  ensurePermission(name: PermissionName): Promise<void> {
    return this.permissions.ensure(name);
  }

  // ── Camera / Gallery ─────────────────────────────────────
  capturePhoto(options?: CapturePhotoOptions): Promise<CapturedMedia | null> {
    return this.camera.capturePhoto(options);
  }

  pickFromGallery(options?: GalleryPickOptions): Promise<CapturedMedia[]> {
    return this.gallery.pickImages(options);
  }

  async listOfflineMedia(): Promise<any[]> {
    return listOfflineMediaQueue();
  }

  // ── Location ─────────────────────────────────────────────
  getCurrentLocation(options?: LocationOptions): Promise<DeviceLocation> {
    return this.location.getCurrentPosition(options);
  }

  /** Legacy secure location shape used by RouteScreen. */
  async getSecureLocation() {
    return getSecureLocationCompat(this.location);
  }

  startLocationTracking(): Promise<void> {
    return this.location.startTracking();
  }

  stopLocationTracking(): Promise<void> {
    return this.location.stopTracking();
  }

  getCachedLocation(): DeviceLocation | null {
    return this.location.getCachedPosition();
  }

  // ── Notifications ────────────────────────────────────────
  registerPush(): Promise<PushRegistration> {
    return this.notifications.register();
  }

  refreshPushToken(): Promise<PushRegistration> {
    return this.notifications.refreshToken();
  }

  getPushToken(): Promise<string | null> {
    return this.notifications.getToken();
  }

  sendPushTokenToServer(token: string): Promise<void> {
    return this.notifications.sendTokenToServer(token);
  }

  removePushTokenFromServer(): Promise<void> {
    return this.notifications.removeTokenFromServer();
  }

  setBadgeCount(count: number): Promise<void> {
    return this.notifications.setBadgeCount(count);
  }

  getBadgeCount(): Promise<number> {
    return this.notifications.getBadgeCount();
  }

  initializeNotificationListeners(handlers?: {
    onForeground?: (payload: NotificationPayload & { raw?: unknown }) => void;
    onTap?: NotificationTapHandler;
  }) {
    this.notifications.initializeListeners({
      onForeground: handlers?.onForeground,
      onTap: (payload) => {
        handlers?.onTap?.(payload);
        this.routeNotificationTap(payload);
      },
    });
  }

  cleanupNotificationListeners() {
    this.notifications.cleanupListeners();
  }

  private routeNotificationTap(payload: NotificationPayload) {
    if (!this.navigationHandler) return;
    const data = payload.data || {};
    const route = String(data.route || data.screen || '');
    if (!route) return;
    const params = (data.params as Record<string, unknown>) || undefined;
    this.navigationHandler(route, params);
  }

  // ── Barcode ──────────────────────────────────────────────
  getBarcodeScannerModule() {
    return this.barcode.getScannerViewModule();
  }

  parseBarcode(type: string, data: string) {
    return this.barcode.parseScannedPayload(type, data);
  }

  supportedBarcodeFormats() {
    return this.barcode.supportedFormats();
  }
}

export const deviceService = DeviceService.getInstance();
