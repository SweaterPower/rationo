import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { pinoLogger } from './middleware/logger.js';
import { trustProxy } from './middleware/trust-proxy.js';
import { corsAllowlist } from './middleware/cors.js';
import { securityHeaders } from './middleware/security-headers.js';
import { csrfProtection } from './middleware/csrf.js';
import { authMiddleware, passwordModeEnabled } from './middleware/auth.js';
import { provisionUserMiddleware } from './middleware/provision-user.js';
import { rateLimit } from './middleware/rate-limit.js';
import { idempotency } from './middleware/idempotency.js';
import { auditTrail } from './middleware/audit.js';
import { requestBodyLimit } from './middleware/body-limit.js';
import { errorHandler } from './middleware/error.js';
import { closeRedis, connectRedis, whenRedisReady } from './utils/cache.js';
import { startValidationWorker, stopValidationWorker } from './services/validation-queue.js';
import { startPurgeScheduler } from './services/purge.js';
import { checkHealth } from './utils/health.js';
import { closeDb, runMigration } from '@rationo/database';
import authRoutes from './routes/auth.js';
import profileRoutes from './routes/profile.js';
import recipeRoutes from './routes/recipes.js';
import validationRoutes from './routes/validation.js';
import plannerRoutes from './routes/planner.js';

const app = new Hono();

/** True once a shutdown signal was received; health reports 503 from then on. */
let shuttingDown = false;

// Trust proxy first (R-7.1): behind nginx X-Forwarded-* is nginx's word, but
// only when the peer is loopback. Everything mounted below — logger, rate
// limit (keys on the forwarded address for anonymous callers), session cookie
// flags — reads those headers, so the filter has to run before them.
app.use('*', trustProxy());

// Request ids and per-request logger first: every response (including CORS
// preflight and error responses) gets X-Request-Id and every log line can be
// tied to it.
app.use('*', pinoLogger);

// Global middleware.
//
// CORS is an explicit allow-list (R-7.4): only origins named in `CORS_ORIGINS`
// (comma-separated, exact scheme+host+port) get cross-origin headers, and `*`
// opts into reflecting any origin. Unset means no cross-origin grant — the web
// UI is same-origin behind nginx and needs none. Credentials stay allowed for
// the allow-listed origins so the login cookie keeps working there.
// Security headers first (R-7.5): they must cover everything the API answers —
// JSON, errors, 404s and the CORS preflight, which the CORS middleware answers
// with a 204 of its own. Because securityHeaders() patches `c.res` after
// next(), it wraps the preflight too; mounted after CORS it would be skipped
// for the middleware chain (a short-circuited middleware that returns its own
// Response never reaches the next handler).
app.use('*', securityHeaders());
app.use('*', corsAllowlist());

// Body size limit: 100KB max measured on real bytes, so a chunked request
// without Content-Length cannot bypass it (R-9.7).
app.use('*', requestBodyLimit());

// Health check (no auth): reports database and Redis readiness.
app.get('/api/health', async (c) => {
  if (shuttingDown) {
    return c.json({ status: 'shutting_down' }, 503);
  }
  const report = await checkHealth();
  return c.json(report.body, report.statusCode);
});

// Password login/logout/session — mounted before the auth middleware, because a
// login request has no session yet and the handlers do their own checks (R-7.2).
// Rate-limited per IP so a login storm cannot occupy the event loop with scrypt.
app.use('/api/auth/*', rateLimit({ windowMs: 60_000, max: 30, keyPrefix: 'auth' }));
app.route('/api/auth', authRoutes);

// Auth-protected routes. In password mode this accepts the session cookie and
// rejects `X-User-Id`; outside it the dev header still works.
app.use('/api/*', authMiddleware);
// CSRF token check for session-cookie mutations (R-7.5). Runs right after auth
// so it knows whether the caller is a cookie session (checked) or a bearer /
// dev-header caller (exempt); the auth endpoints under /api/auth are exempt
// inside the middleware because they have no session to protect.
app.use('/api/*', csrfProtection);
// Dev-only: make sure the X-User-Id user exists before it is referenced (FK safe).
// In password mode users come from the login flow, so nothing is auto-created.
app.use('/api/*', provisionUserMiddleware);

// Rate limiting for expensive routes (per authenticated user).
app.use('/api/validation/*', rateLimit({ windowMs: 60_000, max: 30, keyPrefix: 'validation' }));
app.use('/api/recipes/*', rateLimit({ windowMs: 60_000, max: 60, keyPrefix: 'recipes' }));
app.use('/api/planner/*', rateLimit({ windowMs: 60_000, max: 120, keyPrefix: 'planner' }));

// Idempotent retries for mutating planner calls when a key is supplied.
app.use('/api/planner/*', idempotency());

// Audit trail: one `entity_changes` row per planner mutation (contract §8).
// Runs after idempotency so a replayed request — which mutates nothing — is
// not audited twice.
app.use('/api/planner/*', auditTrail());

// API routes
app.route('/api/profile', profileRoutes);
app.route('/api/recipes', recipeRoutes);
app.route('/api/validation', validationRoutes);
app.route('/api/planner', plannerRoutes);

// Error handling
app.onError(errorHandler);

const port = parseInt(process.env.PORT ?? '3001', 10);

async function startup() {
  // Fail fast (R-9.8): serving traffic against a missing or stale schema is
  // worse than not starting at all — the orchestrator restarts us instead.
  if (process.env.NODE_ENV === 'production' && !process.env.AUTH_SECRET) {
    console.error('🗄  FATAL: AUTH_SECRET is required in production — refusing to start');
    process.exit(1);
  }

  try {
    await runMigration();
    console.log('🗄  Database migrations applied');
  } catch (err: any) {
    console.error('🗄  Migration failed — refusing to start:', err?.message ?? err);
    process.exit(1);
  }

  // Connect to Redis (optional). connectRedis() reports the real state and
  // keeps reconnecting in the background, so report truthfully and start the
  // queue worker only once Redis is actually ready.
  const redisReady = await connectRedis();
  if (redisReady) {
    console.log('📦 Redis cache connected');
    startValidationWorker();
  } else {
    console.warn(
      '📦 Redis not available — cache/queue disabled, in-memory rate limiting active; reconnecting in background',
    );
    whenRedisReady(() => {
      console.log('📦 Redis cache connected (recovered)');
      startValidationWorker();
    });
  }

  console.log(
    `🚀 Rationo API starting on port ${port} (auth: ${passwordModeEnabled() ? 'password' : 'dev header'})`,
  );
  server = serve({ fetch: app.fetch, port });
  stopPurge = startPurgeScheduler();
}

let server: ReturnType<typeof serve> | null = null;
let stopPurge: (() => void) | null = null;

/**
 * Graceful shutdown (R-9.8): stop accepting connections, let in-flight
 * requests finish, close the validation worker first (it drains its BullMQ
 * connection), then Redis and the Postgres pool. A second signal exits at once.
 */
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    console.error(`Received ${signal} again — exiting immediately`);
    process.exit(1);
  }
  shuttingDown = true;
  console.log(`Received ${signal} — shutting down`);

  const timeoutMs = Number(process.env.SHUTDOWN_TIMEOUT_MS ?? 10_000);
  const force = setTimeout(() => {
    console.error(`Shutdown timed out after ${timeoutMs}ms — forcing exit`);
    process.exit(1);
  }, timeoutMs);
  force.unref();

  try {
    if (server) {
      const s = server;
      await new Promise<void>((resolve) => {
        s.close(() => resolve());
        // Keep-alive sockets would otherwise hold close() open until timeout.
        (s as { closeIdleConnections?: () => void }).closeIdleConnections?.();
      });
    }
    stopPurge?.();
    stopPurge = null;
    await stopValidationWorker().catch((err) =>
      console.warn('Worker shutdown note:', err instanceof Error ? err.message : err),
    );
    await closeRedis().catch((err) =>
      console.warn('Redis shutdown note:', err instanceof Error ? err.message : err),
    );
    await closeDb();
    clearTimeout(force);
    console.log('Shutdown complete');
    process.exit(0);
  } catch (err: any) {
    console.error('Shutdown error:', err?.message ?? err);
    process.exit(1);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

startup();

export default app;
