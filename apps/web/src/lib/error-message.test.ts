import { describe, it, expect } from 'vitest';
import { humanizeError } from '@/lib/error-message';

/**
 * R-5.3: error surfaces must never show the raw plumbing strings that
 * `requestJson` produces ("Network error: Failed to fetch", "API returned HTTP
 * 502"). These cases pin the mapping so a future edit cannot quietly put them
 * back in front of the user.
 */
describe('humanizeError', () => {
  it('replaces the network-failure string with an actionable sentence', () => {
    const out = humanizeError('Network error: Failed to fetch');
    expect(out).not.toMatch(/Failed to fetch/);
    expect(out).toMatch(/can't reach the Rationo server/i);
    expect(out).toMatch(/try again/i);
  });

  it('explains a timeout without claiming data was lost', () => {
    const out = humanizeError('Request timed out');
    expect(out).toMatch(/taking too long/i);
    expect(out).toMatch(/not lost/i);
  });

  it('maps rate limiting to "wait and retry", not to a generic failure', () => {
    expect(humanizeError('API returned HTTP 429')).toMatch(/wait a few seconds/i);
  });

  it('maps server errors to a "try again in a moment" message', () => {
    expect(humanizeError('API returned HTTP 503')).toMatch(/try again/i);
  });

  it('keeps a plain 3-digit HTTP status off the screen', () => {
    const out = humanizeError('API returned HTTP 418');
    expect(out).not.toMatch(/HTTP/);
    expect(out).toMatch(/try again/i);
  });

  it('passes through prose the API already wrote for humans', () => {
    const copy = 'That slot is already taken — remove the other meal first.';
    expect(humanizeError(copy)).toBe(copy);
  });

  it('uses the caller-supplied context when there is no error at all', () => {
    expect(humanizeError(null, "We couldn't load your plans")).toBe("We couldn't load your plans");
    expect(humanizeError('   ', "We couldn't load your plans")).toBe("We couldn't load your plans");
  });

  it('falls back to a sentence rather than an empty screen', () => {
    expect(humanizeError(undefined)).toMatch(/try again/i);
  });

  it('truncates a runaway message instead of dumping it', () => {
    const out = humanizeError('x'.repeat(400));
    expect(out.length).toBeLessThanOrEqual(240);
    expect(out.endsWith('…')).toBe(true);
  });
});
