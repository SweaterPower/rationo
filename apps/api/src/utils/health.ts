import { getDb } from '@rationo/database';
import { sql } from 'drizzle-orm';
import { isRedisReady } from './cache.js';

const DEFAULT_TIMEOUT_MS = 2_000;

export interface HealthReport {
  statusCode: 200 | 503;
  body: {
    status: 'ok' | 'degraded' | 'unhealthy';
    timestamp: string;
    checks: {
      database: 'ok' | 'unavailable';
      redis: 'ok' | 'unavailable';
    };
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} check timed out`)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export async function checkDatabase(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<boolean> {
  try {
    const db = getDb();
    await withTimeout(Promise.resolve(db.execute(sql`select 1`)), timeoutMs, 'database');
    return true;
  } catch {
    return false;
  }
}

/**
 * Dependency health: DB is required, Redis is optional (graceful degradation).
 * Redis being down keeps the API serving with in-memory rate limiting and
 * disabled cache/queue, so it reports `degraded` without failing the probe;
 * the database being down reports 503 `unhealthy`.
 */
export async function checkHealth(
  overrides: {
    checkDatabase?: () => Promise<boolean>;
    checkRedis?: () => boolean | Promise<boolean>;
    timeoutMs?: number;
  } = {},
): Promise<HealthReport> {
  const dbCheck = overrides.checkDatabase ?? (() => checkDatabase(overrides.timeoutMs));
  const redisCheck = overrides.checkRedis ?? (() => isRedisReady());

  const [databaseOk, redisOk] = await Promise.all([
    dbCheck().catch(() => false),
    Promise.resolve()
      .then(redisCheck)
      .catch(() => false),
  ]);

  const status = !databaseOk ? 'unhealthy' : !redisOk ? 'degraded' : 'ok';
  return {
    statusCode: !databaseOk ? 503 : 200,
    body: {
      status,
      timestamp: new Date().toISOString(),
      checks: {
        database: databaseOk ? 'ok' : 'unavailable',
        redis: redisOk ? 'ok' : 'unavailable',
      },
    },
  };
}
