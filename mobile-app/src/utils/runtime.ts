import { Platform } from 'react-native';

function getExpoAppOwnership() {
  try {
    const Constants = require('expo-constants').default;
    return Constants?.appOwnership;
  } catch (_error) {
    return undefined;
  }
}

export const isExpoGo = Platform.OS !== 'web' && getExpoAppOwnership() === 'expo';
export const supportsNativeBackgroundTasks = Platform.OS !== 'web' && !isExpoGo;
export const supportsWatermelonNativeStorage = Platform.OS !== 'web' && !isExpoGo;
