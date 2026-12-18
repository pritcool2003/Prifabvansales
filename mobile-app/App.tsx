import React, { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { Provider } from 'react-redux';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { store } from './src/store';
import AppNavigator from './src/navigation/AppNavigator';
import { AuthProvider } from './src/contexts/AuthContext';
import { registerBackgroundSync } from './src/services/backgroundSync';
import { AppErrorBoundary } from './src/components/feedback/AppErrorBoundary';
import { opsService } from './src/services/ops';
import { LanguageProvider } from './src/i18n';
import { AppLockGate } from './src/components/security/AppLockGate';

// Ensure the task is defined in the global scope for OS-level suspension recovery
import './src/services/backgroundSync';

const navigationRef = createNavigationContainerRef();
let currentRouteName = '';
const ReduxProvider = Provider as unknown as React.ComponentType<{
  store: typeof store;
  children: React.ReactNode;
}>;

export default function App() {
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const result = await opsService.bootstrap();
        if (cancelled) return;
        opsService.trackEvent('app_started', {
          health: result.health.overall,
          recovery_attempted: result.recovery.attempted,
        });
      } catch (error) {
        opsService.captureException(error, { phase: 'ops_bootstrap' });
        await opsService.recordCrash({
          category: 'startup',
          reason: 'bootstrap_failed',
          message: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined,
        });
      }

      try {
        require('react-native-gesture-handler');
      } catch (e) {
        opsService.log.warn('Gesture handler initialization optional', {
          message: e instanceof Error ? e.message : String(e),
        });
      }

      registerBackgroundSync().catch((err) => {
        opsService.log.error('Sync registration failed', {
          message: err instanceof Error ? err.message : String(err),
        });
        opsService
          .recordCrash({
            category: 'sync',
            reason: 'background_sync_registration',
            message: err instanceof Error ? err.message : String(err),
          })
          .catch(() => undefined);
      });
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <ReduxProvider store={store}>
      <LanguageProvider>
      <SafeAreaProvider>
        <NavigationContainer
          ref={navigationRef}
          onReady={() => {
            currentRouteName = navigationRef.getCurrentRoute()?.name || '';
            if (currentRouteName) {
              opsService.trackScreenView(currentRouteName);
            }
          }}
          onStateChange={() => {
            const nextRoute = navigationRef.getCurrentRoute()?.name || '';
            if (nextRoute && nextRoute !== currentRouteName) {
              currentRouteName = nextRoute;
              opsService.trackScreenView(nextRoute);
            }
          }}
        >
          <AuthProvider>
            <AppErrorBoundary>
              <AppLockGate>
                <AppNavigator />
              </AppLockGate>
            </AppErrorBoundary>
            <StatusBar style="auto" />
          </AuthProvider>
        </NavigationContainer>
      </SafeAreaProvider>
      </LanguageProvider>
    </ReduxProvider>
  );
}
