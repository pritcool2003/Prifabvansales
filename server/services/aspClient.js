/**
 * Accredited Service Provider (ASP) transmission adapter for UAE e-invoicing (takeover 2026-12-18).
 *
 * The UAE model is decentralised: the supplier hands each PINT AE document to its ASP, which validates it (Schematron),
 * delivers it over Peppol to the buyer's ASP and reports it to the Federal Tax Authority. ASPs expose their own APIs, so this
 * adapter is deliberately small and configured per deployment:
 *   EINVOICE_ASP_MODE=none (default)  documents are generated and stored READY; nothing leaves the server
 *   EINVOICE_ASP_MODE=http            POST the XML to EINVOICE_ASP_URL with "Authorization: Bearer EINVOICE_ASP_TOKEN",
 *                                     Content-Type application/xml and header X-Document-Type: INVOICE|CREDIT_NOTE.
 *                                     2xx = accepted (JSON body may carry { id | transmissionId | messageId }); 4xx = rejected
 *                                     with the body as reason; 5xx/network = retryable error.
 * The ASP URL is operator configuration (never request input), must be https in production.
 */
const MODE = () => String(process.env.EINVOICE_ASP_MODE || 'none').toLowerCase();

class AspError extends Error {
  constructor(message, { retryable, status, body } = {}) { super(message); this.retryable = Boolean(retryable); this.status = status; this.body = body; }
}

function config() {
  const mode = MODE();
  if (mode === 'none') return { mode };
  if (mode !== 'http') throw new AspError(`Unknown EINVOICE_ASP_MODE ${mode}`, { retryable: false });
  const url = process.env.EINVOICE_ASP_URL;
  if (!url) throw new AspError('EINVOICE_ASP_URL is not set', { retryable: false });
  const u = new URL(url);
  if (process.env.NODE_ENV === 'production' && u.protocol !== 'https:') throw new AspError('EINVOICE_ASP_URL must be https in production', { retryable: false });
  return { mode, url: u.toString(), token: process.env.EINVOICE_ASP_TOKEN || '', timeoutMs: Number(process.env.EINVOICE_ASP_TIMEOUT_MS || 20000) };
}

/** @returns {Promise<{ transmitted: boolean, transmissionId?: string, response?: any }>} */
async function submit({ xml, documentType, documentNumber }) {
  const cfg = config();
  if (cfg.mode === 'none') return { transmitted: false };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
  let res;
  try {
    res = await fetch(cfg.url, {
      method: 'POST', signal: ctrl.signal, redirect: 'error',
      headers: { 'Content-Type': 'application/xml', Accept: 'application/json', 'X-Document-Type': documentType, 'X-Document-Number': documentNumber, ...(cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}) },
      body: xml
    });
  } catch (e) {
    throw new AspError(`ASP not reachable: ${e.name === 'AbortError' ? 'timeout' : e.message}`, { retryable: true });
  } finally { clearTimeout(timer); }
  const text = await res.text();
  let body = text; try { body = JSON.parse(text); } catch { /* not JSON */ }
  if (res.ok) return { transmitted: true, transmissionId: (body && (body.id || body.transmissionId || body.messageId)) || null, response: body };
  throw new AspError(`ASP ${res.status >= 500 ? 'error' : 'rejected the document'} (HTTP ${res.status})`, { retryable: res.status >= 500 || res.status === 429, status: res.status, body });
}

module.exports = { submit, config, AspError };
