/** @type {import('next').NextConfig} */
const { withSentryConfig } = require('@sentry/nextjs/config');

const nextConfig = {
  // M4.4.3: the Playwright harness sets NEXT_DIST_DIR so its Next server never shares `.next` with a running dev server
  distDir: process.env.NEXT_DIST_DIR || '.next',
  output: 'standalone',
  outputFileTracingRoot: __dirname, // a lock file in a parent folder must not change where server.js is written
  images: { unoptimized: true, domains: ['images.pexels.com'] },
  env: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL || '',
  },
  // Security review (2026-12-25): browser security headers for every page (the API sets its own with helmet).
  async headers() {
    const isProduction = process.env.NODE_ENV === 'production';
    const apiOrigin = (() => { try { return new URL(process.env.NEXT_PUBLIC_API_URL || '').origin; } catch { return ''; } })();
    const csp = [
      "default-src 'self'",
      // Next.js inlines its bootstrap scripts; the theme script in app/layout.tsx is inline too.
      `script-src 'self' 'unsafe-inline'${isProduction ? '' : " 'unsafe-eval'"}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      `connect-src 'self' https://*.sentry.io https://*.ingest.sentry.io${apiOrigin ? ` ${apiOrigin}` : ''}${isProduction ? '' : ' ws: http://localhost:* http://127.0.0.1:*'}`,
      "worker-src 'self' blob:",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join('; ');
    const headers = [
      { key: 'Content-Security-Policy', value: csp },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self), payment=()' },
      { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    ];
    if (isProduction && process.env.DISABLE_HSTS !== 'true') {
      headers.push({ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' });
    }
    return [{ source: '/:path*', headers }];
  },
  poweredByHeader: false,
  async rewrites() {
    const isProduction = process.env.NODE_ENV === 'production';
    const apiBase = process.env.INTERNAL_API_URL || process.env.NEXT_PUBLIC_API_URL;
    if (isProduction && !apiBase) {
      throw new Error(
        'NEXT_PUBLIC_API_URL must be set in production. ' +
        'See DEPLOYMENT_READINESS.md for required environment variables.'
      );
    }
    const destination = (apiBase || 'http://localhost:3001') + '/api/:path*';
    return [{ source: '/api/:path*', destination }];
  },
};

module.exports = withSentryConfig(nextConfig, {
  // Suppress verbose Sentry build output; set CI=true in your pipeline to see it.
  silent: !process.env.CI,
  // Source-map upload: set SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT.
  // When authToken is present, maps are uploaded for readable production stacks.
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  widenClientFileUpload: true,
  hideSourceMaps: true,
});

