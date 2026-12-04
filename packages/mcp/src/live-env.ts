import { randomUUID } from 'node:crypto';

/**
 * Env resolution for the live catalogue run (task R-C1).
 *
 * `catalog-live.test.ts` skips itself when `RATIONO_LIVE_API_URL` is missing, so
 * a bare `npm test` stays hermetic. That skip is exactly what makes a live run
 * dangerous to *invoke*: if the variable is lost on the way (a filtered turbo
 * env, a typo'd shell export), the suite reports 15 skips and exits 0 — a green
 * run that proved nothing. `requireLiveEnv()` is used by `vitest.live.config.ts`
 * and turns that case into a loud failure, so `test:live` can only be green when
 * the live cases actually ran.
 */
export interface LiveEnv {
  apiUrl: string;
  userId: string;
}

export const LIVE_ENV_VARS = ['RATIONO_LIVE_API_URL', 'RATIONO_LIVE_USER_ID'] as const;

export const LIVE_ENV_REQUIRED_MESSAGE =
  'RATIONO_LIVE_API_URL is not set: refusing to run `test:live`, because every live case ' +
  'would be skipped and the run would look green without touching an API. ' +
  'Point it at a running API, e.g. RATIONO_LIVE_API_URL=http://api:3001 (inside the ' +
  'docker `app` container) or http://localhost:3001 (from the host). ' +
  'RATIONO_LIVE_USER_ID is optional — a fresh dev user is generated per run.';

const trimUrl = (value: string | undefined): string => value?.trim().replace(/\/+$/, '') ?? '';

/** Resolved live config, or `null` when the run is meant to be hermetic. */
export function liveEnv(env: NodeJS.ProcessEnv = process.env): LiveEnv | null {
  const apiUrl = trimUrl(env.RATIONO_LIVE_API_URL);
  if (!apiUrl) return null;

  return { apiUrl, userId: env.RATIONO_LIVE_USER_ID?.trim() || randomUUID() };
}

/** Same as `liveEnv`, but a missing API URL is an error instead of a skip. */
export function requireLiveEnv(env: NodeJS.ProcessEnv = process.env): LiveEnv {
  const resolved = liveEnv(env);
  if (!resolved) throw new Error(LIVE_ENV_REQUIRED_MESSAGE);
  return resolved;
}
