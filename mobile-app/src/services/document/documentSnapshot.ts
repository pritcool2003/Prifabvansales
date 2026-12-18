/**
 * Builds an InvoiceDocumentDTO by copying outputs from the financial engines.
 * Does not invoke pricing, promotion, or VAT calculation — callers pass results.
 */

import { CalculatedInvoice } from '../../utils/vatCalculator';
import {
  DEFAULT_INVOICE_TERMS,
  InvoiceDocumentDTO,
} from './types';

type SnapshotCartLine = {
  productName: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  listPrice?: number;
};

type BuildSnapshotInput = {
  sourceId: string;
  documentNo: string;
  documentType?: InvoiceDocumentDTO['documentType'];
  documentDate?: string;
  company?: Partial<InvoiceDocumentDTO['company']>;
  customer: { name: string; address?: string; trn?: string };
  salesmanName?: string;
  paymentMethod?: string;
  cart: SnapshotCartLine[];
  /** Already computed by UAE VAT engine (+ promotions applied upstream). */
  calculatedInvoice: CalculatedInvoice;
  discountTotal?: number;
  qrCode?: string;
  notes?: string;
  terms?: string;
};

export function buildInvoiceDocumentSnapshot(input: BuildSnapshotInput): InvoiceDocumentDTO {
  const currency = input.company?.currency || 'AED';
  const lines = input.calculatedInvoice.lines.map((line, index) => {
    const cartLine = input.cart[index];
    return {
      description: cartLine?.productName || cartLine?.productId || `Line ${index + 1}`,
      quantity: Number(line.quantity || 0),
      unitPrice: Number(line.unitPrice || 0),
      // Copy discount already applied by promotion/VAT engines — do not recompute.
      discount: Number(line.discount || 0),
      vatRateLabel: `${(Number(line.vatRate || 0) * 100).toFixed(2)}%`,
      vatAmount: Number(line.vatAmount || 0),
      lineTotalExVat: Number(line.totalExVat || 0),
      lineTotalIncVat: Number(line.totalIncVat || 0),
    };
  });

  const vatSummary = Object.entries(input.calculatedInvoice.vatBreakdown || {}).map(
    ([rateLabel, vatAmount]) => {
      const matching = input.calculatedInvoice.lines.filter(
        (line) => `${(Number(line.vatRate || 0) * 100).toFixed(2)}%` === rateLabel
      );
      const taxableAmount = matching.reduce((sum, line) => sum + Number(line.totalExVat || 0), 0);
      const totalAmount = matching.reduce((sum, line) => sum + Number(line.totalIncVat || 0), 0);
      return {
        rateLabel,
        taxableAmount,
        vatAmount: Number(vatAmount || 0),
        totalAmount,
      };
    }
  );

  return {
    sourceId: input.sourceId,
    documentNo: input.documentNo,
    documentType: input.documentType || 'PROFORMA',
    documentDate: input.documentDate || new Date().toISOString().slice(0, 10),
    company: {
      name: input.company?.name || 'Vansales',
      nameAr: input.company?.nameAr,
      address: input.company?.address || '',
      addressAr: input.company?.addressAr,
      trn: input.company?.trn || '',
      logoUrl: input.company?.logoUrl,
      currency,
    },
    customer: {
      name: input.customer.name,
      address: input.customer.address,
      trn: input.customer.trn,
    },
    salesmanName: input.salesmanName,
    paymentMethod: input.paymentMethod,
    lines,
    vatSummary,
    subtotal: Number(input.calculatedInvoice.subtotal || 0),
    discountTotal: Number(input.discountTotal ?? 0),
    vatTotal: Number(input.calculatedInvoice.taxTotal || 0),
    grandTotal: Number(input.calculatedInvoice.grandTotal || 0),
    qrCode: input.qrCode,
    terms: input.terms || DEFAULT_INVOICE_TERMS,
    notes: input.notes,
  };
}
