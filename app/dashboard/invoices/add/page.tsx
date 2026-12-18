'use client';

import { FeatureUnavailable } from '@/components/feature-unavailable';

// Takeover: this page offered hard-coded demo customers and products. Tax invoices are generated from orders (server-side
// totals, VAT and numbering), so a free-form invoice form is not offered.
export default function AddInvoicePage() {
  return (
    <FeatureUnavailable
      title="Create invoice"
      reason="Invoices are generated from orders so that prices, VAT, stock and numbering come from one place. Open an approved order and choose Generate Invoice."
      actionLabel="Go to Orders"
      actionHref="/dashboard/orders"
    />
  );
}
