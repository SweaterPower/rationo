import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';

const base = { RATIONO_USER_ID: '00000000-0000-4000-a000-000000000001' } as NodeJS.ProcessEnv;

describe('loadConfig', () => {
  it('applies defaults for the API URL and timeout', () => {
    const config = loadConfig({ ...base });

    expect(config.apiUrl).toBe('http://localhost:3001');
    expect(config.timeoutMs).toBe(10_000);
    expect(config.userId).toBe(base.RATIONO_USER_ID);
    expect(config.agentToken).toBeUndefined();
  });

  it('strips trailing slashes so paths never double up', () => {
    const config = loadConfig({ ...base, RATIONO_API_URL: 'http://api.test:8080//' });

    expect(config.apiUrl).toBe('http://api.test:8080');
  });

  it('refuses to configure nothing', () => {
    expect(() => loadConfig({} as NodeJS.ProcessEnv)).toThrow(/RATIONO_USER_ID/);
  });

  it('rejects a non-positive timeout', () => {
    expect(() => loadConfig({ ...base, RATIONO_TIMEOUT_MS: '0' })).toThrow(/RATIONO_TIMEOUT_MS/);
  });

  it('accepts a bearer as the only credential', () => {
    const config = loadConfig({ RATIONO_AGENT_TOKEN: 'abc' } as NodeJS.ProcessEnv);

    expect(config.agentToken).toBe('abc');
    expect(config.userId).toBeUndefined();
  });
});
