// server/instrument.js
// Sentry initialisation for the Express/Node API.
// MUST be required as the very first line of server/index.js (before any other require).
// Per Sentry CJS docs: https://docs.sentry.io/platforms/javascript/guides/node/install/commonjs/
//
// Required env var: SENTRY_DSN
//   Obtain from: Sentry project → Settings → Client Keys (DSN).
//   Leave unset (or empty) in development to disable reporting.

const Sentry = require('@sentry/node');

const dsn = process.env.SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV || 'development',

    // Scrub PII/financial data before any event leaves this process.
    // This app handles customer names, amounts, and auth tokens —
    // none of those must reach the error tracker.
    beforeSend(event) {
      if (event.request) {
        // Drop request body (may contain customer/financial fields)
        delete event.request.data;
        // Drop cookies (contain auth_token, refresh_token, csrf_token)
        delete event.request.cookies;
        // Drop Authorization header
        if (event.request.headers) {
          delete event.request.headers['Authorization'];
          delete event.request.headers['authorization'];
          delete event.request.headers['cookie'];
          delete event.request.headers['Cookie'];
        }
      }
      return event;
    },

    // Sample 100% of errors (not traces) — we want every crash reported.
    // Tracing is disabled (tracesSampleRate omitted) to avoid volume costs.
  });

  console.log('🔍 Sentry error tracking initialised (Node/Express)');
} else {
  console.log('ℹ️  SENTRY_DSN not set — Sentry error tracking disabled');
}

module.exports = Sentry;
