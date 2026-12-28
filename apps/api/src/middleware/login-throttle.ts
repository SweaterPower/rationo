import { createHash } from 'node:crypto';
import { peerAddress } from './trust-proxy.js';
import { getRedis, isRedisReady } from '../utils/cache.js';
import { logger } from './logger.js';

/**
 * Login brute-force protection (backlog R-7.3).
 *
 * A password guess costs the server one scrypt hash, so an unthrottled
 * /api/auth/login is both a password oracle (try a million, one works) and a
 * cheap way to burn CPU. This module keeps a small state machine per
 * (IP, email) pair and answers with 429 + Retry-After instead of doing the
 * hash once the pair has failed too often.
 *
 * Rules:
 *  - the key is the client IP plus the lower-cased, trimmed email. What the
 *    caller actually sends is the only stable identity we have: an unknown
 *    email is counted the same way as a real one, so the limiter itself never
 *    tells the attacker which addresses exist;
 *  - failures below 3 are free. From the third failure on there is an
 *    exponential pause (1s, 2s, 4s, 8s, ... capped at 5 min). After 5
 *    consecutive failures the pair is temporarily locked: 15 min, doubling on
 *    every further failure while the lock is still fresh, capped at 24h.
 *  - a locked pair is refused with Retry-After before the password is checked;
 *  - one successful login clears the pair's failure counter and lock entirely;
 *  - the client IP is taken the way trust-proxy settled it: the left-most
 *    X-Forwarded-For address is only real when the peer is the local proxy
 *    (trust-proxy strips it otherwise), then the socket address.
 *
 * Every decision is kept in-process: a self-hosted install runs one API
 * container, and a login storm is far below the volume where multi-instance
 * shared state would matter. The state map is bounded (lazy sweep past 5000
 * entries) so a spray of random emails cannot grow memory without limit.
 */

export interface LoginThrottleOptions {
  /** Failures allowed with no pause at all. */
  freeAttempts?: number;
  /** Consecutive failures that trigger the first temporary lock. */
  lockAfter?: number;
  /** First delay after the free attempts are used up, in ms. */
  baseDelayMs?: number;
  /** Longest exponential pause between attempts, in ms. */
  maxDelayMs?: number;
  /** Length of the first temporary lock, in ms. */
  lockMs?: number;
  /** Ceiling for a lock that keeps being renewed by new failures, in ms. */
  maxLockMs?: number;
}

export const LOGIN_THROTTLE_DEFAULTS = {
  freeAttempts: 3,
  lockAfter: 5,
  baseDelayMs: 1_000,
  maxDelayMs: 5 * 60_000,
  lockMs: 15 * 60_000,
  maxLockMs: 24 * 60 * 60_000,
} as const;

/** One (IP, email) pair's attempts. */
interface AttemptState {
  /** Consecutive failed attempts. */
  failures: number;
  /** Epoch ms when the current pause lets the next attempt through. */
  nextAttemptAt: number;
}

/** 429 body for a refused login attempt. */
export interface ThrottleDecision {
  allowed: boolean;
  /** Seconds until the client may try again (0 when allowed). */
  retryAfterSeconds: number;
  /** True when the pair is temporarily locked, not just paused. */
  locked: boolean;
}

/** Extracts a stable bucket for one client IP + one email. */
export function loginThrottleKey(ip: string, email: string): string {
  return `${ip}\u0000${email.trim().toLowerCase()}`;
}

/**
 * The client address as the trust-proxy middleware resolved it. The left-most
 * X-Forwarded-For entry is the client when a proxy chain is present (our
 * nginx sets it); without the header this is the socket address. Falls back
 * to the literal "unknown" so a missing peer still shares one bucket.
 */
export function clientIp(c: {
  env?: unknown;
  req: { header: (name: string) => string | undefined };
}): string {
  const forwarded = c.req.header('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return peerAddress(c) ?? 'unknown';
}

export class LoginThrottle {
  private readonly options: Required<LoginThrottleOptions>;
  private readonly states = new Map<string, AttemptState>();

  constructor(options: LoginThrottleOptions = {}) {
    this.options = { ...LOGIN_THROTTLE_DEFAULTS, ...options };
  }

  /** Drops states that can no longer reject anything (lazy sweep). */
  private prune(now: number): void {
    if (this.states.size < 5000) return;
    for (const [key, state] of this.states) {
      if (state.nextAttemptAt <= now && state.failures === 0) this.states.delete(key);
    }
  }

  /**
   * Whether this attempt may reach the password check. Never mutates: a
   * refused request must not extend the lock (same rule as the route limiter).
   */
  check(key: string, now: number = Date.now()): ThrottleDecision {
    this.prune(now);
    const state = this.states.get(key);
    if (!state) return { allowed: true, retryAfterSeconds: 0, locked: false };
    return throttleDecision(state.failures, state.nextAttemptAt, now, this.options);
  }

  /**
   * Records a failed attempt and returns when the next one is allowed and
   * how long that pause is. Past `freeAttempts` the pause grows
   * exponentially; past `lockAfter` it is a temporary lock that doubles on
   * every further failure until `maxLockMs`.
   */
  recordFailure(key: string, now: number = Date.now()): ThrottleDecision {
    const state = this.states.get(key) ?? { failures: 0, nextAttemptAt: 0 };
    const next = nextFailureState(state.failures, now, this.options);
    this.states.set(key, { failures: next.failures, nextAttemptAt: next.nextAttemptAt });
    return next.decision;
  }

  /** A successful login clears the pair's history: the counter starts over. */
  recordSuccess(key: string): void {
    this.states.delete(key);
  }

  /** Test helper — forget every pair. */
  reset(): void {
    this.states.clear();
  }

  /** Test helper — current failure count for a key (0 when unknown). */
  failuresFor(key: string): number {
    return this.states.get(key)?.failures ?? 0;
  }
}

/** Shared decision rule: is this pair allowed right now? */
export function throttleDecision(
  failures: number,
  nextAttemptAt: number,
  now: number,
  options: Required<LoginThrottleOptions> = LOGIN_THROTTLE_DEFAULTS,
): ThrottleDecision {
  if (failures < options.freeAttempts) {
    return { allowed: true, retryAfterSeconds: 0, locked: false };
  }
  if (nextAttemptAt <= now) {
    return { allowed: true, retryAfterSeconds: 0, locked: false };
  }
  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil((nextAttemptAt - now) / 1000)),
    locked: failures >= options.lockAfter,
  };
}

/** Shared failure math: new counter and pause/lock timestamp after a failure. */
export function nextFailureState(
  failures: number,
  now: number,
  options: Required<LoginThrottleOptions> = LOGIN_THROTTLE_DEFAULTS,
): { failures: number; nextAttemptAt: number; decision: ThrottleDecision } {
  const nextFailures = failures + 1;
  const { freeAttempts, lockAfter, baseDelayMs, maxDelayMs, lockMs, maxLockMs } = options;
  let delayMs = 0;
  if (nextFailures >= lockAfter) {
    const lockLevel = nextFailures - lockAfter;
    delayMs = Math.min(lockMs * 2 ** lockLevel, maxLockMs);
  } else if (nextFailures >= freeAttempts) {
    delayMs = Math.min(baseDelayMs * 2 ** (nextFailures - freeAttempts), maxDelayMs);
  }
  return {
    failures: nextFailures,
    nextAttemptAt: now + delayMs,
    decision: {
      allowed: false,
      retryAfterSeconds: delayMs > 0 ? Math.max(1, Math.ceil(delayMs / 1000)) : 0,
      locked: nextFailures >= lockAfter,
    },
  };
}

/** Process-wide instance used by the auth route (in-memory fallback). */
export const loginThrottle = new LoginThrottle();

// ── Shared Redis store (R-9.9) ───────────────────────────────────────────
// One state pair per hashed key, so neither IP nor email is stored in Redis.
// Falls back to the in-process LoginThrottle when Redis is down or in tests.

const REDIS_PREFIX = 'login:throttle:';
const REDIS_TTL_MS = 2 * 24 * 60 * 60_000;

function redisKeys(key: string): { failures: string; next: string } {
  const digest = createHash('sha256').update(key).digest('hex');
  return { failures: REDIS_PREFIX + digest + ':f', next: REDIS_PREFIX + digest + ':n' };
}

function useSharedStore(): boolean {
  return process.env.NODE_ENV !== 'test' && isRedisReady();
}

function noteFallback(err: unknown): void {
  logger.warn(
    { err: err instanceof Error ? err.message : String(err) },
    'Login throttle: Redis unavailable, falling back to in-memory store',
  );
}

async function redisCheck(key: string, now: number): Promise<ThrottleDecision> {
  const { failures, next } = redisKeys(key);
  const [f, n] = await getRedis().mget(failures, next);
  if (!f && !n) return { allowed: true, retryAfterSeconds: 0, locked: false };
  return throttleDecision(Number(f ?? 0), Number(n ?? 0), now);
}

async function redisRecordFailure(key: string, now: number): Promise<ThrottleDecision> {
  const { failures, next } = redisKeys(key);
  const redis = getRedis();
  const count = await redis.incr(failures);
  const state = nextFailureState(count, now);
  await redis.set(next, String(state.nextAttemptAt), 'PX', REDIS_TTL_MS);
  await redis.pexpire(failures, REDIS_TTL_MS);
  return state.decision;
}

/** Checks a pair; shared across instances when Redis is ready. */
export async function checkLoginThrottle(
  key: string,
  now: number = Date.now(),
): Promise<ThrottleDecision> {
  if (!useSharedStore()) return loginThrottle.check(key, now);
  try {
    return await redisCheck(key, now);
  } catch (err) {
    noteFallback(err);
    return loginThrottle.check(key, now);
  }
}

/** Records a failed attempt; shared across instances when Redis is ready. */
export async function recordLoginFailure(
  key: string,
  now: number = Date.now(),
): Promise<ThrottleDecision> {
  if (!useSharedStore()) return loginThrottle.recordFailure(key, now);
  try {
    return await redisRecordFailure(key, now);
  } catch (err) {
    noteFallback(err);
    return loginThrottle.recordFailure(key, now);
  }
}

/** Clears a pair after a successful login; shared across instances when Redis is ready. */
export async function clearLoginThrottle(key: string): Promise<void> {
  if (useSharedStore()) {
    try {
      const { failures, next } = redisKeys(key);
      await getRedis().del(failures, next);
    } catch (err) {
      noteFallback(err);
    }
  }
  loginThrottle.recordSuccess(key);
}

/** 429 response headers/body shared by the auth route. */
export function throttleHeaders(
  retryAfterSeconds: number,
  locked: boolean,
): Record<string, string> {
  return {
    'Retry-After': String(retryAfterSeconds),
    'X-Login-Throttle': locked ? 'locked' : 'paused',
  };
}
