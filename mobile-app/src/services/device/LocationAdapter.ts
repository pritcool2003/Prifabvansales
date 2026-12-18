import { DeviceLocation, LocationOptions } from './types';

export interface LocationAdapter {
  getCurrentPosition(options?: LocationOptions): Promise<DeviceLocation>;
  startTracking(): Promise<void>;
  stopTracking(): Promise<void>;
  getCachedPosition(): DeviceLocation | null;
}
