/**
 * Reference ESC/POS Bluetooth adapter.
 * Vendor SDKs (Sunmi/Zebra/Epson/…) should be separate adapters registered in PrinterFactory.
 */

import { PrinterAdapter } from '../PrinterAdapter';
import {
  DiscoveredPrinter,
  PaperWidthMm,
  PrintError,
  PrintJob,
  PrintResult,
  PrinterCapability,
} from '../types';
import {
  BluetoothTransport,
  OptionalNativeBluetoothTransport,
} from '../transport/BluetoothTransport';
import {
  bytesToBase64,
  encodeInvoiceDocument,
  encodePlainText,
  encodeTestPage,
} from '../escpos/EscPosEncoder';
import { InvoiceDocumentDTO } from '../../document/types';

export class EscPosBluetoothAdapter implements PrinterAdapter {
  readonly type = 'escpos';
  private transport: BluetoothTransport;
  private connected: DiscoveredPrinter | null = null;
  private cancelled = new Set<string>();

  constructor(transport?: BluetoothTransport) {
    this.transport = transport || new OptionalNativeBluetoothTransport();
  }

  getCapabilities(): PrinterCapability {
    return {
      discover: true,
      connect: true,
      disconnect: true,
      printText: true,
      printHtml: false,
      printImages: false,
      printQrCode: true,
      printBarcode: false,
      paperWidthsMm: [58, 80],
      cancelJob: true,
      status: true,
      reconnect: true,
    };
  }

  supportsImages(): boolean {
    return false;
  }

  supportsQRCode(): boolean {
    return true;
  }

  supportsBarcode(): boolean {
    return false;
  }

  supportsPaperWidth(widthMm: PaperWidthMm): boolean {
    return widthMm === 58 || widthMm === 80;
  }

  async discoverPrinters(): Promise<DiscoveredPrinter[]> {
    return this.transport.discover();
  }

  async connect(printer: DiscoveredPrinter): Promise<void> {
    await this.transport.connect(printer.address);
    this.connected = printer;
  }

  async disconnect(): Promise<void> {
    await this.transport.disconnect();
    this.connected = null;
  }

  async reconnect(): Promise<void> {
    if (!this.connected) {
      throw new PrintError('NOT_CONNECTED', 'No previous printer to reconnect.');
    }
    await this.connect(this.connected);
  }

  getConnectedPrinter(): DiscoveredPrinter | null {
    return this.connected;
  }

  async getStatus(): Promise<{ connected: boolean; detail?: string }> {
    const available = await this.transport.isAvailable();
    if (!available) {
      return { connected: false, detail: 'Native Bluetooth module not installed' };
    }
    return {
      connected: this.transport.isConnected(),
      detail: this.connected?.name || this.transport.getConnectedAddress() || undefined,
    };
  }

  async cancelJob(jobId: string): Promise<void> {
    this.cancelled.add(jobId);
  }

  async printTest(paperWidthMm: PaperWidthMm = 80): Promise<PrintResult> {
    const job: PrintJob = {
      id: `test-${Date.now()}`,
      createdAt: Date.now(),
      status: 'printing',
      paperWidthMm,
      attempts: 1,
      plainText: 'TEST',
    };
    const bytes = encodeTestPage(paperWidthMm);
    job.escPosBase64 = bytesToBase64(bytes);
    return this.print(job);
  }

  /**
   * Helper for framework callers that still have a DTO in memory.
   * Encoding uses recorded DTO fields only.
   */
  encodeDocument(doc: InvoiceDocumentDTO, paperWidthMm: PaperWidthMm): Uint8Array {
    return encodeInvoiceDocument(doc, paperWidthMm);
  }

  async print(job: PrintJob): Promise<PrintResult> {
    if (this.cancelled.has(job.id)) {
      throw new PrintError('CANCELLED', `Print job ${job.id} was cancelled.`, false);
    }
    if (!this.transport.isConnected() || !this.connected) {
      throw new PrintError('NOT_CONNECTED', 'Connect a printer before printing.');
    }
    if (!this.supportsPaperWidth(job.paperWidthMm)) {
      throw new PrintError('UNSUPPORTED_CAPABILITY', `Paper width ${job.paperWidthMm}mm not supported.`);
    }

    let bytes: Uint8Array;
    if (job.escPosBase64) {
      bytes = base64ToBytes(job.escPosBase64);
    } else if (job.plainText) {
      bytes = encodePlainText(job.plainText, job.paperWidthMm);
    } else if (job.html) {
      // Fallback: strip to plain text — HTML is for preview/PDF; thermal uses text/ESC POS.
      const plain = job.html
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      bytes = encodePlainText(plain, job.paperWidthMm);
    } else {
      throw new PrintError('CORRUPTED_DATA', 'Print job has no printable payload.', false);
    }

    try {
      await this.transport.write(bytes);
      return {
        ok: true,
        jobId: job.id,
        printerId: this.connected.id,
        message: 'Printed',
      };
    } catch (error: any) {
      if (error instanceof PrintError) throw error;
      throw new PrintError('UNKNOWN', error?.message || 'Print failed.');
    }
  }
}

function base64ToBytes(base64: string): Uint8Array {
  const atobFn = (global as any).atob as ((value: string) => string) | undefined;
  if (typeof atobFn === 'function') {
    const binary = atobFn(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  }
  // Minimal fallback decoder
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const str = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const output: number[] = [];
  for (let i = 0; i < str.length; i += 4) {
    const enc1 = chars.indexOf(str.charAt(i));
    const enc2 = chars.indexOf(str.charAt(i + 1));
    const enc3 = chars.indexOf(str.charAt(i + 2));
    const enc4 = chars.indexOf(str.charAt(i + 3));
    output.push(((enc1 << 2) | (enc2 >> 4)) & 255);
    if (str.charAt(i + 2) !== '=') output.push((((enc2 & 15) << 4) | (enc3 >> 2)) & 255);
    if (str.charAt(i + 3) !== '=') output.push((((enc3 & 3) << 6) | enc4) & 255);
  }
  return new Uint8Array(output);
}
