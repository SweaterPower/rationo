import { describe, it, expect, afterEach } from 'vitest';

/**
 * R-7.5 — the web app's HTTP-level headers.
 *
 * `next.config.js` is the code that sets them on every page; the tests assert
 * the header names and the baseline CSP directives so a rename or a dropped
 * header fails here rather than in a browser. The API-side equivalents live in
 * `security-headers.test.ts`.
 *
 * The config exposes extra helpers only when NODE_ENV=test (Next itself rejects
 * unknown keys in the config object); `headers()` is the real contract and is
 * what a prod server calls.
 */
interface Header {
  key: string;
  value: string;
}
interface WebConfig {
  poweredByHeader?: boolean;
  headers(): Promise<Array<{ source: string; headers: Header[] }>>;
  contentSecurityPolicy?(isProduction: boolean): string;
  SECURITY_HEADERS?: Header[];
}

const env = process.env as Record<string, string | undefined>;
const savedNodeEnv = env.NODE_ENV;
afterEach(() => {
  env.NODE_ENV = savedNodeEnv ?? 'test';
});

function loadConfig(nodeEnv: string, testHelpers = false): WebConfig {
  // next.config decides the CSP from NODE_ENV at load; the test helpers are
  // only exported when NODE_ENV=test. Load with production/development first
  // for the runtime truth, then with test for the helper view.
  env.NODE_ENV = testHelpers ? 'test' : nodeEnv;
  delete require.cache[require.resolve('../../next.config.js')];
  return require('../../next.config.js') as WebConfig;
}

async function headersFor(nodeEnv: string) {
  // Headers are computed by headers(); read what a server in that mode sends.
  env.NODE_ENV = nodeEnv;
  delete require.cache[require.resolve('../../next.config.js')];
  const config = require('../../next.config.js') as WebConfig;
  const rules = await config.headers();
  const first = rules[0]!;
  return Object.fromEntries(first.headers.map((h) => [h.key, h.value])) as Record<string, string>;
}

describe('web security headers (R-7.5)', () => {
  it('turns off the framework banner', () => {
    expect(loadConfig('production').poweredByHeader).toBe(false);
  });

  it('sets nosniff, a referrer policy and a frame deny', async () => {
    const byName = await headersFor('production');
    expect(byName['X-Content-Type-Options']).toBe('nosniff');
    expect(byName['Referrer-Policy']).toBe('same-origin');
    expect(byName['X-Frame-Options']).toBe('DENY');
    expect(byName['Permissions-Policy']).toContain('camera=()');
  });

  it('the production CSP cannot frame the app, blocks plugins and has no eval', async () => {
    const csp = (await headersFor('production'))['Content-Security-Policy'] ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    // Next's inline bootstrap script needs unsafe-inline; eval stays blocked.
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it('development allows eval only because the Next dev server needs it', async () => {
    const csp = (await headersFor('development'))['Content-Security-Policy'] ?? '';
    expect(csp).toContain("'unsafe-eval'");
  });

  it('applies the headers to every path via headers()', async () => {
    env.NODE_ENV = 'production';
    delete require.cache[require.resolve('../../next.config.js')];
    const config = require('../../next.config.js') as WebConfig;
    const rules = await config.headers();
    expect(rules.length).toBeGreaterThan(0);
    const first = rules[0]!;
    expect(first.source).toBe('/:path*');
    const keys = first.headers.map((h) => h.key);
    for (const name of [
      'X-Content-Type-Options',
      'Referrer-Policy',
      'X-Frame-Options',
      'Content-Security-Policy',
    ]) {
      expect(keys).toContain(name);
    }
  });

  it('exposes the CSP helper to tests without polluting the Next config', () => {
    const helpers = loadConfig('production', true);
    expect(helpers.contentSecurityPolicy).toBeTypeOf('function');
    expect(helpers.contentSecurityPolicy!(true)).not.toContain("'unsafe-eval'");
    expect(helpers.contentSecurityPolicy!(false)).toContain("'unsafe-eval'");
  });
});
