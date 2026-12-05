/**
 * Turning raw client/API error strings into something a person can act on.
 *
 * `requestJson` reports failures as terse machine-adjacent strings ("Network
 * error: Failed to fetch", "API returned HTTP 502", "Request timed out"). Those
 * are fine in a log and useless on screen, so every error surface in the app
 * runs them through `humanizeError` first.
 */

const FALLBACK =
  'Something went wrong on our side. Try again — if it keeps happening, reload the page.';

const RULES: Array<[RegExp, string]> = [
  [
    /timed?\s?out/i,
    'The Rationo server is taking too long to answer. Your changes are not lost — try again in a moment.',
  ],
  [
    /network error|failed to fetch|econnrefused|unreachable|load failed/i,
    "We can't reach the Rationo server right now. Check that it's running, then try again.",
  ],
  [
    /HTTP 401|HTTP 403/i,
    "You're not signed in with access to this. Reload the page to sign in again.",
  ],
  [/HTTP 404/i, "We couldn't find that — it may have been deleted or you may be on an old link."],
  [
    /HTTP 409/i,
    'Someone else changed this first. Reload to see the latest version, then repeat your change.',
  ],
  [
    /HTTP 429/i,
    "You're going a bit fast — the app is rate limiting requests. Wait a few seconds and try again.",
  ],
  [/HTTP 5\d\d/i, 'The Rationo server hit a problem and could not finish. Try again in a moment.'],
];

/**
 * @param raw whatever the client or error boundary produced (may be empty).
 * @param fallbackContext optional human sentence naming the action, e.g.
 *   "We couldn't load your plans" — used when nothing more specific applies.
 */
export function humanizeError(raw?: string | null, fallbackContext?: string): string {
  const message = (raw ?? '').trim();
  if (!message) return fallbackContext ?? FALLBACK;

  for (const [pattern, replacement] of RULES) {
    if (pattern.test(message)) return replacement;
  }

  // Anything else (a 400 from the API, our own copy) is already prose: keep it,
  // and let the surrounding ErrorState supply the "what now" line.
  if (/^API returned HTTP \d{3}$/i.test(message)) return FALLBACK;

  return message.length > 240 ? `${message.slice(0, 237)}…` : message;
}
