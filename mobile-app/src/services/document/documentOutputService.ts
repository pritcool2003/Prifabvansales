/**
 * PDF generation and native share for invoice documents.
 * Uses HTML produced from financial-engine snapshots or server print templates.
 * Never recalculates monetary values.
 */

import { Platform, Share } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { InvoiceDocumentDTO } from './types';
import { renderDocumentHtml } from './documentRenderer';

const SNAPSHOT_PREFIX = 'invoice_doc_snapshot:';

async function getPrintModule() {
  try {
    return require('expo-print');
  } catch {
    throw new Error('expo-print is not available in this build.');
  }
}

async function getSharingModule() {
  try {
    return require('expo-sharing');
  } catch {
    return null;
  }
}

export async function saveDocumentSnapshot(sourceId: string, doc: InvoiceDocumentDTO): Promise<void> {
  if (!sourceId) return;
  await AsyncStorage.setItem(`${SNAPSHOT_PREFIX}${sourceId}`, JSON.stringify(doc));
}

export async function loadDocumentSnapshot(sourceId: string): Promise<InvoiceDocumentDTO | null> {
  if (!sourceId) return null;
  const raw = await AsyncStorage.getItem(`${SNAPSHOT_PREFIX}${sourceId}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as InvoiceDocumentDTO;
  } catch {
    return null;
  }
}

export async function createPdfFromHtml(html: string): Promise<string> {
  const Print = await getPrintModule();
  const result = await Print.printToFileAsync({ html });
  if (!result?.uri) {
    throw new Error('PDF generation did not return a file URI.');
  }
  return result.uri;
}

export async function createPdfFromDocument(
  doc: InvoiceDocumentDTO,
  format: 'a4' | 'thermal' = 'a4'
): Promise<string> {
  const html = renderDocumentHtml(doc, format);
  return createPdfFromHtml(html);
}

export async function sharePdfFile(uri: string, message?: string): Promise<void> {
  const Sharing = await getSharingModule();
  if (Sharing && (await Sharing.isAvailableAsync())) {
    await Sharing.shareAsync(uri, {
      mimeType: 'application/pdf',
      dialogTitle: 'Share Invoice',
      UTI: 'com.adobe.pdf',
    });
    return;
  }

  await Share.share({
    url: uri,
    message: message || 'Invoice PDF',
    title: 'Share Invoice',
  });
}

/**
 * Opens the platform share sheet (WhatsApp, Email, Files, etc.).
 */
export async function shareDocumentHtmlAsPdf(
  html: string,
  options?: { message?: string; documentNo?: string }
): Promise<string> {
  const uri = await createPdfFromHtml(html);
  const label = options?.documentNo ? `Invoice ${options.documentNo}` : 'Invoice';
  const message =
    options?.message ||
    `${label}\n\nAttached PDF is generated from recorded invoice values (no recalculation).`;

  try {
    await sharePdfFile(uri, Platform.OS === 'ios' ? undefined : `${message}\n${uri}`);
  } catch (error) {
    // Fallback: text share without file attachment
    await Share.share({ message: `${message}\n${uri}`, title: label });
  }
  return uri;
}

export async function shareTextFallback(documentNo: string, grandTotal: number): Promise<void> {
  await Share.share({
    title: `Invoice ${documentNo}`,
    message: `Invoice ${documentNo}\nTotal: AED ${Number(grandTotal || 0).toFixed(2)}`,
  });
}
