// Builds the API's Postgres connection URL from its parts.
//
// Why this is code and not a compose one-liner: `postgres.js` parses the URL
// with `new URL()`, so a password pasted raw into `postgres://user:PASS@host/db`
// breaks the moment it contains `/`, `@`, `:` or `#`. `openssl rand -base64 24`
// produces `/` roughly one time in three, which used to mean "every third
// generated password silently leaves the stack unable to reach its database".
// Percent-encoding here keeps that from depending on what a human typed.
//
// Used by docker/api-entrypoint.sh (to export DATABASE_URL), by the container
// healthcheck, and by docker/verify-prod-compose.mjs (which asserts a nasty
// password still round-trips).
//
// CLI: prints the URL, so `sh` callers do not have to reimplement it.

/** Percent-encodes every part and assembles the URL. */
export function buildDatabaseUrl(env = process.env) {
  const user = env.POSTGRES_USER || 'rationo';
  const password = env.POSTGRES_PASSWORD ?? '';
  const host = env.POSTGRES_HOST || 'postgres';
  const port = env.POSTGRES_PORT || '5432';
  const database = env.POSTGRES_DB || 'rationo';
  return (
    `postgres://${encodeURIComponent(user)}:${encodeURIComponent(password)}` +
    `@${host}:${port}/${encodeURIComponent(database)}`
  );
}

/** An explicit DATABASE_URL wins (already-encoded URL); otherwise build it. */
export function databaseUrlFromEnv(env = process.env) {
  const explicit = (env.DATABASE_URL ?? '').trim();
  return explicit === '' ? buildDatabaseUrl(env) : explicit;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.write(databaseUrlFromEnv());
}
