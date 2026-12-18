/**
 * Web compatibility shim — prefer `deviceService` from `services/device`.
 */
import { deviceService } from './device';

export class LocationTrackingService {
  public async getSecureLocation() {
    return deviceService.getSecureLocation();
  }

  public async startBackgroundTracking() {
    return deviceService.startLocationTracking();
  }

  public async stopBackgroundTracking() {
    return deviceService.stopLocationTracking();
  }
}

export const secureLocationService = new LocationTrackingService();
