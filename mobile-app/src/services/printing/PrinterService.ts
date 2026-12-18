/**
 * Enterprise PrinterService facade.
 * Screens talk only to this service — never to vendor SDKs or adapters directly.
 */

import { Platform } from 'react-native';
import { InvoiceDocumentDTO } from '../document/types';
import { renderDocumentHtml } from '../document/documentRenderer';
import { PrinterAdapter } from './PrinterAdapter';
import { PrinterFactory } from './PrinterFactory';
import { PrintQueue } from './PrintQueue';
import { loadPrinterConfiguration, savePrinterConfiguration } from './printerConfig';
import {
  DiscoveredPrinter,
  PaperWidthMm,
  PrintError,
  PrintJob,
  PrintResult,
  PrinterConfiguration,
} from './types';
import { EscPosBluetoothAdapter } from './adapters/EscPosBluetoothAdapter';
import { bytesToBase64, encodeInvoiceDocument, encodePlainText } from './escpos/EscPosEncoder';

function createJobId(): string {
  return `print_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export class EnterprisePrinterService {
  private static instance: EnterprisePrinterService;
  private adapter: PrinterAdapter | null = null;
  private config: PrinterConfiguration | null = null;
  private queue = new PrintQueue();
  private processing = false;

  static getInstance(): EnterprisePrinterService {
    if (!EnterprisePrinterService.instance) {
      EnterprisePrinterService.instance = new EnterprisePrinterService();
    }
    return EnterprisePrinterService.instance;
  }

  async initialize(): Promise<PrinterConfiguration> {
    this.config = await loadPrinterConfiguration();
    this.queue.setMaxSize(this.config.maxQueueSize);
    this.adapter = PrinterFactory.create(this.config.printerType);
    return this.config;
  }

  private async ensureReady(): Promise<{ adapter: PrinterAdapter; config: PrinterConfiguration }> {
    if (Platform.OS === 'web') {
      throw new PrintError('WEB_UNSUPPORTED', 'Thermal printing is not supported on web.', false);
    }
    if (!this.config || !this.adapter) {
      await this.initialize();
    }
    return { adapter: this.adapter!, config: this.config! };
  }

  async getConfiguration(): Promise<PrinterConfiguration> {
    if (!this.config) await this.initialize();
    return { ...this.config! };
  }

  async updateConfiguration(patch: Partial<PrinterConfiguration>): Promise<PrinterConfiguration> {
    this.config = await savePrinterConfiguration(patch);
    this.queue.setMaxSize(this.config.maxQueueSize);
    if (patch.printerType) {
      this.adapter = PrinterFactory.create(this.config.printerType);
    }
    return this.config;
  }

  getQueue(): PrintQueue {
    return this.queue;
  }

  async discoverPrinters(): Promise<DiscoveredPrinter[]> {
    const { adapter } = await this.ensureReady();
    return adapter.discoverPrinters();
  }

  async connect(printer: DiscoveredPrinter): Promise<void> {
    const { adapter } = await this.ensureReady();
    await adapter.connect(printer);
    await this.updateConfiguration({
      defaultPrinterId: printer.id,
      defaultPrinterAddress: printer.address,
      defaultPrinterName: printer.name,
    });
  }

  async disconnect(): Promise<void> {
    const { adapter } = await this.ensureReady();
    await adapter.disconnect();
  }

  async reconnectDefault(): Promise<void> {
    const { adapter, config } = await this.ensureReady();
    if (config.defaultPrinterAddress) {
      await adapter.connect({
        id: config.defaultPrinterId || config.defaultPrinterAddress,
        name: config.defaultPrinterName || 'Default Printer',
        address: config.defaultPrinterAddress,
        transport: 'bluetooth',
      });
      return;
    }
    await adapter.reconnect();
  }

  async getStatus() {
    const { adapter } = await this.ensureReady();
    return adapter.getStatus();
  }

  async printTest(paperWidthMm?: PaperWidthMm): Promise<PrintResult> {
    const { adapter, config } = await this.ensureReady();
    await this.ensureConnected(adapter, config);
    return adapter.printTest(paperWidthMm || config.paperWidthMm);
  }

  /**
   * Primary business entry: print a financial snapshot DTO.
   * Uses the same document renderer family as Preview/PDF (values identical).
   */
  async printDocument(
    doc: InvoiceDocumentDTO,
    options?: { paperWidthMm?: PaperWidthMm; enqueueIfOffline?: boolean }
  ): Promise<PrintResult> {
    const { adapter, config } = await this.ensureReady();
    const paperWidthMm = options?.paperWidthMm || config.paperWidthMm;
    const html = renderDocumentHtml(doc, 'thermal', paperWidthMm);
    const bytes = encodeInvoiceDocument(doc, paperWidthMm);

    const job: PrintJob = {
      id: createJobId(),
      createdAt: Date.now(),
      status: 'queued',
      documentNo: doc.documentNo,
      html,
      plainText: undefined,
      escPosBase64: bytesToBase64(bytes),
      paperWidthMm,
      attempts: 0,
    };

    try {
      await this.ensureConnected(adapter, config);
      return await this.executeJob(adapter, config, job);
    } catch (error: any) {
      if (options?.enqueueIfOffline !== false && error instanceof PrintError && error.recoverable) {
        this.queue.enqueue({
          ...job,
          status: 'queued',
          lastError: error.message,
          lastErrorCode: error.code,
        });
        return {
          ok: false,
          jobId: job.id,
          errorCode: error.code,
          message: `Queued for retry: ${error.message}`,
        };
      }
      throw error;
    }
  }

  async printHtml(
    html: string,
    options?: { documentNo?: string; paperWidthMm?: PaperWidthMm; plainText?: string }
  ): Promise<PrintResult> {
    const { adapter, config } = await this.ensureReady();
    const paperWidthMm = options?.paperWidthMm || config.paperWidthMm;
    const plain = options?.plainText || stripHtml(html);
    const job: PrintJob = {
      id: createJobId(),
      createdAt: Date.now(),
      status: 'queued',
      documentNo: options?.documentNo,
      html,
      plainText: plain,
      escPosBase64: bytesToBase64(encodePlainText(plain, paperWidthMm)),
      paperWidthMm,
      attempts: 0,
    };
    await this.ensureConnected(adapter, config);
    return this.executeJob(adapter, config, job);
  }

  async processQueue(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      const { adapter, config } = await this.ensureReady();
      let job = this.queue.nextQueued();
      while (job) {
        try {
          await this.ensureConnected(adapter, config);
          await this.executeJob(adapter, config, job);
          this.queue.update(job.id, { status: 'completed', lastError: undefined });
        } catch (error: any) {
          const attempts = (job.attempts || 0) + 1;
          const code = error instanceof PrintError ? error.code : 'UNKNOWN';
          if (attempts < config.maxRetries && (!(error instanceof PrintError) || error.recoverable)) {
            this.queue.update(job.id, {
              status: 'retrying',
              attempts,
              lastError: error?.message || 'Retrying',
              lastErrorCode: code,
            });
            await delay(config.retryDelayMs);
          } else {
            this.queue.update(job.id, {
              status: 'failed',
              attempts,
              lastError: error?.message || 'Failed',
              lastErrorCode: code,
            });
          }
        }
        job = this.queue.nextQueued();
      }
    } finally {
      this.processing = false;
    }
  }

  async cancelJob(jobId: string): Promise<void> {
    const { adapter } = await this.ensureReady();
    await adapter.cancelJob(jobId);
    this.queue.update(jobId, { status: 'cancelled' });
  }

  /** @deprecated Prefer printDocument / printHtml. Kept for legacy thermalPrinter callers. */
  async scanForPrinters(): Promise<DiscoveredPrinter[]> {
    return this.discoverPrinters();
  }

  private async ensureConnected(adapter: PrinterAdapter, config: PrinterConfiguration): Promise<void> {
    const status = await adapter.getStatus();
    if (status.connected) return;
    if (config.autoReconnect && config.defaultPrinterAddress) {
      await this.reconnectDefault();
      return;
    }
    throw new PrintError('NOT_CONNECTED', 'No printer connected. Discover and connect a printer first.');
  }

  private async executeJob(
    adapter: PrinterAdapter,
    _config: PrinterConfiguration,
    job: PrintJob
  ): Promise<PrintResult> {
    this.queue.update(job.id, { status: 'printing', attempts: (job.attempts || 0) + 1 });
    // Prefer typed ESC/POS adapter helper when available for DTO fidelity.
    if (adapter instanceof EscPosBluetoothAdapter && job.escPosBase64) {
      const result = await adapter.print({ ...job, status: 'printing' });
      this.queue.update(job.id, { status: result.ok ? 'completed' : 'failed' });
      return result;
    }
    const result = await adapter.print({ ...job, status: 'printing' });
    this.queue.update(job.id, { status: result.ok ? 'completed' : 'failed' });
    return result;
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|table|h1|h2)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const printerService = EnterprisePrinterService.getInstance();
