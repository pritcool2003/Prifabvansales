/**
 * Optional Bluetooth transport boundary.
 * Native BLE/Classic modules stay behind this interface so Expo Go can fail gracefully.
 */

import { PermissionsAndroid, Platform } from 'react-native';
import { DiscoveredPrinter, PrintError } from '../types';
import { requireOptional } from '../../../utils/optionalModules';

export interface BluetoothTransport {
  isAvailable(): Promise<boolean>;
  ensureEnabled(): Promise<void>;
  discover(): Promise<DiscoveredPrinter[]>;
  connect(address: string): Promise<void>;
  disconnect(): Promise<void>;
  write(bytes: Uint8Array): Promise<void>;
  isConnected(): boolean;
  getConnectedAddress(): string | null;
}

/**
 * Soft transport: uses a dynamically required native module when present.
 * Supported optional packages (any one):
 * - react-native-bluetooth-classic
 * - react-native-ble-plx (write path must be provided by future adapter wiring)
 *
 * Until a native module is installed in a custom build, operations throw
 * NATIVE_MODULE_MISSING with a clear recovery message.
 */
export class OptionalNativeBluetoothTransport implements BluetoothTransport {
  private connectedAddress: string | null = null;
  private classic: any = null;

  private loadClassic(): any {
    if (this.classic !== null) return this.classic;
    if (Platform.OS === 'web') {
      this.classic = false;
      return false;
    }
    try {
      const loaded = requireOptional('react-native-bluetooth-classic');
      // the package exports its API as the ES default export; older builds exposed it directly
      this.classic = loaded?.default ?? loaded;
      return this.classic;
    } catch {
      this.classic = false;
      return false;
    }
  }

  async isAvailable(): Promise<boolean> {
    if (Platform.OS === 'web') return false;
    return Boolean(this.loadClassic());
  }

  async ensureEnabled(): Promise<void> {
    if (Platform.OS === 'web') {
      throw new PrintError('WEB_UNSUPPORTED', 'Bluetooth printing is not supported on web.', false);
    }
    const mod = this.loadClassic();
    if (!mod) {
      throw new PrintError(
        'NATIVE_MODULE_MISSING',
        'No Bluetooth native module found. Use a custom native build with react-native-bluetooth-classic (or register another adapter).',
        false
      );
    }
    await this.ensurePermissions();
    try {
      const enabled = await mod.isBluetoothEnabled();
      if (!enabled) {
        throw new PrintError('BLUETOOTH_DISABLED', 'Bluetooth is disabled. Enable Bluetooth and try again.');
      }
    } catch (error: any) {
      if (error instanceof PrintError) throw error;
      if (String(error?.message || '').toLowerCase().includes('permission')) {
        throw new PrintError('PERMISSION_DENIED', 'Bluetooth permission denied.');
      }
      throw new PrintError('UNKNOWN', error?.message || 'Unable to verify Bluetooth state.');
    }
  }

  /** Android 12+ asks for the runtime "Nearby devices" permissions before any scan or connection. */
  private async ensurePermissions(): Promise<void> {
    if (Platform.OS !== 'android' || Number(Platform.Version) < 31) return;
    const wanted = [PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT, PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN].filter(Boolean);
    const result = await PermissionsAndroid.requestMultiple(wanted as any);
    if (Object.values(result).some((v) => v !== PermissionsAndroid.RESULTS.GRANTED)) {
      throw new PrintError('PERMISSION_DENIED', 'Allow "Nearby devices" for Vansales to print over Bluetooth.');
    }
  }

  async discover(): Promise<DiscoveredPrinter[]> {
    await this.ensureEnabled();
    const mod = this.loadClassic();
    const bonded = (await mod.getBondedDevices?.()) || [];
    const discovered = (await mod.startDiscovery?.().catch(() => [])) || [];
    const bondedAddresses = new Set(bonded.map((d: any) => String(d.address || d.id || '')));
    const merged = [...bonded, ...discovered];
    const byAddress = new Map<string, DiscoveredPrinter>();
    for (const device of merged) {
      const address = String(device.address || device.id || '');
      if (!address) continue;
      byAddress.set(address, {
        id: address,
        name: String(device.name || device.deviceName || 'Bluetooth Printer'),
        address,
        transport: 'bluetooth',
        isPaired: Boolean(device.bonded || device.paired || bondedAddresses.has(address)),
      });
    }
    return [...byAddress.values()];
  }

  async connect(address: string): Promise<void> {
    await this.ensureEnabled();
    const mod = this.loadClassic();
    try {
      // RFCOMM serial link with binary-safe delimiter handling, the usual profile of 58/80 mm ESC/POS printers
      await mod.connectToDevice(address, { connectorType: 'rfcomm', delimiter: '', charset: 'ascii' });
      this.connectedAddress = address;
    } catch (error: any) {
      this.connectedAddress = null;
      throw new PrintError(
        'PRINTER_UNAVAILABLE',
        error?.message || `Unable to connect to printer ${address}.`
      );
    }
  }

  async disconnect(): Promise<void> {
    const mod = this.loadClassic();
    if (!mod) {
      this.connectedAddress = null;
      return;
    }
    try {
      if (this.connectedAddress) {
        await mod.disconnectFromDevice?.(this.connectedAddress);
      } else {
        await mod.disconnect?.();
      }
    } finally {
      this.connectedAddress = null;
    }
  }

  async write(bytes: Uint8Array): Promise<void> {
    if (!this.connectedAddress) {
      throw new PrintError('NOT_CONNECTED', 'No printer connected.');
    }
    const mod = this.loadClassic();
    if (!mod) {
      throw new PrintError('NATIVE_MODULE_MISSING', 'Bluetooth native module missing.', false);
    }
    try {
      // Most classic modules accept base64 or string; prefer base64 binary.
      const base64 = Buffer.from(bytes).toString('base64');
      if (typeof mod.writeToDevice === 'function') {
        await mod.writeToDevice(this.connectedAddress, base64, 'base64');
      } else if (typeof mod.write === 'function') {
        await mod.write(base64);
      } else {
        throw new PrintError('UNSUPPORTED_CAPABILITY', 'Bluetooth module cannot write binary data.', false);
      }
    } catch (error: any) {
      if (error instanceof PrintError) throw error;
      throw new PrintError('PRINTER_DISCONNECTED', error?.message || 'Write to printer failed.');
    }
  }

  isConnected(): boolean {
    return Boolean(this.connectedAddress);
  }

  getConnectedAddress(): string | null {
    return this.connectedAddress;
  }
}

/** Tiny Buffer polyfill for RN when global Buffer is absent. */
const Buffer = (global as any).Buffer || {
  from(bytes: Uint8Array): { toString(enc: string): string } {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    let result = '';
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes as any);
    for (let i = 0; i < data.length; i += 3) {
      const a = data[i];
      const b = data[i + 1];
      const c = data[i + 2];
      const bitmap = (a << 16) | ((b || 0) << 8) | (c || 0);
      result += chars.charAt((bitmap >> 18) & 63);
      result += chars.charAt((bitmap >> 12) & 63);
      result += i + 1 < data.length ? chars.charAt((bitmap >> 6) & 63) : '=';
      result += i + 2 < data.length ? chars.charAt(bitmap & 63) : '=';
    }
    return {
      toString() {
        return result;
      },
    };
  },
};
