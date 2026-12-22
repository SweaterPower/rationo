#!/usr/bin/env node
// Creates (or resets the password of) the login user for password mode (R-7.2).
//
// The self-hosted Rationo has no public sign-up: the owner is created once on the
// server. This script talks to the database directly and stores the password in
// the same scrypt format the login path verifies.
//
// Usage (inside the running api container of a deployment):
//
//   docker compose -f docker/docker-compose.selfhost.yml exec api \
//     node scripts/create-user.mjs --email owner@example.com
//
// The password is read from stdin (hidden when stdin is a TTY, so it never ends
// up in shell history). Pass --name "..." to set a display name.
//
// Runs in the production image too: it is plain JavaScript with no build step,
// and it uses only production dependencies (@rationo/database, postgres) — the
// image installs with --omit=dev, so there is no tsx and no TypeScript source
// to import.
//
// Exit codes: 0 created/updated, 1 bad usage or missing DATABASE_URL.

import { createInterface } from 'node:readline';
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { databaseUrlFromEnv } from '../docker/build-database-url.mjs';

// Kept in step with apps/api/src/services/password.ts (a unit test compares the
// two formats end to end). The format is self-describing, so old hashes keep
// verifying if these parameters ever change:
//
//   scrypt$<N>$<r>$<p>$<salt-b64url>$<hash-b64url>
const PARAMS = { N: 16384, r: 8, p: 1, keylen: 32, saltLen: 16 };

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

/** Hashes a password exactly like the API does; see the local scrypt wrapper there. */
export function hashPassword(password, params = PARAMS) {
  const salt = randomBytes(params.saltLen);
  return new Promise((resolve, reject) => {
    scryptCb(
      password,
      salt,
      params.keylen,
      { N: params.N, r: params.r, p: params.p, maxmem: 128 * 1024 * 1024 },
      (err, key) => {
        if (err) return reject(err);
        resolve(
          [
            'scrypt',
            params.N,
            params.r,
            params.p,
            salt.toString('base64url'),
            key.toString('base64url'),
          ].join('$'),
        );
      },
    );
  });
}

/** Verifies a password against a stored hash (same as the API's login check). */
export function verifyPassword(password, stored) {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return Promise.resolve(false);
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64url');
  return new Promise((resolve) => {
    scryptCb(
      password,
      Buffer.from(saltB64, 'base64url'),
      expected.length,
      { N: Number(N), r: Number(r), p: Number(p), maxmem: 128 * 1024 * 1024 },
      (err, key) => {
        if (err) return resolve(false);
        resolve(key.length === expected.length && timingSafeEqual(key, expected));
      },
    );
  });
}

/** Reads a line from stdin; hides the echo when the terminal supports it. */
async function readPassword(prompt) {
  if (!process.stdin.isTTY) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8').split(/\r?\n/)[0] ?? '';
  }
  process.stdout.write(prompt);
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  // `readline` has no hidden mode; mute the terminal for the duration of the read.
  /** @type {any} */ (rl)._writeToOutput = () => {};
  const answer = await new Promise((res) => rl.question('', res));
  rl.close();
  process.stdout.write('\n');
  return answer;
}

/**
 * Resolve the database URL the same way the API entrypoint does.
 *
 * `docker compose exec api node scripts/create-user.mjs` skips the entrypoint,
 * so DATABASE_URL is not exported for that one-off process. The container still
 * carries POSTGRES_*; build the URL from those (percent-encoding included) so
 * the documented command works without an inline env wrapper.
 */
export function resolveDatabaseUrl(env = process.env) {
  const explicit = (env.DATABASE_URL ?? '').trim();
  if (explicit) return explicit;
  if (!env.POSTGRES_PASSWORD) return '';
  return databaseUrlFromEnv(env);
}

async function main() {
  const email = arg('--email');
  const name = arg('--name') ?? 'Local User';
  if (!email) {
    console.error('Usage: node scripts/create-user.mjs --email owner@example.com [--name "Owner"]');
    process.exit(1);
  }
  process.env.DATABASE_URL = resolveDatabaseUrl(process.env);
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is required (run inside the api container with POSTGRES_* set).');
    process.exit(1);
  }

  const password = await readPassword('Password (min 8 characters): ');
  if (password.length < 8) {
    console.error('Password must be at least 8 characters.');
    process.exit(1);
  }
  const passwordHash = await hashPassword(password);

  // The workspace package is the same code the API boots against (schema and
  // connection), so the script needs no second copy of either.
  const { getDb, closeDb, users } = await import('@rationo/database');
  const { sql } = await import('drizzle-orm');
  const db = getDb();
  try {
    const rows = await db
      .insert(users)
      .values({ email: email.trim().toLowerCase(), name, passwordHash })
      .onConflictDoUpdate({
        target: users.email,
        set: { passwordHash: sql`excluded.password_hash`, updatedAt: sql`now()` },
      })
      .returning({ id: users.id, email: users.email });
    console.log(`Password set for ${rows[0].email} (user ${rows[0].id}).`);
    if (process.env.AUTH_MODE !== 'password' && process.env.NODE_ENV !== 'production') {
      console.log(
        'Note: the API only uses password login when AUTH_MODE=password or in production.',
      );
    }
  } finally {
    await closeDb();
  }
}

// Only run when invoked as a command. The exports above are imported (and
// unit-tested) from the API test suite, where starting the CLI would read the
// test runner's stdin and exit the process.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err?.message ?? err);
    process.exit(1);
  });
}
