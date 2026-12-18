// sentry.server.config.ts
// Sentry initialisation for the Next.js server runtime (Node.js and Edge).
// This file is loaded by instrumentation.ts via the Next.js instrumentation hook.
//
// Required env var: NEXT_PUBLIC_SENTRY_DSN
//   Same DSN value as SENTRY_DSN — the NEXT_PUBLIC_ prefix makes it available
//   at build time as well as runtime without requiring a server restart.
//   Obtain from: Sentry project → Settings → Client Keys (DSN).

import * as Sentry from '@sentry/nextjs';

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV || 'development',

    // Scrub PII and financial data before any event leaves this process.
    // This app handles customer names, invoice amounts, and auth tokens.
    beforeSend(event) {
      if (event.request) {
        // Drop request body (may contain customer/financial fields)
        delete event.request.data;
        // Drop cookies (contain auth_token, refresh_token, csrf_token)
        delete event.request.cookies;
        // Drop sensitive headers
        if (event.request.headers) {
          delete event.request.headers['Authorization'];
          delete event.request.headers['authorization'];
          delete event.request.headers['cookie'];
          delete event.request.headers['Cookie'];
        }
      }
      return event;
    },

    // Tracing disabled — error-only reporting to avoid volume/cost.
    // Enable tracesSampleRate here if you add performance monitoring later.
  });
}
