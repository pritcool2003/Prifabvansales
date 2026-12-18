/**
 * Formats an InvoiceDocumentDTO into HTML.
 * Does not calculate any financial values — only escapes and lays out DTO fields.
 */

import {
  DEFAULT_INVOICE_TERMS,
  InvoiceDocumentDTO,
} from './types';

const escapeHtml = (value: unknown = '') =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const money = (value: number | undefined, currency = 'AED') =>
  `${currency} ${Number(value || 0).toFixed(2)}`;

function a4Styles() {
  return `
    body{font-family:Arial,Tahoma,sans-serif;font-size:12px;color:#111827;margin:24px}
    .top{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #111827;padding-bottom:12px;align-items:flex-start}
    .logo{width:72px;height:72px;border:1px dashed #9ca3af;display:flex;align-items:center;justify-content:center;color:#6b7280;font-size:10px;text-align:center}
    .logo img{max-width:72px;max-height:72px}
    h1{font-size:22px;margin:0 0 8px}
    h2{font-size:14px;margin:18px 0 8px}
    .muted{color:#4b5563}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:16px 0}
    .box{border:1px solid #d1d5db;padding:10px}
    table{width:100%;border-collapse:collapse;margin-top:10px}
    th,td{border:1px solid #d1d5db;padding:7px;vertical-align:top}
    th{background:#f3f4f6;text-align:left}
    .num{text-align:right;white-space:nowrap}
    .totals{width:42%;margin-left:auto}
    .badge{display:inline-block;border:1px solid #111827;padding:3px 6px;font-weight:700}
    .sign{margin-top:28px;display:grid;grid-template-columns:1fr 1fr;gap:24px}
    .sign-box{border-top:1px solid #111827;padding-top:8px;min-height:56px}
    .terms{margin-top:20px;font-size:10px;color:#4b5563;border-top:1px solid #e5e7eb;padding-top:10px}
    .qr{margin-top:12px;border:1px solid #d1d5db;padding:8px;word-break:break-all;font-size:10px}
  `;
}

function thermalStyles(maxWidth: number) {
  return `
    body{font-family:Arial,Tahoma,sans-serif;font-size:11px;color:#111;margin:0;padding:10px;max-width:${maxWidth}px}
    .center{text-align:center}.right{text-align:right}.muted{color:#555}
    h1{font-size:15px;margin:0 0 4px}.line{border-top:1px dashed #333;margin:8px 0}
    table{width:100%;border-collapse:collapse}td{padding:2px 0;vertical-align:top}.total{font-weight:700;font-size:13px}
    .qr{border:1px solid #333;padding:8px;text-align:center;word-break:break-all;font-size:9px}
  `;
}

export function renderDocumentHtml(
  doc: InvoiceDocumentDTO,
  format: 'a4' | 'thermal' = 'a4',
  paperWidthMm: 58 | 80 = 80
): string {
  const currency = doc.company.currency || 'AED';
  const title =
    doc.documentType === 'TAX_INVOICE'
      ? 'Tax Invoice'
      : doc.documentType === 'PROFORMA'
        ? 'Proforma Invoice'
        : 'Sales Order';

  if (format === 'thermal') {
    const maxWidth = paperWidthMm === 58 ? 280 : 360;
    const itemRows = doc.lines
      .map(
        (line) => `
      <tr>
        <td>${escapeHtml(line.description)}<br><span class="muted">${line.quantity} x ${money(line.unitPrice, currency)}</span></td>
        <td class="right">${money(line.lineTotalIncVat, currency)}</td>
      </tr>`
      )
      .join('');

    return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)} ${escapeHtml(doc.documentNo)}</title><style>${thermalStyles(maxWidth)}</style></head><body>
      <div class="center">
        <h1>${escapeHtml(doc.company.name || 'Vansales')}</h1>
        <div class="muted">TRN: ${escapeHtml(doc.company.trn || '')}</div>
        <div class="muted">${paperWidthMm}mm</div>
      </div>
      <div class="line"></div>
      <strong>${escapeHtml(title)}</strong><br>
      No: ${escapeHtml(doc.documentNo)}<br>
      Date: ${escapeHtml(doc.documentDate)}<br>
      Customer: ${escapeHtml(doc.customer.name)}<br>
      ${doc.customer.trn ? `Customer TRN: ${escapeHtml(doc.customer.trn)}<br>` : ''}
      ${doc.salesmanName ? `Sales Exec: ${escapeHtml(doc.salesmanName)}<br>` : ''}
      <div class="line"></div>
      <table>${itemRows}</table>
      <div class="line"></div>
      <table>
        <tr><td>Subtotal</td><td class="right">${money(doc.subtotal, currency)}</td></tr>
        ${doc.discountTotal ? `<tr><td>Discount</td><td class="right">${money(doc.discountTotal, currency)}</td></tr>` : ''}
        <tr><td>VAT</td><td class="right">${money(doc.vatTotal, currency)}</td></tr>
        <tr><td class="total">Total</td><td class="right total">${money(doc.grandTotal, currency)}</td></tr>
      </table>
      ${doc.paymentMethod ? `<div class="line"></div>Payment: ${escapeHtml(doc.paymentMethod)}` : ''}
      ${doc.qrCode ? `<div class="line"></div><div class="qr">${escapeHtml(doc.qrCode)}</div>` : ''}
    </body></html>`;
  }

  const logoBlock = doc.company.logoUrl
    ? `<div class="logo"><img src="${escapeHtml(doc.company.logoUrl)}" alt="Logo" /></div>`
    : `<div class="logo">LOGO</div>`;

  const rows = doc.lines
    .map(
      (line, index) => `
    <tr>
      <td>${index + 1}</td>
      <td>${escapeHtml(line.description)}</td>
      <td class="num">${line.quantity}</td>
      <td class="num">${money(line.unitPrice, currency)}</td>
      <td class="num">${money(line.discount, currency)}</td>
      <td class="num">${escapeHtml(line.vatRateLabel)}</td>
      <td class="num">${money(line.vatAmount, currency)}</td>
      <td class="num">${money(line.lineTotalIncVat, currency)}</td>
    </tr>`
    )
    .join('');

  const vatRows = (doc.vatSummary.length
    ? doc.vatSummary
    : [
        {
          rateLabel: '—',
          taxableAmount: doc.subtotal,
          vatAmount: doc.vatTotal,
          totalAmount: doc.grandTotal,
        },
      ]
  )
    .map(
      (row) => `
    <tr>
      <td>${escapeHtml(row.rateLabel)}</td>
      <td class="num">${money(row.taxableAmount, currency)}</td>
      <td class="num">${money(row.vatAmount, currency)}</td>
      <td class="num">${money(row.totalAmount, currency)}</td>
    </tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(title)} ${escapeHtml(doc.documentNo)}</title><style>${a4Styles()}</style></head>
<body>
  <div class="top">
    <div style="display:flex;gap:12px;align-items:flex-start">
      ${logoBlock}
      <div>
        <h1>${escapeHtml(title)}</h1>
        <div class="badge">${escapeHtml(currency)}</div>
        <p><strong>${escapeHtml(doc.company.name || '')}</strong><br>
        ${escapeHtml(doc.company.address || '')}<br>
        TRN: ${escapeHtml(doc.company.trn || '')}</p>
      </div>
    </div>
    <div>
      <div><strong>No:</strong> ${escapeHtml(doc.documentNo)}</div>
      <div><strong>Date:</strong> ${escapeHtml(doc.documentDate)}</div>
      ${doc.salesmanName ? `<div><strong>Sales Executive:</strong> ${escapeHtml(doc.salesmanName)}</div>` : ''}
      ${doc.paymentMethod ? `<div><strong>Payment:</strong> ${escapeHtml(doc.paymentMethod)}</div>` : ''}
    </div>
  </div>

  <div class="grid">
    <div class="box">
      <h2>Customer</h2>
      <strong>${escapeHtml(doc.customer.name)}</strong><br>
      ${escapeHtml(doc.customer.address || '')}<br>
      ${doc.customer.trn ? `TRN: ${escapeHtml(doc.customer.trn)}` : '<span class="muted">TRN: Not registered/provided</span>'}
    </div>
    <div class="box">
      <h2>Document</h2>
      Type: ${escapeHtml(title)}<br>
      Source: Financial engine snapshot (no recalculation)
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th>#</th><th>Description</th><th class="num">Qty</th><th class="num">Unit Price</th>
        <th class="num">Discount</th><th class="num">VAT</th><th class="num">VAT Amt</th><th class="num">Line Total</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>

  <h2>VAT Summary</h2>
  <table>
    <thead><tr><th>VAT Rate</th><th class="num">Taxable</th><th class="num">VAT</th><th class="num">Total</th></tr></thead>
    <tbody>${vatRows}</tbody>
  </table>

  <table class="totals">
    <tr><th>Subtotal</th><td class="num">${money(doc.subtotal, currency)}</td></tr>
    <tr><th>Discount</th><td class="num">${money(doc.discountTotal, currency)}</td></tr>
    <tr><th>VAT</th><td class="num">${money(doc.vatTotal, currency)}</td></tr>
    <tr><th>Grand Total</th><td class="num"><strong>${money(doc.grandTotal, currency)}</strong></td></tr>
  </table>

  ${doc.qrCode ? `<div class="qr"><strong>QR</strong><br>${escapeHtml(doc.qrCode)}</div>` : ''}

  <div class="sign">
    <div class="sign-box">Customer Signature</div>
    <div class="sign-box">Sales Executive Signature</div>
  </div>

  <div class="terms">
    <strong>Terms &amp; Conditions</strong><br>
    ${escapeHtml(doc.terms || DEFAULT_INVOICE_TERMS)}
    ${doc.notes ? `<br><br>Notes: ${escapeHtml(doc.notes)}` : ''}
  </div>
</body></html>`;
}
