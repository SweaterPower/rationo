import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';
import { pinoLogger } from './middleware/logger.js';
import { authMiddleware } from './middleware/auth.js';
import { provisionUserMiddleware } from './middleware/provision-user.js';
import { rateLimit } from './middleware/rate-limit.js';
import { idempotency } from './middleware/idempotency.js';
import { auditTrail } from './middleware/audit.js';
import { errorHandler } from './middleware/error.js';
import { connectRedis } from './utils/cache.js';
import { startValidationWorker } from './services/validation-queue.js';
import { runMigration } from '@rationo/database';
import profileRoutes from './routes/profile.js';
import recipeRoutes from './routes/recipes.js';
import validationRoutes from './routes/validation.js';
import mealPlanRoutes from './routes/meal-plans.js';
import plannerRoutes from './routes/planner.js';

const app = new Hono();

// Global middleware
app.use('*', cors());
app.use('*', pinoLogger);

// Body size limit: 100KB max for request bodies
app.use('*', async (c, next) => {
  const contentLength = parseInt(c.req.header('Content-Length') ?? '0', 10);
  if (contentLength > 102_400) {
    return c.json({ success: false, error: 'Request body too large (max 100KB)' }, 413);
  }
  await next();
});

// Health check (no auth)
app.get('/api/health', (c) => c.json({ status: 'ok', timestamp: new Date().toISOString() }));

// Auth-protected routes
app.use('/api/*', authMiddleware);
// Dev-only: make sure the X-User-Id user exists before it is referenced (FK safe)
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
app.route('/api/meal-plans', mealPlanRoutes);
app.route('/api/planner', plannerRoutes);

// Error handling
app.onError(errorHandler);

const port = parseInt(process.env.PORT ?? '3001', 10);

async function startup() {
  // Run database migrations
  try {
    await runMigration();
    console.log('🗄  Database migrations applied');
  } catch (err: any) {
    // Some migrations may already have been applied (e.g. via drizzle-kit push)
    // In that case, continue startup — the schema is already in place
    console.warn('🗄  Migration note:', err.message);
  }

  // Connect to Redis (non-blocking — cache is optional)
  try {
    await connectRedis();
    console.log('📦 Redis cache connected');
    startValidationWorker();
  } catch {
    console.log('📦 Redis not available — cache disabled');
  }

  console.log(`🚀 Rationo API starting on port ${port}`);
  serve({ fetch: app.fetch, port });
}

startup();

export default app;
