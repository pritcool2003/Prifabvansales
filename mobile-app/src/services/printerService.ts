/**
 * Backward-compatible entry point.
 * Prefer importing from `services/printing`.
 */

export {
  printerService,
  EnterprisePrinterService,
  PrinterFactory,
  PrintError,
} from './printing';

export type {
  DiscoveredPrinter,
  PrinterConfiguration,
  PrintJob,
  PrintResult,
  PrinterCapability,
  PaperWidthMm,
} from './printing';

/** @deprecated Use printerService from services/printing */
export { printerService as thermalPrinter } from './printing';

/**
 * Legacy class shape kept for any existing imports of PrinterService.
 * New code should use EnterprisePrinterService / printerService.
 */
export { EnterprisePrinterService as PrinterService } from './printing';
