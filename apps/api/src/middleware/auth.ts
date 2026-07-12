import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { logger } from './logger.js';

/**
 * Auth middleware — validates user session.
 * Dev mode: X-User-Id header for local development
 * Production: Clerk/Auth0 JWT validation
 */
export const authMiddleware = createMiddleware<{ Variables: { userId: string } }>(async (c, next) => {
  const devMode = process.env.NODE_ENV === 'development' || !process.env.AUTH_SECRET;

  if (devMode) {
    const userId = c.req.header('X-User-Id');
    if (!userId) {
      throw new HTTPException(401, { message: 'Missing X-User-Id header (dev mode)' });
    }
    c.set('userId', userId);
    await next();
    return;
  }

  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    throw new HTTPException(401, { message: 'Missing or invalid Authorization header' });
  }

  const token = authHeader.slice(7);
  try {
    // Production: validate with Clerk/Auth0
    // const payload = await verifyAuthToken(token);
    // c.set('userId', payload.userId);
    throw new HTTPException(501, { message: 'Production auth not implemented yet' });
  } catch (err) {
    logger.error({ err }, 'Auth verification failed');
    throw new HTTPException(401, { message: 'Invalid or expired token' });
  }
});