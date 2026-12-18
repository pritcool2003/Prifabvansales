import { BarcodeFormat, BarcodeScanResult } from './types';

export interface BarcodeAdapter {
  supportedFormats(): BarcodeFormat[];
  /** Imperative one-shot scan helper for non-UI flows (optional). */
  parseScannedPayload(type: string, data: string): BarcodeScanResult;
  getScannerViewModule(): { CameraView: any; useCameraPermissions: any } | null;
}
