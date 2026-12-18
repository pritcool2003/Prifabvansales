import { createHash } from 'crypto';

/**
 * UAE E-Invoicing Readiness Stub.
 * Generates local UBL-like XML artifacts, SHA-256 hashes, and Base64 TLV QR
 * payloads. It must not be presented as FTA submission unless a later
 * accredited-channel integration records a real submission response.
 */

export class EInvoicingService {

    /**
     * Generates a Base64 Encoded Tag-Length-Value (TLV) QR Code payload as per VAT regulations
     */
    public generateTlvQrCode(sellerName: string, vatNumber: string, timestamp: Date, totalWithVat: number, vatTotal: number): string {
        const toHex = (val: string) => Buffer.from(val).toString('hex');
        const toBuffer = (tag: number, val: string) => {
            const buffer = Buffer.alloc(val.length + 2);
            buffer.writeUInt8(tag, 0);
            buffer.writeUInt8(val.length, 1);
            buffer.write(val, 2);
            return buffer;
        };

        const buffers = [
            toBuffer(1, sellerName),
            toBuffer(2, vatNumber),
            toBuffer(3, timestamp.toISOString()),
            toBuffer(4, totalWithVat.toFixed(2).toString()),
            toBuffer(5, vatTotal.toFixed(2).toString())
        ];

        const combinedBuffer = Buffer.concat(buffers);
        return combinedBuffer.toString('base64');
    }

    /**
     * Generates UBL XML format for the invoice
     */
    public generateUblXml(invoiceData: any): string {
        console.log(`Generating UBL XML for Invoice ${invoiceData.id}`);
        // Stub definition of an actual UBL Standard XML
        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2">
    <ID>${invoiceData.id}</ID>
    <UUID>${invoiceData.uuid}</UUID>
    <IssueDate>${new Date().toISOString().split('T')[0]}</IssueDate>
    <IssueTime>${new Date().toISOString().split('T')[1]}</IssueTime>
    <InvoiceTypeCode name="0111010">388</InvoiceTypeCode>
    <DocumentCurrencyCode>AED</DocumentCurrencyCode>
</Invoice>`;
        return xml;
    }

    /**
     * Computes SHA-256 Hash of the XML content
     */
    public calculateHash(xmlDocument: string): string {
        const hash = createHash('sha256');
        hash.update(xmlDocument);
        return hash.digest('base64');
    }

    /**
     * Full Pipeline wrapper
     */
    public async upgradeInvoiceToEInvoice(invoiceData: any) {
        const uuid = require('crypto').randomUUID();
        invoiceData.uuid = uuid;

        const xml = this.generateUblXml(invoiceData);
        const hash = this.calculateHash(xml);

        // Using dummy customer/vat data for demo calculation
        const qrCodeBase64 = this.generateTlvQrCode(
            "VanSales Corp",
            "123456789012345",
            new Date(),
            invoiceData.total || 105.00,
            invoiceData.tax || 5.00
        );

        return {
            success: true,
            submitted: false,
            submissionStatus: 'GENERATED_NOT_SUBMITTED',
            uuid,
            hash,
            qrCodeBase64,
            xmlLength: xml.length
        };
    }
}
