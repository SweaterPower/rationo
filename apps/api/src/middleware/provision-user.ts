import { createMiddleware } from 'hono/factory';
import { UserService } from '../services/index.js';
import { requestLogger } from './request-context.js';

const userService = new UserService();
// In-process memo so we only hit the DB once per user id.
const ensured = new Set<string>();

/**
 * Auto-provision the authenticated user in development.
 *
 * In production, users are created by the real auth provider at sign-up, so
 * this middleware is a no-op there. In dev mode the X-User-Id header is trusted
 * and a user row is created on first sight, preventing FK violations on writes.
 */
export const provisionUserMiddleware = createMiddleware<{ Variables: { userId: string } }>(
  async (c, next) => {
    if (process.env.NODE_ENV === 'production') {
      await next();
      return;
    }

    const userId = c.get('userId');
    if (userId && !ensured.has(userId)) {
      try {
        await userService.ensureUser(userId);
        ensured.add(userId);
      } catch (err: any) {
        // Don't break reads if provisioning fails — writes will surface the error.
        requestLogger(c).warn({ userId, error: err?.message }, 'Failed to auto-provision dev user');
      }
    }

    await next();
  },
);
