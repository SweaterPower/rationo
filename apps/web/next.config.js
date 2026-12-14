/**
 * Web security configuration (R-7.5).
 *
 * The Next.js server answers pages, so it carries the page-level headers:
 *   - `X-Content-Type-Options: nosniff` — no MIME guessing;
 *   - `Referrer-Policy: same-origin` — the referrer is sent to our own pages
 *     only; a recipe source page never learns where the click came from;
 *   - `X-Frame-Options: DENY` + CSP `frame-ancestors 'none'` — the UI cannot be
 *     framed (clickjacking);
 *   - `Permissions-Policy` — camera/microphone/geolocation are not used;
 *   - a baseline CSP: the app loads its own bundles, styles and images, and
 *     talks to its own origin (the API is behind the same nginx in production;
 *     in dev the API sits on localhost:3001 and the connect list names it).
 *     Next.js emits a small inline bootstrap script, so `script-src` carries
 *     `'unsafe-inline'` — the nonce-based alternative needs middleware and
 *     dynamic rendering for every page, which is a separate change.
 *     `'unsafe-eval'` is allowed only outside production: the Next dev server
 *     evaluates modules as strings (the page breaks under a strict CSP without
 *     it — checked in headless Chrome), and a public deployment runs the
 *     production build, where eval stays blocked.
 *
 * `poweredByHeader: false` removes `X-Powered-By: Next.js` — no reason to
 * advertise the framework to a scanner.
 *
 * Keep the header names in sync with `docker/verify-selfhost-compose.mjs`,
 * which asserts this configuration for the public stack (compose alone cannot
 * show response headers, so it reads this file).
 */

const IS_PRODUCTION = process.env.NODE_ENV === 'production';

function contentSecurityPolicy(isProduction) {
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'" + (isProduction ? '' : " 'unsafe-eval'"),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    "connect-src 'self' http://localhost:3001",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'same-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

function headersForRequest() {
  return SECURITY_HEADERS.concat([
    { key: 'Content-Security-Policy', value: contentSecurityPolicy(IS_PRODUCTION) },
  ]);
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: headersForRequest() }];
  },
};

module.exports = nextConfig;

if (process.env.NODE_ENV === 'test') {
  // Extra keys only for the unit test; Next itself rejects unknown keys in the
  // config object ("Unrecognized key(s) in object"), which would print a
  // warning on every prod start.
  module.exports.contentSecurityPolicy = contentSecurityPolicy;
  module.exports.SECURITY_HEADERS = SECURITY_HEADERS;
  module.exports.IS_PRODUCTION = IS_PRODUCTION;
}
