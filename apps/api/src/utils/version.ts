/**
 * `If-Match` parsing for optimistic concurrency (contract §4).
 *
 * The header is the preferred way to send the version a client read. Its two
 * legal states are: absent (unconditional write, last-write-wins) and a single
 * version number, optionally quoted as an entity tag. Anything else — free
 * text, a template that was never rendered, a range, a decimal — used to be
 * silently dropped by `parseInt`, which turned a lost concurrency guard into a
 * quiet overwrite. That is worse than a hard error: the client believed it was
 * protected. Now such a header is rejected and the write does not happen.
 */

/** Raised when `If-Match` is present but cannot be read as a version number. */
export class IfMatchError extends Error {
  constructor(readonly value: string) {
    super(
      `If-Match must be a single version number such as "3" (received "${value}"). ` +
        'Send the version you read from the entity, or omit the header for an unconditional write.',
    );
    this.name = 'IfMatchError';
  }
}

const DIGITS_ONLY = /^\d+$/;

/**
 * Read a version from an `If-Match` header value.
 *
 * @returns the version, or `undefined` when the header is absent/empty.
 * @throws {IfMatchError} when the header is present but not a version number.
 */
export function parseIfMatch(header: string | null | undefined): number | undefined {
  if (header === null || header === undefined) return undefined;
  const raw = header.trim();
  if (raw === '') return undefined;

  // Entity tags are quoted; a weak tag (`W/"3"`) carries the same version.
  const tag = raw
    .replace(/^W\//i, '')
    .replace(/^"(.*)"$/, '$1')
    .trim();
  if (!DIGITS_ONLY.test(tag)) throw new IfMatchError(raw);

  const version = Number(tag);
  if (!Number.isSafeInteger(version) || version < 1) throw new IfMatchError(raw);
  return version;
}
