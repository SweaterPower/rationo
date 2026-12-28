import { bodyLimit } from 'hono/body-limit';

/**
 * Request body limit (R-9.7).
 *
 * The previous guard only compared the Content-Length header, so a chunked
 * request (or any request without that header) was never measured and could
 * buffer an unbounded body. Hono's bodyLimit checks Content-Length when it is
 * trustworthy and otherwise streams the body, counting real bytes before the
 * request reaches a route.
 */
export const MAX_BODY_BYTES = 102_400;

export function requestBodyLimit() {
  return bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ success: false, error: 'Request body too large (max 100KB)' }, 413),
  });
}
