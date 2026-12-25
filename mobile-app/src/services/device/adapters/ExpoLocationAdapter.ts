import { Platform } from 'react-native';
import { LocationAdapter } from '../LocationAdapter';
import { PermissionManager } from '../PermissionManager';
import { DeviceError, DeviceLocation, LocationAccuracy, LocationOptions } from '../types';
import { supportsNativeBackgroundTasks } from '../../../utils/runtime';
import { requireOptional } from '../../../utils/optionalModules';

function dynamicRequire(name: string): any {
  return requireOptional(name);
}

const LOCATION_TASK_NAME = 'device-background-location-task';

export class ExpoLocationAdapter implements LocationAdapter {
  private cached: DeviceLocation | null = null;
  private taskDefined = false;

  constructor(private permissions: PermissionManager) {
    this.defineBackgroundTask();
  }

  private defineBackgroundTask() {
    if (this.taskDefined || Platform.OS === 'web' || !supportsNativeBackgroundTasks) return;
    try {
      const TaskManager = dynamicRequire('expo-task-manager');
      if (!TaskManager.isTaskDefined(LOCATION_TASK_NAME)) {
        TaskManager.defineTask(LOCATION_TASK_NAME, async ({ data, error }: any) => {
          if (error || !data?.locations?.[0]) return;
          const latest = data.locations[0];
          this.cached = {
            latitude: latest.coords.latitude,
            longitude: latest.coords.longitude,
            accuracy: latest.coords.accuracy,
            isMocked: Boolean(latest.mocked),
            timestamp: Date.now(),
          };
          // loaded here: this file is part of the device service that api.ts may use
          await require('../../locationUpload').recordPositions(data.locations).catch(() => undefined);
        });
      }
      this.taskDefined = true;
    } catch {
      // optional
    }
  }

  getCachedPosition(): DeviceLocation | null {
    return this.cached;
  }

  async getCurrentPosition(options: LocationOptions = {}): Promise<DeviceLocation> {
    if (Platform.OS === 'web') {
      return new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const location: DeviceLocation = {
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              accuracy: pos.coords.accuracy,
              isMocked: false,
              requiresSecondaryAuth: false,
              timestamp: Date.now(),
            };
            this.cached = location;
            resolve(location);
          },
          (err) => reject(new DeviceError('LOCATION_UNAVAILABLE', err.message))
        );
      });
    }

    if (
      options.cacheMaxAgeMs &&
      this.cached &&
      Date.now() - this.cached.timestamp <= options.cacheMaxAgeMs
    ) {
      return this.cached;
    }

    await this.permissions.ensure('locationForeground');
    const ExpoLocation = dynamicRequire('expo-location');
    const accuracy = mapAccuracy(ExpoLocation, options.accuracy || 'high');
    const location = await ExpoLocation.getCurrentPositionAsync({ accuracy });
    const mapped: DeviceLocation = {
      latitude: location.coords.latitude,
      longitude: location.coords.longitude,
      accuracy: location.coords.accuracy,
      altitude: location.coords.altitude,
      heading: location.coords.heading,
      speed: location.coords.speed,
      isMocked: Boolean(location.mocked),
      requiresSecondaryAuth: Boolean(location.mocked),
      timestamp: Date.now(),
    };
    this.cached = mapped;
    return mapped;
  }

  async startTracking(): Promise<void> {
    if (Platform.OS === 'web' || !supportsNativeBackgroundTasks) return;
    await this.permissions.ensure('locationForeground');
    // Android: started while the app is open and shown in a notification, so no background permission is needed
    if (Platform.OS === 'ios') await this.permissions.ensure('locationBackground');
    const ExpoLocation = dynamicRequire('expo-location');
    this.defineBackgroundTask();
    await ExpoLocation.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
      accuracy: ExpoLocation.Accuracy.Balanced,
      timeInterval: 60000,
      distanceInterval: 50,
      foregroundService: {
        notificationTitle: 'Tracking Active',
        notificationBody: 'Your position is sent to the office until you end your day.',
        notificationColor: '#173E3B',
      },
      showsBackgroundLocationIndicator: true,
    });
  }

  async stopTracking(): Promise<void> {
    if (Platform.OS === 'web' || !supportsNativeBackgroundTasks) return;
    try {
      const ExpoLocation = dynamicRequire('expo-location');
      const hasStarted = await ExpoLocation.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
      if (hasStarted) await ExpoLocation.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
    } catch {
      // ignore
    }
  }
}

function mapAccuracy(ExpoLocation: any, accuracy: LocationAccuracy) {
  switch (accuracy) {
    case 'lowest':
      return ExpoLocation.Accuracy.Lowest;
    case 'balanced':
      return ExpoLocation.Accuracy.Balanced;
    case 'highest':
      return ExpoLocation.Accuracy.Highest;
    case 'high':
    default:
      return ExpoLocation.Accuracy.High;
  }
}

/** Compatibility wrapper matching legacy secureLocationService shape. */
export async function getSecureLocationCompat(adapter: LocationAdapter) {
  const location = await adapter.getCurrentPosition({ accuracy: 'high' });
  return {
    latitude: location.latitude,
    longitude: location.longitude,
    isMocked: Boolean(location.isMocked),
    requiresSecondaryAuth: Boolean(location.requiresSecondaryAuth || location.isMocked),
  };
}
