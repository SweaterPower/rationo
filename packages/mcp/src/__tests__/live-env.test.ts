import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LIVE_ENV_REQUIRED_MESSAGE, LIVE_ENV_VARS, liveEnv, requireLiveEnv } from '../live-env.js';

/**
 * The live run's guard (task R-C1). `test:live` used to be invokable in a way
 * that reported success without touching an API; these cases pin the two halves
 * of the fix: a plain `npm test` stays hermetic (no URL → no live env), while a
 * live run without a URL refuses to start instead of collecting skips.
 */
describe('live env resolution', () => {
  it('is null when the API URL is absent — a bare `npm test` stays hermetic', () => {
    expect(liveEnv({})).toBeNull();
    expect(liveEnv({ RATIONO_LIVE_USER_ID: 'some-user' })).toBeNull();
  });

  it('treats a blank API URL as absent rather than as a host', () => {
    expect(liveEnv({ RATIONO_LIVE_API_URL: '   ' })).toBeNull();
  });

  it('normalises trailing slashes on the API URL', () => {
    expect(liveEnv({ RATIONO_LIVE_API_URL: 'http://api:3001///' })?.apiUrl).toBe('http://api:3001');
  });

  it('keeps a given user id and generates a fresh one otherwise', () => {
    expect(
      liveEnv({ RATIONO_LIVE_API_URL: 'http://api:3001', RATIONO_LIVE_USER_ID: 'u-1' }),
    ).toEqual({ apiUrl: 'http://api:3001', userId: 'u-1' });

    const generated = liveEnv({ RATIONO_LIVE_API_URL: 'http://api:3001' });
    expect(generated?.userId).toMatch(/^[0-9a-f-]{36}$/);
    // A fresh user per run is what keeps runs from sharing a rate-limit bucket.
    const second = liveEnv({ RATIONO_LIVE_API_URL: 'http://api:3001' });
    expect(second?.userId).not.toBe(generated?.userId);
  });

  it('refuses to start a live run without an API URL, naming the variable', () => {
    expect(() => requireLiveEnv({})).toThrow(LIVE_ENV_REQUIRED_MESSAGE);
    // The message has to say what to set, otherwise the failure is a dead end.
    expect(LIVE_ENV_REQUIRED_MESSAGE).toContain('RATIONO_LIVE_API_URL');
    expect(LIVE_ENV_REQUIRED_MESSAGE).toContain('skipped');
  });

  it('passes the resolved env through when a URL is present', () => {
    expect(requireLiveEnv({ RATIONO_LIVE_API_URL: 'http://api:3001' }).apiUrl).toBe(
      'http://api:3001',
    );
  });

  it('lists the variables the turbo config has to pass through', () => {
    // turbo.json `globalPassThroughEnv` must mention every one of these, else
    // `turbo run test:live` filters them out and the run turns into skips.
    expect([...LIVE_ENV_VARS].sort()).toEqual(['RATIONO_LIVE_API_URL', 'RATIONO_LIVE_USER_ID']);
  });
});

/**
 * The turbo wiring itself (task R-C1). Reading the real `turbo.json` is the
 * point: the bug was a config that looked fine and silently dropped the env, so
 * a test that mocks the config would have proved nothing.
 */
describe('turbo wiring for the live run', () => {
  const turbo = JSON.parse(
    readFileSync(fileURLToPath(new URL('../../../../turbo.json', import.meta.url)), 'utf8'),
  ) as {
    globalPassThroughEnv?: string[];
    tasks?: Record<string, { cache?: boolean; dependsOn?: string[] }>;
  };

  it('declares test:live as a turbo task', () => {
    expect(turbo.tasks?.['test:live']).toBeDefined();
  });

  it('does not cache the live run — it talks to a real, changing API', () => {
    expect(turbo.tasks?.['test:live']?.cache).toBe(false);
  });

  it('passes both live variables through, so turbo cannot filter them out', () => {
    expect(turbo.globalPassThroughEnv).toEqual(expect.arrayContaining([...LIVE_ENV_VARS]));
  });
});
