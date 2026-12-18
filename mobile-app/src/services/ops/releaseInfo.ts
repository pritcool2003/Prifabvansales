import { Platform } from 'react-native';
import { ReleaseInfo } from './types';

export function resolveReleaseInfo(): ReleaseInfo {
  let version = '1.0.0';
  let channel = 'unknown';
  try {
    const Constants = require('expo-constants').default;
    version =
      Constants?.expoConfig?.version ||
      Constants?.nativeAppVersion ||
      process.env.EXPO_PUBLIC_APP_VERSION ||
      version;
    channel =
      Constants?.expoConfig?.extra?.eas?.channel ||
      process.env.EXPO_PUBLIC_RELEASE_CHANNEL ||
      (__DEV__ ? 'development' : 'production');
  } catch {
    version = process.env.EXPO_PUBLIC_APP_VERSION || version;
    channel = process.env.EXPO_PUBLIC_RELEASE_CHANNEL || (__DEV__ ? 'development' : 'production');
  }

  const environment = process.env.EXPO_PUBLIC_APP_ENV || (__DEV__ ? 'development' : 'production');
  const name = `vansales-executive@${version}+${Platform.OS}`;

  return {
    name,
    version,
    channel,
    environment,
    dist: process.env.EXPO_PUBLIC_SENTRY_DIST || version,
  };
}
