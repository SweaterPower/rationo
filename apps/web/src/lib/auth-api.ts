/**
 * Browser session client (R-7.2).
 *
 * The session lives in an HttpOnly cookie set by `/api/auth/login`, so this
 * module never touches the token — only `credentials: 'include'` and the
 * three auth endpoints. Request plumbing follows `lib/http.ts` (same API base,
 * same `{ success, data?, error? }` envelope).
 */
import { API_URL, CSRF_HEADER, readCsrfToken } from './http';

export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
}

export interface SessionInfo {
  user: SessionUser;
  expiresAt: number;
}

export type SessionState =
  { status: 'authenticated'; session: SessionInfo } | { status: 'anonymous'; expired: boolean };

/**
 * Tells the shell whether the visitor is logged in.
 * 401 with `expired: true` means the cookie is dead (timeout or forged); the
 * API already cleared it, so the UI shows the login page with an explanation.
 */
export async function fetchSession(): Promise<SessionState> {
  try {
    const res = await fetch(API_URL + '/auth/session', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => null)) as any;
    if (res.ok && json?.success && json.data?.user) {
      return { status: 'authenticated', session: json.data as SessionInfo };
    }
    return { status: 'anonymous', expired: Boolean(json?.expired) };
  } catch {
    // API unreachable counts as anonymous: the page must still render.
    return { status: 'anonymous', expired: false };
  }
}

export type LoginResult = { ok: true; session: SessionInfo } | { ok: false; error: string };

/** Exchanges email + password for the session cookie. */
export async function login(email: string, password: string): Promise<LoginResult> {
  let res: Response;
  try {
    res = await fetch(API_URL + '/auth/login', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, error: 'Нет связи с сервером. Попробуйте ещё раз.' };
  }

  const json = (await res.json().catch(() => null)) as any;
  if (res.ok && json?.success && json.data?.user) {
    return { ok: true, session: json.data as SessionInfo };
  }
  if (res.status === 401) {
    // Deliberately vague: do not confirm whether the email exists.
    return { ok: false, error: 'Неверный email или пароль.' };
  }
  if (res.status === 503) {
    return { ok: false, error: 'Вход не настроен на сервере (нет AUTH_SECRET).' };
  }
  return { ok: false, error: json?.error ?? 'Не удалось войти. Попробуйте ещё раз.' };
}

/** Clears the session cookie. Never throws — the caller navigates to /login anyway. */
export async function logout(): Promise<void> {
  try {
    const token = readCsrfToken();
    await fetch(API_URL + '/auth/logout', {
      method: 'POST',
      credentials: 'include',
      // Logout clears the cookie; echo the CSRF token when it exists so the
      // API's CSRF check (if on) does not block the clear.
      headers: token ? { [CSRF_HEADER]: token } : {},
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // Offline logout: the cookie stays until it expires, but the UI still leaves.
  }
}
