/**
 * UAE e-invoicing (takeover 2026-12-18): Peppol PINT AE (UBL 2.1) documents for tax invoices (type 380) and credit notes (381).
 *
 * Specification identifiers follow PINT AE Billing (docs.peppol.eu/poac/ae): CustomizationID urn:peppol:pint:billing-1@ae-1,
 * ProfileID urn:peppol:bis:billing, electronic address scheme 0235 (the TIN = first 10 digits of the 15-digit TRN), tax scheme
 * VAT, emirate code in CountrySubentity. Amounts are the server's own invoice/credit-note figures; nothing is recomputed from
 * client data.
 *
 * Scope of this module: build and pre-validate the XML (the data rules this application can check). The official PINT AE
 * Schematron and the transmission to the Peppol network are performed by the Accredited Service Provider (ASP); see aspClient.
 * B2C (unregistered buyer) invoices are outside the current UAE mandate: they are reported NOT_REQUIRED, not generated.
 */
const crypto = require('crypto');

const CUSTOMIZATION_ID = 'urn:peppol:pint:billing-1@ae-1';
const PROFILE_ID = 'urn:peppol:bis:billing';
const EMIRATE_CODES = {
  DUBAI: 'DXB', 'ABU DHABI': 'AUH', SHARJAH: 'SHJ', AJMAN: 'AJM', 'UMM AL QUWAIN': 'UAQ', 'UMM AL-QUWAIN': 'UAQ',
  'RAS AL KHAIMAH': 'RAK', 'RAS AL-KHAIMAH': 'RAK', FUJAIRAH: 'FUJ',
  DXB: 'DXB', AUH: 'AUH', SHJ: 'SHJ', AJM: 'AJM', UAQ: 'UAQ', RAK: 'RAK', FUJ: 'FUJ'
};
const emirateCode = (e) => EMIRATE_CODES[String(e || '').trim().toUpperCase()] || null;
const TAX_CATEGORY = { STANDARD5: { id: 'S', percent: 5 }, ZERO: { id: 'Z', percent: 0 }, EXEMPT: { id: 'E', percent: 0 } };
const TRN_RE = /^1\d{14}$/; // UAE TRN: 15 digits beginning with 1

const r2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const amt = (v) => r2(v).toFixed(2);
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const dubaiDate = (d) => new Date(new Date(d).getTime() + 4 * 3600000).toISOString().slice(0, 10);
const dubaiTime = (d) => new Date(new Date(d).getTime() + 4 * 3600000).toISOString().slice(11, 19);
const tinOf = (trn) => String(trn || '').replace(/\D/g, '').slice(0, 10);

/** Normalise an invoice (with order.customer and invoiceItems.product) or a credit note (with customer, lines.product, originalInvoice) */
function documentFrom({ kind, invoice, creditNote, company }) {
  if (kind === 'INVOICE') {
    const c = invoice.order.customer;
    return {
      kind, number: invoice.invoiceNo, uuid: invoice.uuid || null, issuedAt: invoice.createdAt, company, customer: c,
      lines: invoice.invoiceItems.map((it, i) => {
        const gross = r2(Number(it.qty) * Number(it.price));
        const discount = r2(it.discount);
        return { n: i + 1, qty: Number(it.qty), unitPrice: r2(it.price), discount, net: r2(gross - discount), vat: r2(it.tax), vatClass: it.product?.vatClass || 'STANDARD5', name: it.product?.name, code: it.product?.itemCode };
      }),
      totals: { net: r2(invoice.subtotal), vat: r2(invoice.taxTotal), gross: r2(invoice.grandTotal) }
    };
  }
  const c = creditNote.customer;
  return {
    kind, number: creditNote.number, uuid: null, issuedAt: creditNote.date || creditNote.createdAt, company, customer: c,
    billingReference: creditNote.originalInvoice ? { id: creditNote.originalInvoice.invoiceNo, date: creditNote.originalInvoice.createdAt } : null,
    reason: creditNote.reason || null,
    lines: creditNote.lines.map((l, i) => ({ n: i + 1, qty: Number(l.qty) || 1, unitPrice: r2(Number(l.qty) ? Number(l.lineTotalExVat) / Number(l.qty) : l.unitPrice), discount: 0, net: r2(l.lineTotalExVat), vat: r2(l.vatAmount), vatClass: l.vatClass || l.product?.vatClass || 'STANDARD5', name: l.product?.name || l.description || 'Credit', code: l.product?.itemCode })),
    totals: { net: r2(creditNote.totalExVat), vat: r2(creditNote.totalVat), gross: r2(creditNote.totalIncVat) }
  };
}

/** Is the document in scope of the UAE B2B/B2G mandate? (B2C, i.e. buyers without TRN, are excluded today.) */
function inScope(doc) {
  const c = doc.customer || {};
  if (String(c.vatTreatment || '').toLowerCase().startsWith('unregistered') || !c.trn) return { required: false, reason: 'Buyer has no TRN (B2C): outside the current UAE e-invoicing mandate' };
  return { required: true };
}

/** Data checks this application can perform before handing the XML to the ASP. Returns a list of { field, message }. */
function validate(doc) {
  const errors = [];
  const e = (field, message) => errors.push({ field, message });
  const co = doc.company || {};
  if (!co.companyName) e('seller.name', 'Company name is not set (Settings > Company)');
  if (!TRN_RE.test(String(co.companyTrn || ''))) e('seller.trn', 'Company TRN must be 15 digits starting with 1');
  if (!co.companyAddress) e('seller.address', 'Company address is not set');
  if (!emirateCode(co.companyEmirate)) e('seller.emirate', 'Company emirate is not a UAE emirate');
  const c = doc.customer || {};
  if (!c.name) e('buyer.name', 'Customer name is missing');
  if (!TRN_RE.test(String(c.trn || ''))) e('buyer.trn', 'Customer TRN must be 15 digits starting with 1');
  if (!(c.address || c.officeAddress)) e('buyer.address', 'Customer address is missing');
  if (!emirateCode(c.emirate)) e('buyer.emirate', 'Customer emirate is not a UAE emirate');
  if (!doc.number) e('document.number', 'Document number is missing');
  if (!doc.lines.length) e('document.lines', 'At least one line is required');
  for (const l of doc.lines) {
    if (!TAX_CATEGORY[l.vatClass]) e(`line[${l.n}].vat`, `Unknown VAT class ${l.vatClass}`);
    if (!(l.qty > 0)) e(`line[${l.n}].qty`, 'Quantity must be positive');
    const cat = TAX_CATEGORY[l.vatClass] || TAX_CATEGORY.STANDARD5;
    if (Math.abs(r2(l.net * cat.percent / 100) - l.vat) > 0.011) e(`line[${l.n}].vat`, `VAT ${amt(l.vat)} does not equal ${cat.percent}% of ${amt(l.net)}`);
  }
  const sumNet = r2(doc.lines.reduce((s, l) => s + l.net, 0));
  const sumVat = r2(doc.lines.reduce((s, l) => s + l.vat, 0));
  if (Math.abs(sumNet - doc.totals.net) > 0.011) e('totals.net', `Lines add up to ${amt(sumNet)} but the document says ${amt(doc.totals.net)}`);
  if (Math.abs(sumVat - doc.totals.vat) > 0.011) e('totals.vat', `Line VAT adds up to ${amt(sumVat)} but the document says ${amt(doc.totals.vat)}`);
  if (Math.abs(r2(doc.totals.net + doc.totals.vat) - doc.totals.gross) > 0.011) e('totals.gross', 'Net + VAT does not equal the document total');
  if (doc.kind === 'CREDIT_NOTE' && !doc.billingReference) e('billingReference', 'A credit note must reference the original invoice');
  return errors;
}

function party(p, { name, trn, address, city, emirate }) {
  return `<cac:${p}><cac:Party>
      <cbc:EndpointID schemeID="0235">${esc(tinOf(trn))}</cbc:EndpointID>
      <cac:PostalAddress>
        <cbc:StreetName>${esc(address)}</cbc:StreetName>
        <cbc:CityName>${esc(city || emirate)}</cbc:CityName>
        <cbc:CountrySubentity>${esc(emirateCode(emirate) || '')}</cbc:CountrySubentity>
        <cac:Country><cbc:IdentificationCode>AE</cbc:IdentificationCode></cac:Country>
      </cac:PostalAddress>
      <cac:PartyTaxScheme><cbc:CompanyID>${esc(trn)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>
      <cac:PartyLegalEntity><cbc:RegistrationName>${esc(name)}</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party></cac:${p}>`;
}

/** Build the UBL 2.1 PINT AE XML. Call validate() first; the XML is only meaningful for a document without errors. */
function buildXml(doc, { uuid } = {}) {
  const isCN = doc.kind === 'CREDIT_NOTE';
  const root = isCN ? 'CreditNote' : 'Invoice';
  const lineTag = isCN ? 'CreditNoteLine' : 'InvoiceLine';
  const qtyTag = isCN ? 'CreditedQuantity' : 'InvoicedQuantity';
  const byCat = new Map();
  for (const l of doc.lines) {
    const cat = TAX_CATEGORY[l.vatClass] || TAX_CATEGORY.STANDARD5;
    const k = `${cat.id}|${cat.percent}`;
    const cur = byCat.get(k) || { cat, net: 0, vat: 0 };
    cur.net = r2(cur.net + l.net); cur.vat = r2(cur.vat + l.vat); byCat.set(k, cur);
  }
  const co = doc.company; const c = doc.customer;
  const taxCat = (cat) => `<cbc:ID>${cat.id}</cbc:ID><cbc:Percent>${cat.percent.toFixed(2)}</cbc:Percent>${cat.id === 'E' ? '<cbc:TaxExemptionReason>Exempt supply</cbc:TaxExemptionReason>' : ''}<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>`;
  const lines = doc.lines.map((l) => {
    const cat = TAX_CATEGORY[l.vatClass] || TAX_CATEGORY.STANDARD5;
    return `<cac:${lineTag}>
    <cbc:ID>${l.n}</cbc:ID>
    <cbc:${qtyTag} unitCode="H87">${l.qty}</cbc:${qtyTag}>
    <cbc:LineExtensionAmount currencyID="AED">${amt(l.net)}</cbc:LineExtensionAmount>${l.discount > 0 ? `
    <cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:AllowanceChargeReasonCode>95</cbc:AllowanceChargeReasonCode><cbc:AllowanceChargeReason>Discount</cbc:AllowanceChargeReason><cbc:Amount currencyID="AED">${amt(l.discount)}</cbc:Amount></cac:AllowanceCharge>` : ''}
    <cac:Item>
      <cbc:Name>${esc(l.name || 'Item')}</cbc:Name>${l.code ? `
      <cac:SellersItemIdentification><cbc:ID>${esc(l.code)}</cbc:ID></cac:SellersItemIdentification>` : ''}
      <cac:ClassifiedTaxCategory>${taxCat(cat)}</cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="AED">${amt(l.unitPrice)}</cbc:PriceAmount></cac:Price>
  </cac:${lineTag}>`;
  }).join('\n  ');
  return `<?xml version="1.0" encoding="UTF-8"?>
<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>${CUSTOMIZATION_ID}</cbc:CustomizationID>
  <cbc:ProfileID>${PROFILE_ID}</cbc:ProfileID>
  <cbc:ProfileExecutionID>00000000</cbc:ProfileExecutionID>
  <cbc:ID>${esc(doc.number)}</cbc:ID>
  <cbc:UUID>${esc(uuid || doc.uuid || crypto.randomUUID())}</cbc:UUID>
  <cbc:IssueDate>${dubaiDate(doc.issuedAt)}</cbc:IssueDate>
  <cbc:IssueTime>${dubaiTime(doc.issuedAt)}</cbc:IssueTime>
  <cbc:${isCN ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'}>${isCN ? '381' : '380'}</cbc:${isCN ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'}>${doc.reason ? `
  <cbc:Note>${esc(doc.reason)}</cbc:Note>` : ''}
  <cbc:DocumentCurrencyCode>AED</cbc:DocumentCurrencyCode>
  <cbc:TaxCurrencyCode>AED</cbc:TaxCurrencyCode>${doc.billingReference ? `
  <cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${esc(doc.billingReference.id)}</cbc:ID><cbc:IssueDate>${dubaiDate(doc.billingReference.date)}</cbc:IssueDate></cac:InvoiceDocumentReference></cac:BillingReference>` : ''}
  ${party('AccountingSupplierParty', { name: co.companyName, trn: co.companyTrn, address: co.companyAddress, city: co.companyCity, emirate: co.companyEmirate })}
  ${party('AccountingCustomerParty', { name: c.trnName || c.name, trn: c.trn, address: c.address || c.officeAddress, city: c.city, emirate: c.emirate })}
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="AED">${amt(doc.totals.vat)}</cbc:TaxAmount>
    ${[...byCat.values()].map((b) => `<cac:TaxSubtotal><cbc:TaxableAmount currencyID="AED">${amt(b.net)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="AED">${amt(b.vat)}</cbc:TaxAmount><cac:TaxCategory>${taxCat(b.cat)}</cac:TaxCategory></cac:TaxSubtotal>`).join('\n    ')}
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="AED">${amt(doc.totals.net)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="AED">${amt(doc.totals.net)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="AED">${amt(doc.totals.gross)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="AED">${amt(doc.totals.gross)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  ${lines}
</${root}>
`;
}

module.exports = { CUSTOMIZATION_ID, PROFILE_ID, emirateCode, tinOf, documentFrom, inScope, validate, buildXml, TRN_RE };
