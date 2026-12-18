const { toMoney, roundCurrency } = require('./vatService');
const { formatDubaiDate, formatDubaiDateTime, DUBAI_TIME_ZONE } = require('./dubaiTimeService');

const escapeHtml = (value = '') => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const money = (value, currency = 'AED') => `${currency} ${toMoney(value)}`;

function shouldPrintBilingual(company, customer) {
  return company?.bilingualPrints === true || customer?.bilingualNameAr || customer?.requiresArabicInvoice === true;
}

function vatBreakdownFromInvoice(invoice, items) {
  const breakdown = new Map();
  for (const item of items) {
    const rate = Number(item.tax || 0) > 0
      ? roundCurrency((Number(item.tax) / Math.max(Number(item.total) - Number(item.tax), 0.01)) * 100)
      : 0;
    const key = `${rate.toFixed(2)}%`;
    const current = breakdown.get(key) || { rate: key, taxableAmount: 0, vatAmount: 0, totalAmount: 0 };
    current.taxableAmount = roundCurrency(current.taxableAmount + Number(item.total || 0) - Number(item.tax || 0));
    current.vatAmount = roundCurrency(current.vatAmount + Number(item.tax || 0));
    current.totalAmount = roundCurrency(current.totalAmount + Number(item.total || 0));
    breakdown.set(key, current);
  }
  if (breakdown.size === 0) {
    breakdown.set('0.00%', {
      rate: '0.00%',
      taxableAmount: Number(invoice.subtotal || 0),
      vatAmount: Number(invoice.taxTotal || 0),
      totalAmount: Number(invoice.grandTotal || 0)
    });
  }
  return [...breakdown.values()];
}

function baseStyles() {
  return `
    body{font-family:Arial,Tahoma,sans-serif;font-size:12px;color:#111827;margin:24px}
    .top{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #111827;padding-bottom:12px}
    .ar{direction:rtl;text-align:right}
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
  `;
}

function renderInvoiceHtml({ invoice, items, company = {} }) {
  const customer = invoice.order?.customer || {};
  const currency = company.currency || 'AED';
  const bilingual = shouldPrintBilingual(company, customer);
  const breakdown = vatBreakdownFromInvoice(invoice, items);
  const invoiceDate = formatDubaiDate(invoice.createdAt || new Date());

  const rows = items.map((item, index) => {
    const exVat = Number(item.total || 0) - Number(item.tax || 0);
    return `
      <tr>
        <td>${index + 1}</td>
        <td>${escapeHtml(item.product?.name || item.product?.itemCode || item.productId)}</td>
        <td class="num">${item.qty}</td>
        <td class="num">${money(item.price, currency)}</td>
        <td class="num">${Number(item.tax || 0) > 0 ? '5.00%' : '0.00%'}</td>
        <td class="num">${money(exVat, currency)}</td>
        <td class="num">${money(item.tax, currency)}</td>
        <td class="num">${money(item.total, currency)}</td>
      </tr>
    `;
  }).join('');

  const vatRows = breakdown.map((row) => `
    <tr>
      <td>${escapeHtml(row.rate)}</td>
      <td class="num">${money(row.taxableAmount, currency)}</td>
      <td class="num">${money(row.vatAmount, currency)}</td>
      <td class="num">${money(row.totalAmount, currency)}</td>
    </tr>
  `).join('');

  return `<!doctype html>
<html lang="${bilingual ? 'en-ar' : 'en'}">
<head><meta charset="utf-8"><title>Tax Invoice ${escapeHtml(invoice.invoiceNo)}</title><style>${baseStyles()}</style></head>
<body>
  <div class="top">
    <div style="display:flex;gap:12px;align-items:flex-start">
      <div style="width:72px;height:72px;border:1px dashed #9ca3af;display:flex;align-items:center;justify-content:center;color:#6b7280;font-size:10px;text-align:center">LOGO</div>
      <div>
      <h1>Tax Invoice</h1>
      <div class="badge">AED</div>
      <p><strong>${escapeHtml(company.companyName || '')}</strong><br>
      ${escapeHtml(company.companyAddress || '')}<br>
      TRN: ${escapeHtml(company.companyTrn || '')}</p>
      </div>
    </div>
    ${bilingual ? `<div class="ar"><h1>فاتورة ضريبية</h1><p><strong>${escapeHtml(company.companyNameAr || '')}</strong><br>${escapeHtml(company.companyAddressAr || '')}<br>الرقم الضريبي: ${escapeHtml(company.companyTrn || '')}</p></div>` : ''}
  </div>

  <div class="grid">
    <div class="box">
      <h2>Customer</h2>
      <strong>${escapeHtml(customer.name || '')}</strong><br>
      ${escapeHtml(customer.address || customer.officeAddress || '')}<br>
      ${customer.trn ? `TRN: ${escapeHtml(customer.trn)}` : '<span class="muted">TRN: Not registered/provided</span>'}
    </div>
    <div class="box">
      <h2>Invoice Details</h2>
      Invoice No: <strong>${escapeHtml(invoice.invoiceNo || '')}</strong><br>
      Invoice Date: ${invoiceDate}<br>
      Place of Supply: ${escapeHtml(invoice.placeOfSupplyEmirate || 'Dubai')}<br>
      Currency: ${currency}<br>
      Timezone: ${DUBAI_TIME_ZONE}<br>
      Sales Executive: ${escapeHtml(invoice.order?.salesman?.name || invoice.order?.salesmanName || '')}<br>
      Payment Method: ${escapeHtml(invoice.paymentMethod || invoice.order?.paymentStatus || 'As agreed')}
    </div>
  </div>

  <table>
    <thead><tr><th>#</th><th>Description</th><th class="num">Qty</th><th class="num">Unit Price</th><th class="num">VAT Rate</th><th class="num">Ex VAT</th><th class="num">VAT</th><th class="num">Inc VAT</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>

  <h2>VAT Breakdown</h2>
  <table>
    <thead><tr><th>VAT Rate</th><th class="num">Total Excluding VAT</th><th class="num">VAT Amount</th><th class="num">Total Including VAT</th></tr></thead>
    <tbody>${vatRows}</tbody>
  </table>

  <table class="totals">
    <tr><th>Total excluding VAT</th><td class="num">${money(invoice.subtotal, currency)}</td></tr>
    <tr><th>VAT amount</th><td class="num">${money(invoice.taxTotal, currency)}</td></tr>
    <tr><th>Total including VAT</th><td class="num"><strong>${money(invoice.grandTotal, currency)}</strong></td></tr>
  </table>
  ${invoice.qrCode ? `<div style="margin-top:12px;border:1px solid #d1d5db;padding:8px;word-break:break-all;font-size:10px"><strong>QR</strong><br>${escapeHtml(invoice.qrCode)}</div>` : ''}
  <div style="margin-top:28px;display:grid;grid-template-columns:1fr 1fr;gap:24px">
    <div style="border-top:1px solid #111827;padding-top:8px;min-height:56px">Customer Signature</div>
    <div style="border-top:1px solid #111827;padding-top:8px;min-height:56px">Sales Executive Signature</div>
  </div>
  <p class="muted" style="margin-top:20px;border-top:1px solid #e5e7eb;padding-top:10px;font-size:10px">
    Terms: Goods remain the property of the seller until paid in full. Amounts shown are as recorded on this invoice.
  </p>
  <p class="muted">Displayed in Dubai business timezone. Source timestamps are stored in UTC.</p>
</body></html>`;
}

function renderNoteHtml({ note, type, company = {} }) {
  const currency = note.currency || company.currency || 'AED';
  const originalInvoice = note.originalInvoice;
  const title = type === 'credit' ? 'Tax Credit Note' : 'Tax Debit Note';
  const titleAr = type === 'credit' ? 'إشعار دائن ضريبي' : 'إشعار مدين ضريبي';
  const sign = type === 'credit' ? -1 : 1;
  const rows = note.lines.map((line, index) => `
    <tr>
      <td>${index + 1}</td>
      <td>${escapeHtml(line.description || line.product?.name || '')}</td>
      <td class="num">${line.qty}</td>
      <td class="num">${money(line.unitPrice, currency)}</td>
      <td class="num">${money(sign * Number(line.lineTotalExVat || 0), currency)}</td>
      <td class="num">${money(sign * Number(line.vatAmount || 0), currency)}</td>
      <td class="num">${money(sign * Number(line.lineTotalIncVat || 0), currency)}</td>
    </tr>
  `).join('');

  return `<!doctype html>
<html lang="en-ar">
<head><meta charset="utf-8"><title>${title} ${escapeHtml(note.number)}</title><style>${baseStyles()}</style></head>
<body>
  <div class="top">
    <div><h1>${title}</h1><p><strong>${escapeHtml(company.companyName || '')}</strong><br>${escapeHtml(company.companyAddress || '')}<br>TRN: ${escapeHtml(company.companyTrn || '')}</p></div>
    <div class="ar"><h1>${titleAr}</h1><p><strong>${escapeHtml(company.companyNameAr || '')}</strong><br>${escapeHtml(company.companyAddressAr || '')}<br>الرقم الضريبي: ${escapeHtml(company.companyTrn || '')}</p></div>
  </div>
  <div class="grid">
    <div class="box"><h2>Customer</h2>${escapeHtml(note.customer?.name || '')}<br>${escapeHtml(note.customer?.address || note.customer?.officeAddress || '')}<br>${note.customer?.trn ? `TRN: ${escapeHtml(note.customer.trn)}` : 'TRN: Not registered/provided'}</div>
    <div class="box"><h2>Reference</h2>Note No: <strong>${escapeHtml(note.number)}</strong><br>Date: ${formatDubaiDate(note.date)}<br>Original Invoice: ${escapeHtml(originalInvoice?.invoiceNo || note.originalInvoiceId || 'Required')}<br>Reason: ${escapeHtml(note.reason || 'Not specified')}<br>Approval: ${note.approvedAt ? `Approved ${formatDubaiDateTime(note.approvedAt)}` : 'Pending approval'}</div>
  </div>
  <table><thead><tr><th>#</th><th>Description</th><th class="num">Qty</th><th class="num">Unit Price</th><th class="num">VAT Reversal/Adjustment Ex VAT</th><th class="num">VAT Amount</th><th class="num">Total Inc VAT</th></tr></thead><tbody>${rows}</tbody></table>
  <table class="totals">
    <tr><th>Total excluding VAT</th><td class="num">${money(sign * Number(note.totalExVat || 0), currency)}</td></tr>
    <tr><th>VAT amount</th><td class="num">${money(sign * Number(note.totalVat || 0), currency)}</td></tr>
    <tr><th>Total including VAT</th><td class="num"><strong>${money(sign * Number(note.totalIncVat || 0), currency)}</strong></td></tr>
  </table>
</body></html>`;
}

function thermalStyles() {
  return `
    body{font-family:Arial,Tahoma,sans-serif;font-size:11px;color:#111;margin:0;padding:10px;max-width:280px}
    .center{text-align:center}.right{text-align:right}.muted{color:#555}.ar{direction:rtl;text-align:right}
    h1{font-size:15px;margin:0 0 4px}.line{border-top:1px dashed #333;margin:8px 0}
    table{width:100%;border-collapse:collapse}td{padding:2px 0;vertical-align:top}.total{font-weight:700;font-size:13px}
    .qr{border:1px solid #333;padding:8px;text-align:center;word-break:break-all;font-size:9px}
  `;
}

function renderThermalInvoiceHtml({ invoice, items = [], company = {} }) {
  const customer = invoice.order?.customer || invoice.customer || {};
  const currency = company.currency || 'AED';
  const itemRows = items.map((item) => `
    <tr>
      <td>${escapeHtml(item.product?.name || item.productId || '')}<br><span class="muted">${item.qty} x ${money(item.price, currency)}</span></td>
      <td class="right">${money(item.total, currency)}</td>
    </tr>
  `).join('');

  return `<!doctype html><html><head><meta charset="utf-8"><title>Print ${escapeHtml(invoice.invoiceNo || invoice.receiptNo || '')}</title><style>${thermalStyles()}</style></head><body>
    <div class="center">
      <h1>${escapeHtml(company.companyName || 'Vansales')}</h1>
      ${company.companyNameAr ? `<div class="ar">${escapeHtml(company.companyNameAr)}</div>` : ''}
      <div class="muted">TRN: ${escapeHtml(company.companyTrn || '')}</div>
    </div>
    <div class="line"></div>
    <strong>Tax Invoice</strong><br>
    No: ${escapeHtml(invoice.invoiceNo || '')}<br>
    Date: ${formatDubaiDateTime(invoice.createdAt || new Date())}<br>
    Customer: ${escapeHtml(customer.name || '')}<br>
    ${customer.trn ? `Customer TRN: ${escapeHtml(customer.trn)}<br>` : ''}
    <div class="line"></div>
    <table>${itemRows}</table>
    <div class="line"></div>
    <table>
      <tr><td>Subtotal</td><td class="right">${money(invoice.subtotal, currency)}</td></tr>
      <tr><td>VAT</td><td class="right">${money(invoice.taxTotal, currency)}</td></tr>
      <tr><td class="total">Total</td><td class="right total">${money(invoice.grandTotal, currency)}</td></tr>
    </table>
    ${invoice.qrCode ? `<div class="line"></div><div class="qr">${escapeHtml(invoice.qrCode)}</div>` : ''}
  </body></html>`;
}

function renderThermalCollectionHtml({ collection, company = {} }) {
  const currency = company.currency || 'AED';
  return `<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${escapeHtml(collection.receiptNo)}</title><style>${thermalStyles()}</style></head><body>
    <div class="center">
      <h1>${escapeHtml(company.companyName || 'Vansales')}</h1>
      ${company.companyNameAr ? `<div class="ar">${escapeHtml(company.companyNameAr)}</div>` : ''}
      <div class="muted">TRN: ${escapeHtml(company.companyTrn || '')}</div>
    </div>
    <div class="line"></div>
    <strong>Payment Receipt</strong><br>
    Receipt: ${escapeHtml(collection.receiptNo || '')}<br>
    Invoice: ${escapeHtml(collection.invoice?.invoiceNo || collection.invoiceId || '')}<br>
    Customer: ${escapeHtml(collection.customer?.name || '')}<br>
    Method: ${escapeHtml(collection.method || '')}<br>
    Reference: ${escapeHtml(collection.refNo || '')}<br>
    Date: ${formatDubaiDateTime(collection.collectedAt || collection.createdAt || new Date())}
    <div class="line"></div>
    <table><tr><td class="total">Amount</td><td class="right total">${money(collection.amount, currency)}</td></tr></table>
  </body></html>`;
}

function renderThermalReturnHtml({ salesReturn, company = {} }) {
  const currency = company.currency || 'AED';
  const rows = (salesReturn.items || []).map((item) => `
    <tr>
      <td>${escapeHtml(item.product?.name || item.productId || '')}<br><span class="muted">${item.quantity} x ${money(item.unitPrice, currency)} | ${escapeHtml(item.condition || '')}</span></td>
      <td class="right">${money(item.totalPrice, currency)}</td>
    </tr>
  `).join('');

  return `<!doctype html><html><head><meta charset="utf-8"><title>Return ${escapeHtml(salesReturn.returnNumber)}</title><style>${thermalStyles()}</style></head><body>
    <div class="center"><h1>${escapeHtml(company.companyName || 'Vansales')}</h1><div class="muted">TRN: ${escapeHtml(company.companyTrn || '')}</div></div>
    <div class="line"></div>
    <strong>Return Note</strong><br>
    Return: ${escapeHtml(salesReturn.returnNumber || '')}<br>
    Invoice: ${escapeHtml(salesReturn.invoice?.invoiceNo || salesReturn.invoiceId || '')}<br>
    Customer: ${escapeHtml(salesReturn.customer?.name || '')}<br>
    Status: ${escapeHtml(salesReturn.status || '')}<br>
    Reason: ${escapeHtml(salesReturn.reason || '')}
    <div class="line"></div>
    <table>${rows}</table>
    <div class="line"></div>
    <table><tr><td class="total">Return Total</td><td class="right total">${money(salesReturn.totalAmount, currency)}</td></tr></table>
  </body></html>`;
}

module.exports = {
  renderInvoiceHtml,
  renderNoteHtml,
  renderThermalInvoiceHtml,
  renderThermalCollectionHtml,
  renderThermalReturnHtml,
  vatBreakdownFromInvoice,
  escapeHtml
};
