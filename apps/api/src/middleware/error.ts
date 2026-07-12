import type { ErrorHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { logger } from './logger.js';

export const errorHandler: ErrorHandler = (err, c) => {
  if (err instanceof HTTPException) {
    return c.json(
      { success: false, error: err.message },
      err.status,
    );
  }

  logger.error({ err, message: err.message }, 'Unhandled server error');

  return c.json(
    { success: false, error: 'Internal server error' },
    500,
  );
};