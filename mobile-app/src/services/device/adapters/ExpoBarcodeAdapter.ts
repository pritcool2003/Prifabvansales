import { Platform } from 'react-native';
import { BarcodeAdapter } from '../BarcodeAdapter';
import { BarcodeFormat, BarcodeScanResult } from '../types';
import { requireOptional } from '../../../utils/optionalModules';

const SUPPORTED: BarcodeFormat[] = [
  'qr',
  'ean13',
  'ean8',
  'upc_a',
  'upc_e',
  'code128',
  'code39',
  'code93',
  'pdf417',
  'aztec',
  'datamatrix',
  'itf14',
];

export class ExpoBarcodeAdapter implements BarcodeAdapter {
  supportedFormats(): BarcodeFormat[] {
    return [...SUPPORTED];
  }

  parseScannedPayload(type: string, data: string): BarcodeScanResult {
    return {
      type,
      data,
      format: normalizeFormat(type),
    };
  }

  getScannerViewModule(): { CameraView: any; useCameraPermissions: any } | null {
    if (Platform.OS === 'web') return null;
    try {
      // eslint-disable-next-line no-eval
      const Camera = requireOptional('expo-camera');
      return {
        CameraView: Camera.CameraView,
        useCameraPermissions: Camera.useCameraPermissions,
      };
    } catch {
      return null;
    }
  }
}

function normalizeFormat(type: string): BarcodeFormat | string {
  const value = String(type || '').toLowerCase();
  if (value.includes('qr')) return 'qr';
  if (value.includes('ean-13') || value.includes('ean13')) return 'ean13';
  if (value.includes('ean-8') || value.includes('ean8')) return 'ean8';
  if (value.includes('upc')) return 'upc_e';
  if (value.includes('code128')) return 'code128';
  if (value.includes('code39')) return 'code39';
  return value;
}
