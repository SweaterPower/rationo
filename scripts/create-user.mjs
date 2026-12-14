#!/usr/bin/env node
// Creates (or resets the password of) the login user for password mode (R-7.2).
//
// The self-hosted Rationo has no public sign-up: the owner is created once on the
// server. This script talks to the database directly and reuses the API's own
// scrypt hashing, so the stored value is always in the format the login path
// expects.
//
// Usage (inside the app container, where DATABASE_URL and the built packages
// are available):
//
//   docker compose -f docker/docker-compose.yml run --rm -T app \
//     node scripts/create-user.mjs --email owner@example.com
//
// The password is read from stdin (hidden when stdin is a TTY, so it never ends
// up in shell history). Pass --name "..." to set a display name.
//
// Exit codes: 0 created/updated, 1 bad usage or missing DATABASE_URL.

import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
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

async function main() {
  const email = arg('--email');
  const name = arg('--name') ?? 'Local User';
  if (!email) {
    console.error('Usage: node scripts/create-user.mjs --email owner@example.com [--name "Owner"]');
    process.exit(1);
  }
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is required (run inside the app container).');
    process.exit(1);
  }

  // The hashing and the query live in the API source; load them through tsx so
  // this script never re-implements the scrypt format.
  const { hashPassword } = await import(resolve(root, 'apps/api/src/services/password.ts'));
  const password = await readPassword('Password (min 8 characters): ');
  if (password.length < 8) {
    console.error('Password must be at least 8 characters.');
    process.exit(1);
  }
  const passwordHash = await hashPassword(password);

  const postgres = (await import('postgres')).default;
  const sql = postgres(process.env.DATABASE_URL, { max: 1 });
  try {
    const rows = await sql`
      INSERT INTO users (email, name, password_hash)
      VALUES (${email.trim().toLowerCase()}, ${name}, ${passwordHash})
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, updated_at = now()
      RETURNING id, email
    `;
    console.log(`Password set for ${rows[0].email} (user ${rows[0].id}).`);
    if (process.env.AUTH_MODE !== 'password' && process.env.NODE_ENV !== 'production') {
      console.log(
        'Note: the API only uses password login when AUTH_MODE=password or in production.',
      );
    }
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err?.message ?? err);
  process.exit(1);
});
