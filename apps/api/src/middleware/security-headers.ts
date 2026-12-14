import type { Context, MiddlewareHandler } from 'hono';

/**
 * Response hygiene for a public deployment (R-7.5).
 *
 * Every API response — JSON, error, preflight, 404 — carries:
 *   - `X-Content-Type-Options: nosniff` — the browser must not guess a JSON
 *     body into a script or a page into HTML;
 *   - `Referrer-Policy: no-referrer` — an API URL never travels as a referrer
 *     to a third-party site (recipe pages, nutrition databases);
 *   - `X-Frame-Options: DENY` + CSP `frame-ancestors 'none'` — API answers are
 *     not a document a foreign page can frame;
 *   - a baseline `Content-Security-Policy` with `default-src 'none'` — the API
 *     is JSON only, so a response that somehow contains HTML has nothing to
 *     load. It is a belt next to the bucket, not the page CSP (that is the
 *     web app's job, set in `next.config.js`);
 *   - `Cross-Origin-Resource-Policy: same-origin` — no foreign page embeds
 *     API responses.
 *
 * The API is meant to be called from another origin (an agent console, an
 * MCP client), so CORS is governed by the allow-list in `cors.ts`; these
 * headers do not block a legitimate cross-origin `fetch`, they only stop the
 * response from being *used* as a document, a script or an embedded resource.
 *
 * `Cache-Control: no-store` is not set globally on purpose: reads may be
 * cached by the browser where routes do not already say otherwise, while
 * auth/session responses set their own `no-store` (they carry a session).
 */
export const API_CSP = [
  "default-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export interface SecurityHeadersOptions {
  /** Override the CSP for a deployment that needs a different baseline. */
  csp?: string;
}

/** Applies the security headers to the response currently being built. */
export function applySecurityHeaders(c: Context, options: SecurityHeadersOptions = {}): void {
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Frame-Options', 'DENY');
  c.header('Content-Security-Policy', options.csp ?? API_CSP);
  c.header('Cross-Origin-Resource-Policy', 'same-origin');
}

/**
 * Middleware form: runs before the route and also on error responses, because
 * Hono copies headers set on `c` into the response produced by `onError`.
 * `secureHeaders()` from Hono is not used to keep the exact header set visible
 * here and testable without depending on its defaults.
 */
export function securityHeaders(options: SecurityHeadersOptions = {}): MiddlewareHandler {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': options.csp ?? API_CSP,
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
  return async (c, next) => {
    applySecurityHeaders(c, options);
    await next();
    // A middleware that returns a Response directly (the CORS preflight 204 in
    // cors.ts does) bypasses the headers copied from `c`. Put them on the
    // final response as well — `c.res` is the authoritative object here.
    for (const [name, value] of Object.entries(headers)) {
      if (!c.res.headers.has(name)) c.res.headers.set(name, value);
    }
  };
}
