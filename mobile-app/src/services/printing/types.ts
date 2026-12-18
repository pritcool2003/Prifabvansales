/**
 * Enterprise Printing Framework — shared models.
 * No financial calculations live here.
 */

export type PrinterType =
  | 'escpos'
  | 'zebra'
  | 'epson'
  | 'sunmi'
  | 'star'
  | 'bixolon'
  | 'usb'
  | 'network'
  | 'cloud'
  | 'null';

export type PaperWidthMm = 58 | 80;

export type PrintJobStatus =
  | 'queued'
  | 'printing'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'retrying';

export type PrintErrorCode =
  | 'BLUETOOTH_DISABLED'
  | 'PERMISSION_DENIED'
  | 'PRINTER_UNAVAILABLE'
  | 'PRINTER_DISCONNECTED'
  | 'OUT_OF_PAPER'
  | 'TIMEOUT'
  | 'UNSUPPORTED_CAPABILITY'
  | 'CANCELLED'
  | 'CORRUPTED_DATA'
  | 'QUEUE_OVERFLOW'
  | 'NATIVE_MODULE_MISSING'
  | 'WEB_UNSUPPORTED'
  | 'NOT_CONNECTED'
  | 'UNKNOWN';

export interface PrinterCapability {
  discover: boolean;
  connect: boolean;
  disconnect: boolean;
  printText: boolean;
  printHtml: boolean;
  printImages: boolean;
  printQrCode: boolean;
  printBarcode: boolean;
  paperWidthsMm: PaperWidthMm[];
  cancelJob: boolean;
  status: boolean;
  reconnect: boolean;
}

export interface DiscoveredPrinter {
  id: string;
  name: string;
  address: string;
  transport: 'bluetooth' | 'usb' | 'network' | 'cloud' | 'unknown';
  isPaired?: boolean;
  meta?: Record<string, string | number | boolean | undefined>;
}

export interface PrinterConfiguration {
  printerType: PrinterType;
  defaultPrinterId?: string;
  defaultPrinterAddress?: string;
  defaultPrinterName?: string;
  paperWidthMm: PaperWidthMm;
  autoReconnect: boolean;
  maxQueueSize: number;
  maxRetries: number;
  retryDelayMs: number;
}

export interface PrintJob {
  id: string;
  createdAt: number;
  status: PrintJobStatus;
  documentNo?: string;
  /** Pre-rendered payload — never recalculated financials. */
  html?: string;
  plainText?: string;
  escPosBase64?: string;
  paperWidthMm: PaperWidthMm;
  attempts: number;
  lastError?: string;
  lastErrorCode?: PrintErrorCode;
}

export interface PrintResult {
  ok: boolean;
  jobId: string;
  printerId?: string;
  message?: string;
  errorCode?: PrintErrorCode;
}

export class PrintError extends Error {
  code: PrintErrorCode;
  recoverable: boolean;

  constructor(code: PrintErrorCode, message: string, recoverable = true) {
    super(message);
    this.name = 'PrintError';
    this.code = code;
    this.recoverable = recoverable;
  }
}

export const DEFAULT_PRINTER_CONFIGURATION: PrinterConfiguration = {
  printerType: 'escpos',
  paperWidthMm: 80,
  autoReconnect: true,
  maxQueueSize: 25,
  maxRetries: 3,
  retryDelayMs: 1500,
};

export const DEFAULT_CAPABILITIES: PrinterCapability = {
  discover: false,
  connect: false,
  disconnect: false,
  printText: false,
  printHtml: false,
  printImages: false,
  printQrCode: false,
  printBarcode: false,
  paperWidthsMm: [58, 80],
  cancelJob: false,
  status: false,
  reconnect: false,
};
