import { CapturedMedia, CapturePhotoOptions, GalleryPickOptions } from './types';

export interface CameraAdapter {
  capturePhoto(options?: CapturePhotoOptions): Promise<CapturedMedia | null>;
}

export interface GalleryAdapter {
  pickImages(options?: GalleryPickOptions): Promise<CapturedMedia[]>;
}
