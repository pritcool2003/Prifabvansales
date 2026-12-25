// instrumentation-client.ts
// Sentry client-side (browser) SDK initialisation for the Next.js App Router.
// This file is loaded by Next.js in the browser runtime automatically when
// it exists in the project root.
//
// Required env var: NEXT_PUBLIC_SENTRY_DSN
//   The NEXT_PUBLIC_ prefix is required so this value is available in the
//   browser bundle. Obtain from: Sentry project → Settings → Client Keys (DSN).

import * as Sentry from '@sentry/nextjs';

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV || 'development',

    // Scrub PII/financial data before any event leaves the browser.
    beforeSend(event) {
      if (event.request) {
        // Drop request body (may echo customer/financial input)
        delete event.request.data;
        // Drop cookies (contain auth_token, csrf_token)
        delete event.request.cookies;
        // Drop Authorization header echoed by XHR/fetch breadcrumbs
        if (event.request.headers) {
          delete event.request.headers['Authorization'];
          delete event.request.headers['authorization'];
          delete event.request.headers['cookie'];
          delete event.request.headers['Cookie'];
        }
      }
      return event;
    },

    // No session replay or user feedback — this is an internal back-office
    // tool and we do not want to collect additional user behaviour data.
    // Tracing is also disabled for the same cost/privacy reasons.
  });
}

// Navigation tracing hook required by @sentry/nextjs 10 with the App Router.
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
