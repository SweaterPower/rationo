// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('API_URL in the browser', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('falls back to /api when NEXT_PUBLIC_API_URL is empty', async () => {
    // Next inlines an empty build-time NEXT_PUBLIC_API_URL as "", so the
    // fallback must treat "" like "unset" (R-7.10: login went to /auth/login).
    vi.stubEnv('NEXT_PUBLIC_API_URL', '');
    vi.resetModules();
    const { API_URL } = await import('./http');
    expect(API_URL).toBe('/api');
  });

  it('keeps an explicit absolute API URL', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.com/api');
    vi.resetModules();
    const { API_URL } = await import('./http');
    expect(API_URL).toBe('https://api.example.com/api');
  });
});
