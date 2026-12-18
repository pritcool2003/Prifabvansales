/**
 * Selects a PrinterAdapter from configuration.
 * Adding a vendor = register here + implement PrinterAdapter. Business code unchanged.
 */

import { PrinterAdapter } from './PrinterAdapter';
import { EscPosBluetoothAdapter } from './adapters/EscPosBluetoothAdapter';
import { NullPrinterAdapter } from './adapters/NullPrinterAdapter';
import { PrinterType } from './types';

type AdapterFactory = () => PrinterAdapter;

const registry: Record<string, AdapterFactory> = {
  escpos: () => new EscPosBluetoothAdapter(),
  null: () => new NullPrinterAdapter(),
  // Future:
  // zebra: () => new ZebraAdapter(),
  // epson: () => new EpsonAdapter(),
  // sunmi: () => new SunmiAdapter(),
  // star: () => new StarAdapter(),
  // bixolon: () => new BixolonAdapter(),
  // usb: () => new UsbEscPosAdapter(),
  // network: () => new NetworkEscPosAdapter(),
  // cloud: () => new CloudPrintAdapter(),
};

export class PrinterFactory {
  static register(type: PrinterType | string, factory: AdapterFactory): void {
    registry[type] = factory;
  }

  static supportedTypes(): string[] {
    return Object.keys(registry);
  }

  static create(printerType: PrinterType | string): PrinterAdapter {
    const factory = registry[printerType];
    if (!factory) {
      return new NullPrinterAdapter(
        `Printer type "${printerType}" is not registered. Register an adapter via PrinterFactory.register().`
      );
    }
    return factory();
  }
}
