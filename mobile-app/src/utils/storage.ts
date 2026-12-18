import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isExpoGo } from './runtime';

/**
 * M4.4.5B-S2.0 C1: credential storage with ONE explicitly selected store per runtime and NO cross-store fallback.
 *
 *   native-secure  standalone / dev-client iOS and Android: SecureStore only. A read, write or delete failure is a typed
 *                  CredentialStorageError; a failed read is NEVER reported as a missing value (null), and nothing is ever read from,
 *                  written to or removed from AsyncStorage for these keys.
 *   expo-go-dev    Expo Go (development only): AsyncStorage, i.e. plaintext. Expo Go cannot use the app's SecureStore configuration.
 *   web            localStorage, plus the existing one-time hash hand-over and cookie read (unchanged).
 *
 * The three-method API (getItemAsync / setItemAsync / deleteItemAsync) is unchanged; only failures behave differently on native.
 * This wrapper is used for the credential keys only (auth_token, refresh_token, auth_user).
 */
export type StorageMode = 'native-secure' | 'expo-go-dev' | 'web';
export const storageMode: StorageMode = Platform.OS === 'web' ? 'web' : isExpoGo ? 'expo-go-dev' : 'native-secure';

export type CredentialStorageOperation = 'read' | 'write' | 'delete';
export const CREDENTIAL_STORAGE_UNAVAILABLE = 'CREDENTIAL_STORAGE_UNAVAILABLE';

const VERB: Record<CredentialStorageOperation, string> = { read: 'read', write: 'save', delete: 'remove' };

/** A credential store operation failed. The message names the key, never a value. */
export class CredentialStorageError extends Error {
    code = CREDENTIAL_STORAGE_UNAVAILABLE;
    operation: CredentialStorageOperation;
    key: string;
    mode: StorageMode;
    cause?: unknown;

    constructor(operation: CredentialStorageOperation, key: string, mode: StorageMode, cause?: unknown) {
        super(`Secure storage on this device could not ${VERB[operation]} "${key}".`);
        this.name = 'CredentialStorageError';
        this.operation = operation;
        this.key = key;
        this.mode = mode;
        this.cause = cause;
    }
}

/** Recognised by code, so it is also detected after another layer wrapped it (e.g. the API client's `details.code`). */
export function isCredentialStorageError(error: unknown): boolean {
    const e = error as any;
    return !!e && (e.code === CREDENTIAL_STORAGE_UNAVAILABLE || e.details?.code === CREDENTIAL_STORAGE_UNAVAILABLE);
}

async function secureStoreOperation<T>(operation: CredentialStorageOperation, key: string, task: (SecureStore: any) => Promise<T>): Promise<T> {
    let SecureStore: any;
    try {
        SecureStore = require('expo-secure-store');
    } catch (cause) {
        throw new CredentialStorageError(operation, key, 'native-secure', cause);
    }
    try {
        return await task(SecureStore);
    } catch (cause) {
        throw new CredentialStorageError(operation, key, 'native-secure', cause);
    }
}

async function expoGoOperation<T>(operation: CredentialStorageOperation, key: string, task: () => Promise<T>): Promise<T> {
    try {
        return await task();
    } catch (cause) {
        throw new CredentialStorageError(operation, key, 'expo-go-dev', cause);
    }
}

function getCookieValue(key: string): string | null {
    if (typeof document === 'undefined') return null;
    const encodedKey = `${encodeURIComponent(key)}=`;
    const cookie = document.cookie
        .split('; ')
        .find((item) => item.startsWith(encodedKey));
    return cookie ? decodeURIComponent(cookie.slice(encodedKey.length)) : null;
}

function consumeHashValue(key: string): string | null {
    if (typeof window === 'undefined' || !window.location.hash) return null;
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const value = params.get(key);
    if (!value) return null;

    localStorage.setItem(key, value);
    params.delete(key);
    const nextHash = params.toString();
    const nextUrl = `${window.location.pathname}${window.location.search}${nextHash ? `#${nextHash}` : ''}`;
    window.history.replaceState({}, document.title, nextUrl);
    return value;
}

const storage = {
    /** The stored value, or null ONLY when the store reports no entry. On native a failed read rejects with CredentialStorageError. */
    async getItemAsync(key: string): Promise<string | null> {
        if (storageMode === 'web') {
            return consumeHashValue(key) || localStorage.getItem(key) || getCookieValue(key);
        }
        if (storageMode === 'expo-go-dev') {
            return expoGoOperation('read', key, () => AsyncStorage.getItem(key));
        }
        return secureStoreOperation('read', key, async (SecureStore) => {
            const value = await SecureStore.getItemAsync(key);
            if (value === null) return null;
            if (typeof value !== 'string') throw new Error('SecureStore returned an indeterminate value');
            return value;
        });
    },

    async setItemAsync(key: string, value: string): Promise<void> {
        if (storageMode === 'web') {
            localStorage.setItem(key, value);
            return;
        }
        if (storageMode === 'expo-go-dev') {
            await expoGoOperation('write', key, () => AsyncStorage.setItem(key, value));
            return;
        }
        await secureStoreOperation('write', key, (SecureStore) => SecureStore.setItemAsync(key, value));
    },

    async deleteItemAsync(key: string): Promise<void> {
        if (storageMode === 'web') {
            localStorage.removeItem(key);
            return;
        }
        if (storageMode === 'expo-go-dev') {
            await expoGoOperation('delete', key, () => AsyncStorage.removeItem(key));
            return;
        }
        await secureStoreOperation('delete', key, (SecureStore) => SecureStore.deleteItemAsync(key));
    },
};

export default storage;
