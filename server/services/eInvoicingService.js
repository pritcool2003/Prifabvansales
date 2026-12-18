const crypto = require('crypto');
const { formatDubaiDate } = require('./dubaiTimeService');

const E_INVOICE_STATUS = Object.freeze({
  GENERATED_NOT_SUBMITTED: 'GENERATED_NOT_SUBMITTED',
  SUBMITTED: 'SUBMITTED',
  REJECTED: 'REJECTED'
});

function generateTlv(tags) {
  const buffer = [];
  tags.forEach((tag, index) => {
    const value = Buffer.from(String(tag));
    buffer.push(index + 1);
    buffer.push(value.length);
    buffer.push(...value);
  });
  return Buffer.from(buffer).toString('base64');
}

function buildReadinessUbl(invoice, company = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2">
  <ID>${invoice.invoiceNo}</ID>
  <IssueDate>${formatDubaiDate(invoice.createdAt)}</IssueDate>
  <DocumentCurrencyCode>AED</DocumentCurrencyCode>
  <AccountingSupplierParty>
    <PartyName>${company.companyName || ''}</PartyName>
    <CompanyID>${company.companyTrn || ''}</CompanyID>
  </AccountingSupplierParty>
  <LegalMonetaryTotal>
    <TaxExclusiveAmount currencyID="AED">${invoice.subtotal}</TaxExclusiveAmount>
    <TaxInclusiveAmount currencyID="AED">${invoice.grandTotal}</TaxInclusiveAmount>
  </LegalMonetaryTotal>
</Invoice>`;
}

async function generateReadinessArtifact({ prisma, invoice, company }) {
  const uuid = crypto.randomUUID();
  const xmlContent = buildReadinessUbl(invoice, company);
  const hash = crypto.createHash('sha256').update(xmlContent).digest('hex');
  const qrCode = generateTlv([
    company.companyName || 'VanSales Company',
    company.companyTrn || '',
    invoice.createdAt.toISOString(),
    invoice.grandTotal.toString(),
    invoice.taxTotal.toString()
  ]);

  const log = await prisma.eInvoiceLog.create({
    data: {
      invoiceId: invoice.id,
      uuid,
      hash,
      prevHash: '0'.repeat(64),
      status: E_INVOICE_STATUS.GENERATED_NOT_SUBMITTED,
      xmlContent,
      response: JSON.stringify({
        readinessOnly: true,
        submitted: false,
        channel: null,
        note: 'Generated locally for UAE e-invoicing readiness. Not submitted to an accredited channel.'
      })
    }
  });

  const updatedInvoice = await prisma.invoice.update({
    where: { id: invoice.id },
    data: {
      uuid,
      hash,
      qrCode,
      submissionStatus: E_INVOICE_STATUS.GENERATED_NOT_SUBMITTED,
      submissionId: null
    }
  });

  return { log, invoice: updatedInvoice, submitted: false, status: E_INVOICE_STATUS.GENERATED_NOT_SUBMITTED };
}

module.exports = {
  E_INVOICE_STATUS,
  buildReadinessUbl,
  generateReadinessArtifact,
  generateTlv
};
