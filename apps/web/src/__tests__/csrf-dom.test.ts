// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * R-7.5 — the browser echoes the readable `rationo_csrf` cookie in
 * `X-CSRF-Token` on mutations (POST/PATCH/PUT/DELETE) and never on reads.
 *
 * Without the header the API answers 403 to a cookie-session mutation once
 * CSRF is enforced; with it, the planner/profile pages keep working.
 */
function setCookies(cookie: string) {
  document.cookie = cookie;
}

describe('CSRF header on browser requests (R-7.5)', () => {
  const fetchMock = vi.fn();

  beforeEach(async () => {
    vi.resetModules();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ status: 200, json: async () => ({ success: true }) });
    vi.stubGlobal('fetch', fetchMock);
    // Clear cookies by expiring known names.
    document.cookie = 'rationo_csrf=; Max-Age=0; path=/';
    document.cookie = 'rationo_session=; Max-Age=0; path=/';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('readCsrfToken reads the cookie value', async () => {
    const { readCsrfToken } = await import('@/lib/http');
    expect(readCsrfToken()).toBeNull();
    setCookies('rationo_csrf=tok123; path=/');
    expect(readCsrfToken()).toBe('tok123');
  });

  it('buildHeaders adds X-CSRF-Token only on mutating methods', async () => {
    const { buildHeaders, CSRF_HEADER } = await import('@/lib/http');
    setCookies('rationo_csrf=tok123; path=/');

    expect(buildHeaders('POST', '')[CSRF_HEADER]).toBe('tok123');
    expect(buildHeaders('PATCH', '')[CSRF_HEADER]).toBe('tok123');
    expect(buildHeaders('DELETE', '')[CSRF_HEADER]).toBe('tok123');
    expect(buildHeaders('GET', '')[CSRF_HEADER]).toBeUndefined();
  });

  it('requestJson sends the token on a POST and not on a GET', async () => {
    const { requestJson, CSRF_HEADER } = await import('@/lib/http');
    setCookies('rationo_csrf=tok123; path=/');

    await requestJson({ method: 'POST', path: '/planner/plans', body: { title: 'x' }, userId: '' });
    const postHeaders = (fetchMock.mock.calls[0]![1] as any).headers;
    expect(postHeaders[CSRF_HEADER]).toBe('tok123');
    // No dev header on the browser path when the session mode passes no userId.
    expect(postHeaders['X-User-Id']).toBeUndefined();

    await requestJson({ method: 'GET', path: '/planner/plans', userId: '' });
    const getHeaders = (fetchMock.mock.calls[1]![1] as any).headers;
    expect(getHeaders[CSRF_HEADER]).toBeUndefined();
  });

  it('a mutation without the cookie sends no header and does not invent one', async () => {
    const { requestJson, CSRF_HEADER } = await import('@/lib/http');
    await requestJson({ method: 'POST', path: '/planner/plans', body: {}, userId: '' });
    const headers = (fetchMock.mock.calls[0]![1] as any).headers;
    expect(headers[CSRF_HEADER]).toBeUndefined();
  });

  it('logout echoes the token when the cookie exists', async () => {
    setCookies('rationo_csrf=tok123; path=/');
    const { logout } = await import('@/lib/auth-api');
    await logout();
    const headers = (fetchMock.mock.calls[0]![1] as any).headers;
    expect(headers['X-CSRF-Token']).toBe('tok123');
  });
});
