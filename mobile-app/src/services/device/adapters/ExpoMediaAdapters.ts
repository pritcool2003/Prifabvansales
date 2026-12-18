import { CameraAdapter, GalleryAdapter } from '../mediaAdapters';
import { PermissionManager } from '../PermissionManager';
import {
  CapturedMedia,
  CapturePhotoOptions,
  DeviceError,
  GalleryPickOptions,
} from '../types';
import { enqueueOfflineMedia } from './ExpoPermissionManager';
import { requireOptional } from '../../../utils/optionalModules';

function dynamicRequire(name: string): any {
  return requireOptional(name);
}

function mapAsset(asset: any, source: 'camera' | 'gallery'): CapturedMedia {
  return {
    uri: asset.uri,
    width: asset.width,
    height: asset.height,
    fileName: asset.fileName || asset.filename,
    mimeType: asset.mimeType || 'image/jpeg',
    fileSize: asset.fileSize,
    base64: asset.base64,
    exif: asset.exif,
    source,
    capturedAt: new Date().toISOString(),
  };
}

export class ExpoCameraAdapter implements CameraAdapter {
  constructor(private permissions: PermissionManager) {}

  async capturePhoto(options: CapturePhotoOptions = {}): Promise<CapturedMedia | null> {
    await this.permissions.ensure('camera');
    const ImagePicker = dynamicRequire('expo-image-picker');
    const result = await ImagePicker.launchCameraAsync({
      quality: options.quality ?? 0.7,
      allowsEditing: options.allowsEditing === true,
      exif: true,
      base64: options.includeBase64 === true,
    });
    if (result.canceled || !result.assets?.[0]) return null;
    const media = mapAsset(result.assets[0], 'camera');
    if (options.saveToOfflineQueue) {
      await enqueueOfflineMedia({ kind: 'camera', ...media });
    }
    return media;
  }
}

export class ExpoGalleryAdapter implements GalleryAdapter {
  constructor(private permissions: PermissionManager) {}

  async pickImages(options: GalleryPickOptions = {}): Promise<CapturedMedia[]> {
    await this.permissions.ensure('gallery');
    const ImagePicker = dynamicRequire('expo-image-picker');
    const limit = options.selectionLimit ?? 1;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: options.quality ?? 0.7,
      allowsMultipleSelection: limit > 1,
      selectionLimit: limit > 1 ? limit : 1,
      exif: true,
      base64: options.includeBase64 === true,
    });
    if (result.canceled || !result.assets?.length) return [];
    const media = result.assets.map((asset: any) => mapAsset(asset, 'gallery'));
    if (options.saveToOfflineQueue) {
      for (const item of media) {
        await enqueueOfflineMedia({ kind: 'gallery', ...item });
      }
    }
    return media;
  }
}

export class UnavailableCameraAdapter implements CameraAdapter {
  async capturePhoto(): Promise<CapturedMedia | null> {
    throw new DeviceError('CAMERA_UNAVAILABLE', 'Camera adapter is not available on this platform.');
  }
}

export class UnavailableGalleryAdapter implements GalleryAdapter {
  async pickImages(): Promise<CapturedMedia[]> {
    throw new DeviceError('GALLERY_UNAVAILABLE', 'Gallery adapter is not available on this platform.');
  }
}
