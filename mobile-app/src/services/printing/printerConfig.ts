/**
 * Persistent printer configuration (company/device level).
 * Future: sync companySettings.printerType from backend.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  DEFAULT_PRINTER_CONFIGURATION,
  PaperWidthMm,
  PrinterConfiguration,
  PrinterType,
} from './types';

const CONFIG_KEY = 'printing:configuration:v1';

export async function loadPrinterConfiguration(): Promise<PrinterConfiguration> {
  try {
    const raw = await AsyncStorage.getItem(CONFIG_KEY);
    if (!raw) return { ...DEFAULT_PRINTER_CONFIGURATION };
    const parsed = JSON.parse(raw) as Partial<PrinterConfiguration>;
    return {
      ...DEFAULT_PRINTER_CONFIGURATION,
      ...parsed,
      paperWidthMm: (parsed.paperWidthMm === 58 ? 58 : 80) as PaperWidthMm,
      printerType: (parsed.printerType || 'escpos') as PrinterType,
    };
  } catch {
    return { ...DEFAULT_PRINTER_CONFIGURATION };
  }
}

export async function savePrinterConfiguration(
  patch: Partial<PrinterConfiguration>
): Promise<PrinterConfiguration> {
  const current = await loadPrinterConfiguration();
  const next: PrinterConfiguration = {
    ...current,
    ...patch,
  };
  await AsyncStorage.setItem(CONFIG_KEY, JSON.stringify(next));
  return next;
}
