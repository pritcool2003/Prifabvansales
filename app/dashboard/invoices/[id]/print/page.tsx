'use client';

/**
 * Printing uses the tax invoice PDF made by the server (company details, TRN, Arabic, QR code from Company Settings). The earlier
 * page had its own layout with a sample company name and no TRN.
 */
import { useEffect } from 'react';
import { useParams } from 'next/navigation';

export default function PrintInvoicePage() {
  const { id } = useParams<{ id: string }>();
  const url = `/api/invoices/${encodeURIComponent(id)}/pdf`;
  useEffect(() => { window.location.replace(url); }, [url]);
  return <p className="p-6 text-sm text-muted-foreground">Opening the tax invoice… If nothing happens, <a className="text-primary underline" href={url}>open it here</a>.</p>;
}
