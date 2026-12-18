/**
 * Optional native modules, loaded with STATIC require() calls.
 *
 * The previous code used `eval('require')(name)`. In Hermes an indirect eval runs in the global scope, where
 * `require` does not exist, so every such call threw "Property 'require' doesn't exist" on a real device: location,
 * camera / image picker, permissions, notifications, Sentry and Bluetooth printing were all silently unavailable
 * (and the ops health check reported "unhealthy"). Metro can only resolve require() calls whose argument is a string
 * literal, so each package is listed explicitly. Packages that may not be installed are wrapped in try/catch, which
 * Expo's Metro config treats as optional dependencies (`allowOptionalDependencies`).
 */
export function requireOptional(name: string): any {
  switch (name) {
    case 'expo-camera': return require('expo-camera');
    case 'expo-task-manager': return require('expo-task-manager');
    case 'expo-location': return require('expo-location');
    case 'expo-image-picker': return require('expo-image-picker');
    case 'expo-notifications': return require('expo-notifications');
    case 'expo-device': return require('expo-device');
    case 'expo-constants': return require('expo-constants');
    case '@sentry/react-native': return require('@sentry/react-native');
    case 'sentry-expo':
      try { return require('sentry-expo'); } catch { throw new Error('sentry-expo is not installed'); }
    case '@react-native-firebase/analytics':
      try { return require('@react-native-firebase/analytics'); } catch { throw new Error('@react-native-firebase/analytics is not installed'); }
    case 'react-native-bluetooth-classic':
      try { return require('react-native-bluetooth-classic'); } catch { throw new Error('react-native-bluetooth-classic is not installed'); }
    default:
      throw new Error(`Optional module "${name}" is not registered in utils/optionalModules.ts`);
  }
}
