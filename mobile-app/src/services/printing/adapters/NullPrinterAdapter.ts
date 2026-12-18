/**
 * Null adapter — used when configuration requests an unimplemented vendor type.
 * Fails clearly without crashing business flows.
 */

import { PrinterAdapter } from '../PrinterAdapter';
import {
  DEFAULT_CAPABILITIES,
  DiscoveredPrinter,
  PaperWidthMm,
  PrintError,
  PrintJob,
  PrintResult,
  PrinterCapability,
} from '../types';

export class NullPrinterAdapter implements PrinterAdapter {
  readonly type = 'null';
  private reason: string;

  constructor(reason = 'No printer adapter configured for this printer type.') {
    this.reason = reason;
  }

  getCapabilities(): PrinterCapability {
    return { ...DEFAULT_CAPABILITIES };
  }

  supportsImages(): boolean {
    return false;
  }
  supportsQRCode(): boolean {
    return false;
  }
  supportsBarcode(): boolean {
    return false;
  }
  supportsPaperWidth(_widthMm: PaperWidthMm): boolean {
    return false;
  }

  async discoverPrinters(): Promise<DiscoveredPrinter[]> {
    throw new PrintError('UNSUPPORTED_CAPABILITY', this.reason, false);
  }
  async connect(): Promise<void> {
    throw new PrintError('UNSUPPORTED_CAPABILITY', this.reason, false);
  }
  async disconnect(): Promise<void> {
    return;
  }
  async reconnect(): Promise<void> {
    throw new PrintError('UNSUPPORTED_CAPABILITY', this.reason, false);
  }
  async print(_job: PrintJob): Promise<PrintResult> {
    throw new PrintError('UNSUPPORTED_CAPABILITY', this.reason, false);
  }
  async printTest(): Promise<PrintResult> {
    throw new PrintError('UNSUPPORTED_CAPABILITY', this.reason, false);
  }
  async getStatus() {
    return { connected: false, detail: this.reason };
  }
  async cancelJob(): Promise<void> {
    return;
  }
  getConnectedPrinter(): DiscoveredPrinter | null {
    return null;
  }
}
