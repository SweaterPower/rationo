/**
 * Shared HTTP plumbing for the browser-side API clients.
 *
 * Both `ApiClient` (chat/LLM) and `PlannerClient` (planner-first) talk to the
 * same Rationo REST API. Keeping the request logic in one place avoids the two
 * copies drifting apart.
 *
 * Auth (R-7.2): the browser logs in and the API sets an HttpOnly session cookie,
 * so every request goes out with `credentials: 'include'`. It is "include"
 * rather than "same-origin" on purpose: in development the web app and the API
 * live on different ports (localhost:3000 vs localhost:3001), which is a
 * different origin, and "same-origin" made the browser drop the cookie there.
 * The API answers with a reflected, credential-allowing CORS header (§ index.ts).
 * `X-User-Id` is only added when a caller explicitly passes a user id (dev
 * tooling and tests); with password login on, the API rejects that header, so
 * leaving it out is the correct production behaviour.
 */

export const API_URL =
  // `||`, not `??`: Next inlines an empty NEXT_PUBLIC_API_URL as "", and `"" ?? "/api"`
  // stays "" — every browser call then went to /auth/login instead of /api/auth/login.
  process.env.NEXT_PUBLIC_API_URL ||
  (typeof window === 'undefined' ? 'http://localhost:3001/api' : '/api');

/** Dev-mode user id used until a real auth provider is wired up. */
export const DEFAULT_DEV_USER_ID = '00000000-0000-4000-a000-000000000001';

/**
 * CSRF companion cookie + header names (R-7.5). The API sets `rationo_csrf`
 * readable (not HttpOnly) at login; the page echoes it back in this header on
 * every mutating request. A foreign page cannot read the cookie, so it cannot
 * forge the header. Kept as plain strings so the module stays importable from
 * Node tests without a DOM.
 */
export const CSRF_COOKIE = 'rationo_csrf';
export const CSRF_HEADER = 'X-CSRF-Token';

/** Reads one cookie value from `document.cookie`. Browser-only. */
export function readCsrfToken(): string | null {
  if (typeof document === 'undefined') return null;
  for (const part of document.cookie.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === CSRF_COOKIE) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

/** Methods that mutate state and therefore need the CSRF header. */
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Headers common to every browser call: JSON content type, the explicit dev
 * `X-User-Id` when passed, and the CSRF token for mutating methods.
 */
export function buildHeaders(method: string, userId: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (userId) headers['X-User-Id'] = userId;
  if (UNSAFE_METHODS.has(method.toUpperCase())) {
    const token = readCsrfToken();
    if (token) headers[CSRF_HEADER] = token;
  }
  return headers;
}

export interface ApiResult<T> {
  success: boolean;
  data?: T;
  error?: string;
}

interface RequestOptions {
  method: string;
  path: string;
  body?: unknown;
  userId: string;
  timeoutMs?: number;
}

/**
 * Perform a JSON request and normalise errors into `{ success, data?, error? }`.
 * Never throws: network/timeout/parse failures come back as `success: false`.
 * Non-JSON bodies (e.g. a proxy error page) also come back as a failure instead
 * of throwing on `res.json()`.
 */
export async function requestJson<T>({
  method,
  path,
  body,
  userId,
  timeoutMs = 30_000,
}: RequestOptions): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      credentials: 'include',
      headers: buildHeaders(method, userId),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err: any) {
    return {
      success: false,
      error:
        err?.name === 'TimeoutError'
          ? 'Request timed out'
          : `Network error: ${err?.message ?? 'unreachable API'}`,
    };
  }

  const json = await res.json().catch(() => null);
  if (!json) return { success: false, error: `API returned HTTP ${res.status}` };
  return json as ApiResult<T>;
}
