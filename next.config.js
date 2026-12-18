/** @type {import('next').NextConfig} */
const { withSentryConfig } = require('@sentry/nextjs');

const nextConfig = {
  // M4.4.3: the Playwright harness sets NEXT_DIST_DIR so its Next server never shares `.next` with a running dev server
  distDir: process.env.NEXT_DIST_DIR || '.next',
  output: 'standalone',
  images: { unoptimized: true, domains: ['images.pexels.com'] },
  env: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL || '',
  },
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

