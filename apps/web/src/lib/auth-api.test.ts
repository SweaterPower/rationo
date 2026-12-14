import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * R-7.2: the browser must (a) ask the API who it is, (b) send credentials so the
 * HttpOnly cookie travels, and (c) never put the token or a dev header on the
 * wire itself. These tests pin the rules on the fetch boundary, which is where
 * a regression would silently log everyone out or leak identity.
 */

vi.mock('@/lib/http', () => ({
  API_URL: 'http://api.test/api',
  // R-7.5: logout reads the CSRF cookie via readCsrfToken; no cookie in this
  // test (Node environment), so it returns null and no header is added.
  CSRF_HEADER: 'X-CSRF-Token',
  readCsrfToken: () => null,
}));

const fetchMock = vi.fn();

/** Builds a Response-like object the client can consume. */
function reply(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

async function load() {
  return import('@/lib/auth-api');
}

describe('auth-api (R-7.2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends credentials on every call and never a dev header', async () => {
    const { fetchSession, login, logout } = await load();

    fetchMock.mockResolvedValue(reply(401, { success: false, expired: true }));
    await fetchSession();
    fetchMock.mockResolvedValue(reply(200, { success: true, data: { user: { id: 'u1' } } }));
    await login('a@b.c', 'secret');
    fetchMock.mockResolvedValue(reply(200, { success: true }));
    await logout();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [, init] of fetchMock.mock.calls) {
      // "include", not "same-origin": dev runs web and API on different ports
      // (a different origin), and the cookie must survive that.
      expect(init.credentials).toBe('include');
      const headers = init.headers ?? {};
      expect(headers['X-User-Id']).toBeUndefined();
      // The password only ever appears in the login body, never in a header.
      expect(JSON.stringify(headers)).not.toContain('secret');
    }
  });

  it('reports an expired session so the login page can explain it', async () => {
    const { fetchSession } = await load();

    fetchMock.mockResolvedValue(reply(401, { success: false, expired: true }));
    await expect(fetchSession()).resolves.toEqual({ status: 'anonymous', expired: true });

    fetchMock.mockResolvedValue(reply(401, { success: false }));
    await expect(fetchSession()).resolves.toEqual({ status: 'anonymous', expired: false });
  });

  it('returns the session for a valid cookie', async () => {
    const { fetchSession } = await load();
    const session = {
      user: { id: 'u1', email: 'a@b.c', name: 'Owner' },
      expiresAt: 1_800_000_000,
    };
    fetchMock.mockResolvedValue(reply(200, { success: true, data: session }));

    await expect(fetchSession()).resolves.toEqual({ status: 'authenticated', session });
  });

  it('treats an unreachable API as anonymous instead of throwing', async () => {
    const { fetchSession } = await load();
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(fetchSession()).resolves.toEqual({ status: 'anonymous', expired: false });
  });

  it('maps a 401 to the same message for a wrong password and an unknown email', async () => {
    const { login } = await load();

    fetchMock.mockResolvedValue(reply(401, { success: false, error: 'Invalid email or password' }));
    const wrong = await login('owner@example.com', 'nope');

    fetchMock.mockResolvedValue(reply(401, { success: false, error: 'Invalid email or password' }));
    const unknown = await login('ghost@example.com', 'nope');

    expect(wrong).toEqual(unknown);
    expect(wrong.ok).toBe(false);
  });

  it('explains a 503 (server has no AUTH_SECRET) instead of saying wrong password', async () => {
    const { login } = await load();
    fetchMock.mockResolvedValue(reply(503, { success: false, error: 'nope' }));

    const result = await login('owner@example.com', 'secret');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('AUTH_SECRET');
  });

  it('never resolves logout with an error, even when offline', async () => {
    const { logout } = await load();
    fetchMock.mockRejectedValue(new Error('offline'));
    await expect(logout()).resolves.toBeUndefined();
  });
});
