import { describe, expect, it } from 'vitest';
import { isSecureForBearer, loadConfig } from '../config.js';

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

  // R-7.4: an agent on another machine sends its bearer over https. Plain http
  // is only allowed to the local API of the same machine.
  it('accepts a bearer over https to a remote domain', () => {
    const config = loadConfig({
      RATIONO_AGENT_TOKEN: 'abc',
      RATIONO_API_URL: 'https://rationo.example/api',
    } as NodeJS.ProcessEnv);

    expect(config.apiUrl).toBe('https://rationo.example/api');
    expect(config.agentToken).toBe('abc');
  });

  it('accepts a bearer over plain http only to loopback', () => {
    for (const url of ['http://localhost:3001', 'http://127.0.0.1:3001', 'http://[::1]:3001']) {
      expect(isSecureForBearer(url)).toBe(true);
      expect(() => loadConfig({ RATIONO_AGENT_TOKEN: 'abc', RATIONO_API_URL: url })).not.toThrow();
    }
  });

  it('refuses to send a bearer over plain http to a remote host', () => {
    expect(isSecureForBearer('http://rationo.example/api')).toBe(false);
    expect(isSecureForBearer('http://192.168.1.10:3001')).toBe(false);
    expect(isSecureForBearer('not a url')).toBe(false);
    expect(() =>
      loadConfig({
        RATIONO_AGENT_TOKEN: 'abc',
        RATIONO_API_URL: 'http://rationo.example/api',
      } as NodeJS.ProcessEnv),
    ).toThrow(/https:\/\/<domain>\/api/);
  });

  it('does not apply the https rule to the dev header (no bearer on the wire)', () => {
    const config = loadConfig({
      ...base,
      RATIONO_API_URL: 'http://192.168.1.10:3001',
    } as NodeJS.ProcessEnv);
    expect(config.userId).toBe(base.RATIONO_USER_ID);
  });
});
