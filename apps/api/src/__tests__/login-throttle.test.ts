import { describe, it, expect, beforeEach } from 'vitest';
import {
  LoginThrottle,
  clientIp,
  loginThrottleKey,
  loginThrottle,
  LOGIN_THROTTLE_DEFAULTS,
} from '../middleware/login-throttle';

const NOW = 1_700_000_000_000;
const KEY = loginThrottleKey('203.0.113.9', 'Owner@Example.com');

describe('login throttle (R-7.3)', () => {
  let throttle: LoginThrottle;

  beforeEach(() => {
    throttle = new LoginThrottle();
    loginThrottle.reset();
  });

  it('keeps the first free attempts open and starts pausing after them', () => {
    for (let i = 0; i < LOGIN_THROTTLE_DEFAULTS.freeAttempts; i++) {
      expect(throttle.check(KEY, NOW).allowed).toBe(true);
      throttle.recordFailure(KEY, NOW);
    }
    // The third failure is the one that starts the pause.
    const pause = throttle.check(KEY, NOW);
    expect(pause.allowed).toBe(false);
    expect(pause.retryAfterSeconds).toBe(1);
    expect(pause.locked).toBe(false);
  });

  it('doubles the pause exponentially between attempts', () => {
    // Use a higher lock threshold so only the exponential pause stage is exercised.
    throttle = new LoginThrottle({ lockAfter: 10 });
    for (let i = 0; i < LOGIN_THROTTLE_DEFAULTS.freeAttempts; i++) throttle.recordFailure(KEY, NOW);
    const delays: number[] = [];
    let at = NOW;
    for (let i = 0; i < 3; i++) {
      const decision = throttle.check(KEY, at);
      expect(decision.allowed).toBe(false);
      delays.push(decision.retryAfterSeconds);
      at += decision.retryAfterSeconds * 1000;
      throttle.recordFailure(KEY, at);
    }
    // 1s -> 2s -> 4s: each wait buys exactly one attempt and the next pause is longer.
    expect(delays).toEqual([1, 2, 4]);
  });

  it('caps the exponential pause at maxDelayMs before the lock stage', () => {
    throttle = new LoginThrottle({ lockAfter: 20, maxDelayMs: 5_000 });
    for (let i = 0; i < LOGIN_THROTTLE_DEFAULTS.freeAttempts; i++) throttle.recordFailure(KEY, NOW);
    let at = NOW;
    let last = 0;
    for (let i = 0; i < 10; i++) {
      const d = throttle.recordFailure(KEY, at);
      last = d.retryAfterSeconds;
      at += last * 1000;
    }
    expect(last).toBe(5);
  });

  it('temporarily locks the pair after lockAfter consecutive failures', () => {
    for (let i = 0; i < LOGIN_THROTTLE_DEFAULTS.lockAfter; i++) throttle.recordFailure(KEY, NOW);
    const locked = throttle.check(KEY, NOW);
    expect(locked.allowed).toBe(false);
    expect(locked.locked).toBe(true);
    expect(locked.retryAfterSeconds).toBe(LOGIN_THROTTLE_DEFAULTS.lockMs / 1000);
    // Refused requests do not extend the lock.
    expect(throttle.check(KEY, NOW + 1000).retryAfterSeconds).toBe(
      Math.ceil((LOGIN_THROTTLE_DEFAULTS.lockMs - 1000) / 1000),
    );
    // Once the lock has passed the next attempt is allowed again.
    expect(throttle.check(KEY, NOW + LOGIN_THROTTLE_DEFAULTS.lockMs).allowed).toBe(true);
  });

  it('doubles a renewed lock and caps it at maxLockMs', () => {
    for (let i = 0; i < LOGIN_THROTTLE_DEFAULTS.lockAfter; i++) throttle.recordFailure(KEY, NOW);
    const first = throttle.recordFailure(KEY, NOW);
    expect(first.retryAfterSeconds).toBe((LOGIN_THROTTLE_DEFAULTS.lockMs * 2) / 1000);
    let last = first;
    for (let i = 0; i < 10; i++) last = throttle.recordFailure(KEY, NOW);
    expect(last.retryAfterSeconds).toBe(LOGIN_THROTTLE_DEFAULTS.maxLockMs / 1000);
  });

  it('a successful login resets the counter and the lock', () => {
    for (let i = 0; i < LOGIN_THROTTLE_DEFAULTS.lockAfter; i++) throttle.recordFailure(KEY, NOW);
    expect(throttle.check(KEY, NOW).allowed).toBe(false);
    throttle.recordSuccess(KEY);
    expect(throttle.failuresFor(KEY)).toBe(0);
    expect(throttle.check(KEY, NOW).allowed).toBe(true);
  });

  it('separates buckets by IP and by email', () => {
    for (let i = 0; i < LOGIN_THROTTLE_DEFAULTS.lockAfter; i++) throttle.recordFailure(KEY, NOW);
    expect(throttle.check(loginThrottleKey('198.51.100.7', 'owner@example.com'), NOW).allowed).toBe(
      true,
    );
    expect(throttle.check(loginThrottleKey('203.0.113.9', 'other@example.com'), NOW).allowed).toBe(
      true,
    );
    // Case and surrounding spaces do not create a fresh bucket.
    expect(
      throttle.check(loginThrottleKey('203.0.113.9', '  OWNER@example.com '), NOW).allowed,
    ).toBe(false);
  });

  it('takes the client IP from the left of X-Forwarded-For (trust-proxy filtered)', () => {
    const forwarded = {
      env: { socket: { remoteAddress: '127.0.0.1' } },
      req: {
        header: (name: string) =>
          name === 'x-forwarded-for' ? '203.0.113.9, 10.0.0.1' : undefined,
      },
    };
    expect(clientIp(forwarded)).toBe('203.0.113.9');
    const socketOnly = {
      env: { socket: { remoteAddress: '198.51.100.7' } },
      req: { header: () => undefined },
    };
    expect(clientIp(socketOnly)).toBe('198.51.100.7');
    expect(clientIp({ env: undefined, req: { header: () => undefined } })).toBe('unknown');
  });
});
