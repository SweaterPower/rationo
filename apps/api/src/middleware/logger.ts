import { createMiddleware } from 'hono/factory';
import pino from 'pino';

const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  transport:
    process.env.NODE_ENV === 'development'
      ? { target: 'pino-pretty', options: { colorize: true } }
      : undefined,
});

export const pinoLogger = createMiddleware(async (c, next) => {
  const start = Date.now();
  logger.info({ method: c.req.method, path: c.req.path }, 'request');
  await next();
  const duration = Date.now() - start;
  logger.info({ status: c.res.status, duration }, 'response');
});

export { logger };
