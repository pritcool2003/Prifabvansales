/**
 * Invoice / document DTO for the output layer.
 * All monetary fields MUST be pre-computed by the financial engines.
 * This module never calculates price, discount, promotion, VAT, or totals.
 */

export type DocumentLineDTO = {
  description: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  vatRateLabel: string;
  vatAmount: number;
  lineTotalExVat: number;
  lineTotalIncVat: number;
};

export type VatSummaryRowDTO = {
  rateLabel: string;
  taxableAmount: number;
  vatAmount: number;
  totalAmount: number;
};

export type CompanyDTO = {
  name: string;
  nameAr?: string;
  address?: string;
  addressAr?: string;
  trn?: string;
  logoUrl?: string;
  currency?: string;
};

export type CustomerDTO = {
  name: string;
  address?: string;
  trn?: string;
};

export type InvoiceDocumentDTO = {
  /** Stable key for offline reprint (order id or invoice id). */
  sourceId: string;
  documentNo: string;
  documentType: 'TAX_INVOICE' | 'PROFORMA' | 'ORDER';
  documentDate: string;
  company: CompanyDTO;
  customer: CustomerDTO;
  salesmanName?: string;
  paymentMethod?: string;
  lines: DocumentLineDTO[];
  vatSummary: VatSummaryRowDTO[];
  subtotal: number;
  discountTotal: number;
  vatTotal: number;
  grandTotal: number;
  qrCode?: string;
  terms?: string;
  notes?: string;
};

export const DEFAULT_INVOICE_TERMS =
  'Goods remain the property of the seller until paid in full. ' +
  'Prices and VAT amounts are as recorded at time of sale. ' +
  'Please retain this document for your records.';
