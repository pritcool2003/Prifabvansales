/**
 * Enterprise Device Services — shared models.
 */

export type PermissionName =
  | 'camera'
  | 'gallery'
  | 'locationForeground'
  | 'locationBackground'
  | 'notifications'
  | 'bluetooth';

export type PermissionStatus = 'granted' | 'denied' | 'undetermined' | 'blocked' | 'unavailable';

export type LocationAccuracy = 'lowest' | 'balanced' | 'high' | 'highest';

export type BarcodeFormat =
  | 'qr'
  | 'ean13'
  | 'ean8'
  | 'upc_a'
  | 'upc_e'
  | 'code128'
  | 'code39'
  | 'code93'
  | 'pdf417'
  | 'aztec'
  | 'datamatrix'
  | 'itf14';

export interface CapturedMedia {
  uri: string;
  width?: number;
  height?: number;
  fileName?: string;
  mimeType?: string;
  fileSize?: number;
  base64?: string;
  exif?: Record<string, unknown>;
  source: 'camera' | 'gallery';
  capturedAt: string;
}

export interface CapturePhotoOptions {
  quality?: number; // 0..1 compression
  allowsEditing?: boolean;
  includeBase64?: boolean;
  saveToOfflineQueue?: boolean;
}

export interface GalleryPickOptions {
  selectionLimit?: number; // 1 = single, >1 multi
  quality?: number;
  includeBase64?: boolean;
  saveToOfflineQueue?: boolean;
}

export interface DeviceLocation {
  latitude: number;
  longitude: number;
  accuracy?: number;
  altitude?: number | null;
  heading?: number | null;
  speed?: number | null;
  isMocked?: boolean;
  requiresSecondaryAuth?: boolean;
  timestamp: number;
}

export interface LocationOptions {
  accuracy?: LocationAccuracy;
  cacheMaxAgeMs?: number;
}

export interface BarcodeScanResult {
  type: string;
  data: string;
  format?: BarcodeFormat | string;
}

export interface PushRegistration {
  token: string | null;
  provider: string;
}

export interface NotificationPayload {
  title?: string;
  body?: string;
  data?: Record<string, unknown>;
}

export type NotificationTapHandler = (payload: NotificationPayload & { raw?: unknown }) => void;

export class DeviceError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'DeviceError';
    this.code = code;
  }
}
