/**
 * ESC/POS byte encoder for InvoiceDocumentDTO / plain text.
 * Formats only — never recalculates monetary values.
 */

import { InvoiceDocumentDTO } from '../../document/types';
import { PaperWidthMm } from '../types';

const ESC = 0x1b;
const GS = 0x1d;

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function text(value: string): Uint8Array {
  // ESC/POS printers commonly expect CP437/ASCII; keep printable ASCII + newlines.
  const normalized = String(value || '')
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '?')
    .replace(/\r\n/g, '\n');
  const bytes = new Uint8Array(normalized.length);
  for (let i = 0; i < normalized.length; i += 1) {
    bytes[i] = normalized.charCodeAt(i);
  }
  return bytes;
}

function cmd(...bytes: number[]): Uint8Array {
  return new Uint8Array(bytes);
}

function money(value: number, currency = 'AED'): string {
  return `${currency} ${Number(value || 0).toFixed(2)}`;
}

function lineWidth(paperWidthMm: PaperWidthMm): number {
  return paperWidthMm === 58 ? 32 : 48;
}

function padLine(left: string, right: string, width: number): string {
  const l = String(left || '');
  const r = String(right || '');
  const space = Math.max(1, width - l.length - r.length);
  return `${l}${' '.repeat(space)}${r}`.slice(0, width);
}

export function encodeTestPage(paperWidthMm: PaperWidthMm = 80): Uint8Array {
  const width = lineWidth(paperWidthMm);
  const divider = '-'.repeat(width);
  return concat([
    cmd(ESC, 0x40), // init
    cmd(ESC, 0x61, 0x01), // center
    text('VANSALES PRINT TEST\n'),
    cmd(ESC, 0x61, 0x00),
    text(`${divider}\n`),
    text(`Paper: ${paperWidthMm}mm\n`),
    text(`Time: ${new Date().toISOString()}\n`),
    text(`${divider}\n`),
    text('If you can read this, ESC/POS transport works.\n\n\n'),
    cmd(GS, 0x56, 0x00), // partial cut
  ]);
}

/**
 * Encode an InvoiceDocumentDTO into ESC/POS bytes using recorded totals only.
 */
export function encodeInvoiceDocument(
  doc: InvoiceDocumentDTO,
  paperWidthMm: PaperWidthMm = 80
): Uint8Array {
  const width = lineWidth(paperWidthMm);
  const divider = '-'.repeat(width);
  const currency = doc.company.currency || 'AED';
  const chunks: Uint8Array[] = [
    cmd(ESC, 0x40),
    cmd(ESC, 0x61, 0x01),
    text(`${doc.company.name || 'Vansales'}\n`),
  ];

  if (doc.company.trn) {
    chunks.push(text(`TRN: ${doc.company.trn}\n`));
  }

  chunks.push(cmd(ESC, 0x61, 0x00));
  chunks.push(text(`${divider}\n`));
  chunks.push(text(`${doc.documentType}\n`));
  chunks.push(text(`No: ${doc.documentNo}\n`));
  chunks.push(text(`Date: ${doc.documentDate}\n`));
  chunks.push(text(`Customer: ${doc.customer.name}\n`));
  if (doc.customer.trn) chunks.push(text(`Cust TRN: ${doc.customer.trn}\n`));
  if (doc.salesmanName) chunks.push(text(`Sales: ${doc.salesmanName}\n`));
  chunks.push(text(`${divider}\n`));

  for (const line of doc.lines || []) {
    chunks.push(text(`${line.description}\n`));
    chunks.push(
      text(
        `${padLine(
          `${line.quantity} x ${money(line.unitPrice, currency)}`,
          money(line.lineTotalIncVat, currency),
          width
        )}\n`
      )
    );
  }

  chunks.push(text(`${divider}\n`));
  chunks.push(text(`${padLine('Subtotal', money(doc.subtotal, currency), width)}\n`));
  if (Number(doc.discountTotal || 0) > 0) {
    chunks.push(text(`${padLine('Discount', money(doc.discountTotal, currency), width)}\n`));
  }
  chunks.push(text(`${padLine('VAT', money(doc.vatTotal, currency), width)}\n`));
  chunks.push(cmd(ESC, 0x45, 0x01)); // bold on
  chunks.push(text(`${padLine('TOTAL', money(doc.grandTotal, currency), width)}\n`));
  chunks.push(cmd(ESC, 0x45, 0x00));

  if (doc.paymentMethod) {
    chunks.push(text(`Payment: ${doc.paymentMethod}\n`));
  }
  if (doc.qrCode) {
    chunks.push(text(`${divider}\n`));
    chunks.push(text(`QR: ${doc.qrCode}\n`));
  }

  chunks.push(text('\n\n\n'));
  chunks.push(cmd(GS, 0x56, 0x00));
  return concat(chunks);
}

export function encodePlainText(plainText: string, paperWidthMm: PaperWidthMm = 80): Uint8Array {
  const width = lineWidth(paperWidthMm);
  const wrapped = String(plainText || '')
    .split('\n')
    .map((line) => (line.length <= width ? line : line.slice(0, width)))
    .join('\n');
  return concat([
    cmd(ESC, 0x40),
    text(`${wrapped}\n\n\n`),
    cmd(GS, 0x56, 0x00),
  ]);
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    const bitmap = (a << 16) | ((b || 0) << 8) | (c || 0);
    result += chars.charAt((bitmap >> 18) & 63);
    result += chars.charAt((bitmap >> 12) & 63);
    result += i + 1 < bytes.length ? chars.charAt((bitmap >> 6) & 63) : '=';
    result += i + 2 < bytes.length ? chars.charAt(bitmap & 63) : '=';
  }
  return result;
}
