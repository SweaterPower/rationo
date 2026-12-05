#!/bin/sh
# Boot guards for the production API container (docker/docker-compose.prod.yml).
#
# Every guard here fails the container loudly instead of letting it start in a
# state that looks healthy from the outside:
#
#  * no AUTH_SECRET — the API would answer /api/health with 200 and 500 every
#    authenticated request (production auth has no dev fallback);
#  * unusable DATABASE_URL — `postgres.js` parses the URL with `new URL()`, so a
#    password containing `/` (base64 passwords hit this ~1 in 3) throws
#    ERR_INVALID_URL, migrations never apply and every data route 500s while the
#    HTTP healthcheck stays green.
#
# The URL itself is assembled from POSTGRES_* with percent-encoding by
# docker/build-database-url.mjs, so a generated password cannot break it.
#
# Usage: api-entrypoint.sh <command> [args...]
set -eu

if [ -z "${AUTH_SECRET:-}" ]; then
  echo 'FATAL: AUTH_SECRET is empty — refusing to start (see docker/.env.prod.example)' >&2
  exit 1
fi

# Explicit DATABASE_URL (if any) is used as-is; otherwise it is built from the
# POSTGRES_* parts, which is the path docker-compose.prod.yml takes.
DATABASE_URL="$(node /app/docker/build-database-url.mjs)"
export DATABASE_URL

if [ -z "$DATABASE_URL" ]; then
  echo 'FATAL: DATABASE_URL is empty — refusing to start' >&2
  exit 1
fi

# A hand-written URL can still be malformed; fail before the server starts
# rather than after, where the failure surfaces as 500s on data routes.
node -e '
try {
  new URL(process.env.DATABASE_URL);
} catch {
  console.error(
    "FATAL: DATABASE_URL is not a valid URL — a password containing / @ : ? # " +
      "must be percent-encoded (see docker/.env.prod.example)",
  );
  process.exit(1);
}
'

exec "$@"