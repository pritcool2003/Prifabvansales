'use client';
// app/global-error.tsx
// Catches unhandled errors in the App Router React tree (Server/Client Components).
// This is the official Next.js 13 App Router error boundary for the root layout.
// Docs: https://nextjs.org/docs/app/api-reference/file-conventions/error#global-errorjs

import * as Sentry from '@sentry/nextjs';
import NextError from 'next/error';
import { useEffect } from 'react';

export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
}) {
  useEffect(() => {
    // Report the React render error to Sentry.
    // The beforeSend scrubber in instrumentation-client.ts applies here too.
    Sentry.captureException(error);
  }, [error]);

  return (
    <html>
      <body>
        {/*
          NextError is Next.js's built-in error UI. statusCode 0 renders a
          generic "An unexpected error has occurred" message — appropriate
          here since the App Router does not expose HTTP status codes for
          render-phase errors.
        */}
        <NextError statusCode={0} />
      </body>
    </html>
  );
}
