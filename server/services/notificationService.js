/**
 * Outbound notifications (competitor coverage, 2026-12-24)
 *  - Email (SMTP through nodemailer): invoice PDF to the customer (SalesWorx "PDF email").
 *  - SMS and WhatsApp (generic HTTP provider, e.g. a UAE SMS gateway or a WhatsApp Business API partner): delivery notices
 *    (WINIT "automatic delivery notifications").
 *
 * Safety: nothing leaves the system unless the channel is configured, and SMS/WhatsApp go only to customers whose
 * notify_opt_in is true. Every attempt (sent, failed or skipped, with the reason) is written to notification_logs.
 *
 * Configuration (environment):
 *   SMTP_HOST, SMTP_PORT (587), SMTP_SECURE (false), SMTP_USER, SMTP_PASS, SMTP_FROM
 *   NOTIFY_SMS_URL, NOTIFY_SMS_TOKEN            POST JSON { to, text } with Authorization: Bearer <token>
 *   NOTIFY_WHATSAPP_URL, NOTIFY_WHATSAPP_TOKEN  same contract
 *   NOTIFY_TIMEOUT_MS (10000)
 */
const db = require('../database');

class NotificationError extends Error {
  constructor(message, statusCode = 400, code = 'NOTIFICATION_ERROR') { super(message); this.statusCode = statusCode; this.code = code; }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9]{7,15}$/;
const timeoutMs = () => Number(process.env.NOTIFY_TIMEOUT_MS || 10000);

function readiness() {
  return {
    email: Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM),
    sms: Boolean(process.env.NOTIFY_SMS_URL),
    whatsapp: Boolean(process.env.NOTIFY_WHATSAPP_URL),
  };
}

async function log(entry) {
  return db.prisma.notificationLog.create({ data: { ...entry, body: String(entry.body || '').slice(0, 5000), error: entry.error ? String(entry.error).slice(0, 1000) : null } });
}

let transport = null;
function mailer() {
  if (!transport) {
    const nodemailer = require('nodemailer');
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      connectionTimeout: timeoutMs(), greetingTimeout: timeoutMs(), socketTimeout: timeoutMs(),
    });
  }
  return transport;
}
/** test hook */
function setTransportForTests(t) { transport = t; }

async function sendEmail({ to, subject, text, attachments = [], relatedEntity, relatedId, createdById }) {
  if (!EMAIL_RE.test(String(to || ''))) throw new NotificationError('A valid email address is required', 400, 'INVALID_RECIPIENT');
  const base = { channel: 'EMAIL', recipient: to, subject, body: text, relatedEntity, relatedId, createdById };
  if (!readiness().email) return log({ ...base, status: 'SKIPPED', error: 'Email is not configured (SMTP_HOST / SMTP_FROM)' });
  try {
    const info = await mailer().sendMail({ from: process.env.SMTP_FROM, to, subject, text, attachments });
    return log({ ...base, status: 'SENT', providerRef: info?.messageId || null, sentAt: new Date() });
  } catch (e) {
    return log({ ...base, status: 'FAILED', error: e.message });
  }
}

async function sendText(channel, { to, text, relatedEntity, relatedId, createdById }) {
  const phone = String(to || '').replace(/[\s()-]/g, '');
  if (!PHONE_RE.test(phone)) throw new NotificationError('A valid phone number is required', 400, 'INVALID_RECIPIENT');
  const url = channel === 'SMS' ? process.env.NOTIFY_SMS_URL : process.env.NOTIFY_WHATSAPP_URL;
  const token = channel === 'SMS' ? process.env.NOTIFY_SMS_TOKEN : process.env.NOTIFY_WHATSAPP_TOKEN;
  const base = { channel, recipient: phone, body: text, relatedEntity, relatedId, createdById };
  if (!url) return log({ ...base, status: 'SKIPPED', error: `${channel} is not configured` });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs());
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ to: phone, text }), signal: controller.signal });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return log({ ...base, status: 'FAILED', error: `HTTP ${res.status}${body?.error ? `: ${body.error}` : ''}` });
    return log({ ...base, status: 'SENT', providerRef: body?.id || body?.messageId || null, sentAt: new Date() });
  } catch (e) {
    return log({ ...base, status: 'FAILED', error: e.name === 'AbortError' ? 'Provider timed out' : e.message });
  } finally {
    clearTimeout(timer);
  }
}

/** Emails an invoice PDF to the customer (or the given address). Salesmen only for their own orders. */
async function emailInvoice(invoiceId, { to } = {}, user) {
  const invoice = await db.prisma.invoice.findFirst({
    where: { id: invoiceId, deletedAt: null },
    include: { order: { include: { customer: { include: { contacts: { where: { email: { not: null } }, orderBy: [{ isPrimary: 'desc' }, { isBuyer: 'desc' }] } } } } }, invoiceItems: { include: { product: true } } },
  });
  if (!invoice || (user?.role === 'SALESMAN' && invoice.order?.salesmanId !== user.userId)) throw new NotificationError('Invoice not found', 404, 'INVOICE_NOT_FOUND');
  const customer = invoice.order?.customer || {};
  const recipient = String(to || customer.email || customer.contacts?.[0]?.email || '').trim();
  if (!recipient) throw new NotificationError('The customer has no email address; enter one', 400, 'NO_EMAIL');
  const company = typeof db.getCompanySettings === 'function' ? await db.getCompanySettings().catch(() => ({})) : {};
  const pdf = await require('./invoicePdfService').renderInvoicePdf({ invoice, items: invoice.invoiceItems, company });
  return sendEmail({
    to: recipient,
    subject: `Tax invoice ${invoice.invoiceNo} from ${company.companyName || 'us'}`,
    text: `Dear ${customer.name || 'customer'},\n\nPlease find attached tax invoice ${invoice.invoiceNo} for AED ${Number(invoice.grandTotal).toFixed(2)}.\n\nThank you for your business.\n${company.companyName || ''}`,
    attachments: [{ filename: `${invoice.invoiceNo}.pdf`, content: pdf, contentType: 'application/pdf' }],
    relatedEntity: 'Invoice', relatedId: invoice.id, createdById: user?.userId || null,
  });
}

/** Delivery notice to an opted-in customer by SMS and/or WhatsApp (whatever is configured). Never throws. */
async function notifyDelivered(deliveryId) {
  try {
    const d = await db.prisma.delivery.findUnique({ where: { id: deliveryId }, select: { id: true, signedBy: true, invoice: { select: { invoiceNo: true, grandTotal: true, order: { select: { customer: { select: { name: true, phone: true, notifyOptIn: true } } } } } } } });
    const c = d?.invoice?.order?.customer;
    if (!c?.notifyOptIn || !c.phone) return [];
    const text = `Your order for invoice ${d.invoice.invoiceNo} (AED ${Number(d.invoice.grandTotal).toFixed(2)}) has been delivered${d.signedBy ? ` and signed by ${d.signedBy}` : ''}. Thank you.`;
    const out = [];
    for (const channel of ['SMS', 'WHATSAPP']) {
      if ((channel === 'SMS' && !readiness().sms) || (channel === 'WHATSAPP' && !readiness().whatsapp)) continue;
      out.push(await sendText(channel, { to: c.phone, text, relatedEntity: 'Delivery', relatedId: d.id }).catch((e) => ({ error: e.message })));
    }
    return out;
  } catch (e) {
    console.error('Delivery notification error:', e);
    return [];
  }
}

module.exports = { NotificationError, readiness, sendEmail, sendText, emailInvoice, notifyDelivered, setTransportForTests };
