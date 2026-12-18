/**
 * Vendor-agnostic printer adapter contract.
 * Business screens must never import vendor SDKs — only PrinterService.
 */

import {
  DiscoveredPrinter,
  PaperWidthMm,
  PrintError,
  PrintJob,
  PrintResult,
  PrinterCapability,
} from './types';

export interface PrinterAdapter {
  readonly type: string;

  discoverPrinters(): Promise<DiscoveredPrinter[]>;
  connect(printer: DiscoveredPrinter): Promise<void>;
  disconnect(): Promise<void>;
  reconnect(): Promise<void>;
  print(job: PrintJob): Promise<PrintResult>;
  printTest(paperWidthMm?: PaperWidthMm): Promise<PrintResult>;
  getStatus(): Promise<{ connected: boolean; detail?: string }>;
  getCapabilities(): PrinterCapability;
  supportsImages(): boolean;
  supportsQRCode(): boolean;
  supportsBarcode(): boolean;
  supportsPaperWidth(widthMm: PaperWidthMm): boolean;
  cancelJob(jobId: string): Promise<void>;
  getConnectedPrinter(): DiscoveredPrinter | null;
}

export function assertCapability(adapter: PrinterAdapter, capability: keyof PrinterCapability): void {
  const caps = adapter.getCapabilities();
  const value = caps[capability];
  const enabled = typeof value === 'boolean' ? value : Array.isArray(value) ? value.length > 0 : Boolean(value);
  if (!enabled) {
    throw new PrintError(
      'UNSUPPORTED_CAPABILITY',
      `Printer adapter "${adapter.type}" does not support ${String(capability)}.`,
      false
    );
  }
}
