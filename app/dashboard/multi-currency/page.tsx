'use client';

import { FeatureUnavailable } from '@/components/feature-unavailable';

// Takeover: this page showed invented exchange rates and transactions. Multi-currency accounting is not implemented
// (all documents are in AED); the page now says so instead of displaying demo figures.
export default function MultiCurrencyPage() {
  return (
    <FeatureUnavailable
      title="Multi-currency"
      reason="All invoices, receipts and ledgers are kept in AED. Exchange-rate management and foreign-currency transactions are not implemented, so no rates or conversions are shown here. The display currency can still be chosen in the top bar."
      actionLabel="Back to dashboard"
      actionHref="/dashboard"
    />
  );
}
