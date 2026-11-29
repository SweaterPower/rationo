/**
 * Shared HTTP plumbing for the browser-side API clients.
 *
 * Both `ApiClient` (chat/LLM) and `PlannerClient` (planner-first) talk to the
 * same Rationo REST API with the same dev auth header. Keeping the request
 * logic in one place avoids the two copies drifting apart.
 */

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api';

/** Dev-mode user id used until a real auth provider is wired up. */
export const DEFAULT_DEV_USER_ID = '00000000-0000-4000-a000-000000000001';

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
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': userId,
      },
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
