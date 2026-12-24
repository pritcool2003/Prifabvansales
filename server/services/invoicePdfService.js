/**
 * Tax invoice as PDF (competitor coverage, 2026-12-24: SalesWorx "FTA-compliant tax invoices with QR codes ... and PDF email").
 * Same content as compliancePrintService.renderInvoiceHtml: supplier and customer TRN, invoice number and date (UAE time),
 * lines with VAT rate and amount, VAT summary, totals in AED, and the invoice QR when one exists.
 * Arabic text is not drawn here (the bundled PDF fonts have no Arabic glyphs); the bilingual HTML print stays the reference
 * for Arabic layouts.
 */
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');

const money = (v) => Number(v || 0).toFixed(2);
const dubaiDate = (d) => new Date(new Date(d || Date.now()).getTime() + 4 * 3600 * 1000).toISOString().slice(0, 10);

async function renderInvoicePdf({ invoice, items = [], company = {} }) {
  const customer = invoice.order?.customer || {};
  const qrPng = invoice.qrCode ? await QRCode.toBuffer(String(invoice.qrCode), { margin: 1, width: 120 }).catch(() => null) : null;
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `Tax Invoice ${invoice.invoiceNo}`, Author: company.companyName || 'Vansales' } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });

  doc.font('Helvetica-Bold').fontSize(18).text('TAX INVOICE', { align: 'right' });
  doc.moveUp().font('Helvetica-Bold').fontSize(12).text(company.companyName || '', 40, 40);
  doc.font('Helvetica').fontSize(9).text(company.companyAddress || '').text(company.companyTrn ? `TRN: ${company.companyTrn}` : '');
  doc.moveDown(0.8);
  const top = doc.y;
  doc.font('Helvetica-Bold').fontSize(9).text('Bill to', 40, top);
  doc.font('Helvetica').text(customer.name || '').text(customer.address || customer.officeAddress || '').text(customer.trn ? `TRN: ${customer.trn}` : 'TRN: not registered / not provided');
  doc.font('Helvetica-Bold').text('Invoice no.', 360, top).font('Helvetica').text(invoice.invoiceNo || '', 360);
  doc.font('Helvetica-Bold').text('Date', 360).font('Helvetica').text(dubaiDate(invoice.createdAt), 360);
  if (invoice.placeOfSupplyEmirate) doc.font('Helvetica-Bold').text('Place of supply', 360).font('Helvetica').text(invoice.placeOfSupplyEmirate, 360);
  doc.moveDown(1.2);

  const cols = [40, 62, 260, 300, 360, 405, 465, 515];
  const header = ['#', 'Item', 'Qty', 'Unit price', 'VAT %', 'Excl. VAT', 'VAT', 'Total'];
  let y = Math.max(doc.y, top + 80);
  doc.font('Helvetica-Bold').fontSize(8.5);
  header.forEach((h, i) => doc.text(h, cols[i], y, { width: (cols[i + 1] || 555) - cols[i] - 4, align: i >= 2 ? 'right' : 'left' }));
  y += 14; doc.moveTo(40, y - 3).lineTo(555, y - 3).strokeColor('#999999').stroke();
  doc.font('Helvetica').fontSize(8.5);
  items.forEach((item, idx) => {
    if (y > 740) { doc.addPage(); y = 50; }
    const exVat = Number(item.total || 0) - Number(item.tax || 0);
    const row = [String(idx + 1), item.product?.name || item.product?.itemCode || item.productId, String(item.qty), money(item.price), Number(item.tax || 0) > 0 ? '5.00' : '0.00', money(exVat), money(item.tax), money(item.total)];
    const h = Math.max(12, doc.heightOfString(row[1], { width: cols[2] - cols[1] - 4 }));
    row.forEach((v, i) => doc.text(v, cols[i], y, { width: (cols[i + 1] || 555) - cols[i] - 4, align: i >= 2 ? 'right' : 'left' }));
    y += h + 3;
  });
  doc.moveTo(40, y).lineTo(555, y).stroke();
  y += 8;
  const totals = [['Subtotal (excl. VAT)', invoice.subtotal], ['VAT', invoice.taxTotal], ['Total (AED)', invoice.grandTotal]];
  totals.forEach(([label, v], i) => {
    doc.font(i === 2 ? 'Helvetica-Bold' : 'Helvetica').fontSize(i === 2 ? 11 : 9).text(label, 330, y, { width: 140, align: 'right' }).text(`AED ${money(v)}`, 475, y, { width: 80, align: 'right' });
    y += i === 2 ? 18 : 13;
  });
  if (qrPng) doc.image(qrPng, 40, y - 40, { width: 90 });
  doc.font('Helvetica').fontSize(7.5).fillColor('#555555').text('This is a computer-generated tax invoice.', 40, 790, { align: 'center', width: 515 });
  doc.end();
  return done;
}

module.exports = { renderInvoicePdf };
