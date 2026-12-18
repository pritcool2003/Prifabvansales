import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PermissionManager } from '../PermissionManager';
import { DeviceError, PermissionName, PermissionStatus } from '../types';
import { requireOptional } from '../../../utils/optionalModules';

function dynamicRequire(name: string): any {
  return requireOptional(name);
}

export class ExpoPermissionManager implements PermissionManager {
  async check(permission: PermissionName): Promise<PermissionStatus> {
    if (Platform.OS === 'web') return 'unavailable';
    try {
      if (permission === 'camera' || permission === 'gallery') {
        const ImagePicker = dynamicRequire('expo-image-picker');
        const result =
          permission === 'camera'
            ? await ImagePicker.getCameraPermissionsAsync()
            : await ImagePicker.getMediaLibraryPermissionsAsync();
        return mapStatus(result.status);
      }
      if (permission === 'locationForeground' || permission === 'locationBackground') {
        const Location = dynamicRequire('expo-location');
        const result =
          permission === 'locationForeground'
            ? await Location.getForegroundPermissionsAsync()
            : await Location.getBackgroundPermissionsAsync();
        return mapStatus(result.status);
      }
      if (permission === 'notifications') {
        const Notifications = dynamicRequire('expo-notifications');
        const result = await Notifications.getPermissionsAsync();
        return mapStatus(result.status);
      }
      return 'undetermined';
    } catch {
      return 'unavailable';
    }
  }

  async request(permission: PermissionName): Promise<PermissionStatus> {
    if (Platform.OS === 'web') return 'unavailable';
    try {
      if (permission === 'camera' || permission === 'gallery') {
        const ImagePicker = dynamicRequire('expo-image-picker');
        const result =
          permission === 'camera'
            ? await ImagePicker.requestCameraPermissionsAsync()
            : await ImagePicker.requestMediaLibraryPermissionsAsync();
        return mapStatus(result.status);
      }
      if (permission === 'locationForeground' || permission === 'locationBackground') {
        const Location = dynamicRequire('expo-location');
        const result =
          permission === 'locationForeground'
            ? await Location.requestForegroundPermissionsAsync()
            : await Location.requestBackgroundPermissionsAsync();
        return mapStatus(result.status);
      }
      if (permission === 'notifications') {
        const Notifications = dynamicRequire('expo-notifications');
        const result = await Notifications.requestPermissionsAsync();
        return mapStatus(result.status);
      }
      return 'undetermined';
    } catch {
      return 'unavailable';
    }
  }

  async ensure(permission: PermissionName): Promise<void> {
    const current = await this.check(permission);
    if (current === 'granted') return;
    const next = await this.request(permission);
    if (next !== 'granted') {
      throw new DeviceError('PERMISSION_DENIED', `Permission required: ${permission}`);
    }
  }
}

function mapStatus(status: string): PermissionStatus {
  if (status === 'granted') return 'granted';
  if (status === 'denied') return 'denied';
  if (status === 'blocked') return 'blocked';
  return 'undetermined';
}

const MEDIA_QUEUE_KEY = 'device:media_offline_queue:v1';

export async function enqueueOfflineMedia(item: Record<string, unknown>): Promise<void> {
  const raw = await AsyncStorage.getItem(MEDIA_QUEUE_KEY);
  const list = raw ? JSON.parse(raw) : [];
  list.push({ ...item, queuedAt: new Date().toISOString() });
  await AsyncStorage.setItem(MEDIA_QUEUE_KEY, JSON.stringify(list.slice(-100)));
}

export async function listOfflineMediaQueue(): Promise<any[]> {
  const raw = await AsyncStorage.getItem(MEDIA_QUEUE_KEY);
  return raw ? JSON.parse(raw) : [];
}
