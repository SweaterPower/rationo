import type { ErrorHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { logger } from './logger.js';

export const errorHandler: ErrorHandler = (err, c) => {
  if (err instanceof HTTPException) {
    // An exception may carry a fully-formed response (e.g. the version-conflict
    // body from the planner routes). Return it verbatim instead of flattening.
    const res = err.getResponse();
    if (res.headers.get('content-type')?.includes('application/json')) {
      return res;
    }
    return c.json({ success: false, error: err.message }, err.status);
  }

  logger.error({ err, message: err.message }, 'Unhandled server error');

  return c.json({ success: false, error: 'Internal server error' }, 500);
};
