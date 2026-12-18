import { NativeModules, Platform } from 'react-native';
import { schema } from './schema';
import { migrations } from './migrations';

const onSetUpError = (error: Error) => {
  console.error('Database setup error:', error);
};

function createSqliteAdapter() {
  const SQLiteAdapter = require('@nozbe/watermelondb/adapters/sqlite').default;
  return new SQLiteAdapter({
    schema,
    migrations,
    // Bridge mode is more stable on Expo SDK 54 / RN 0.81 than JSI for WatermelonDB 0.28
    jsi: false,
    onSetUpError,
  });
}

function createLokiAdapter() {
  const LokiJSAdapter = require('@nozbe/watermelondb/adapters/lokijs').default;
  return new LokiJSAdapter({
    schema,
    migrations,
    dbName: 'vansales_expo_go',
    useWebWorker: false,
    useIncrementalIndexedDB: false,
    onSetUpError,
  });
}

function createAdapter() {
  if (Platform.OS === 'web') {
    return createLokiAdapter();
  }

  const hasNativeBridge = Boolean(
    NativeModules.DatabaseBridge || NativeModules.WMDatabaseBridge
  );

  if (hasNativeBridge) {
    try {
      return createSqliteAdapter();
    } catch (sqliteError) {
      console.warn('SQLiteAdapter init failed, falling back to LokiJS:', sqliteError);
    }
  } else {
    console.warn(
      'WatermelonDB native SQLite bridge unavailable. Using LokiJS fallback.'
    );
  }

  try {
    return createLokiAdapter();
  } catch (lokiError) {
    console.error('LokiJSAdapter init failed:', lokiError);
    // Last resort: still try SQLite even if bridge detection failed
    return createSqliteAdapter();
  }
}

export const adapter = createAdapter();
