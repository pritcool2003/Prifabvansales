// instrumentation.ts
// Next.js Instrumentation hook — loads the Sentry server-side SDK.
// This file is the official Next.js 13+ App Router entry point for server
// instrumentation. It is loaded once by Next.js before any route handler runs.
//
// Docs: https://nextjs.org/docs/app/building-your-application/optimizing/instrumentation
// Sentry: https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/

import * as Sentry from '@sentry/nextjs';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config');
  }
  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config');
  }
}

// Capture errors thrown in Server Components, middleware, and route handlers.
// onRequestError is the official Next.js 13 App Router hook for server errors.
export const onRequestError = Sentry.captureRequestError;
