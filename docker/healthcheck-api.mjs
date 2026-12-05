#!/usr/bin/env node
// Healthcheck for the production API container (docker/docker-compose.prod.yml).
//
// Two things are checked, because either one alone lies:
//
//  1. the HTTP server answers on /api/health (the port is open, the process is
//     not wedged);
//  2. the database behind it is actually usable — one read against a real table.
//
// (2) exists because /api/health deliberately does not touch Postgres: a stack
// whose migrations never applied answered 200 there and 500 on every data route.
// An unencoded `/` in the password produced exactly that, with a green
// healthcheck, so "healthy" now means "can read the schema".
//
// Exits 0 when both pass, 1 (with a one-line reason on stderr) otherwise.

import { databaseUrlFromEnv } from './build-database-url.mjs';

const HEALTH_URL = `http://127.0.0.1:${process.env.PORT ?? '3001'}/api/health`;

function fail(reason) {
  console.error(`unhealthy: ${reason}`);
  process.exit(1);
}

try {
  const res = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(4_000) });
  if (!res.ok) fail(`${HEALTH_URL} returned HTTP ${res.status}`);
} catch (err) {
  fail(`${HEALTH_URL} is not answering (${err.message})`);
}

let url;
try {
  url = databaseUrlFromEnv();
  new URL(url);
} catch (err) {
  fail(`DATABASE_URL cannot be built (${err.message})`);
}

const { default: postgres } = await import('postgres');
const sql = postgres(url, { max: 1, connect_timeout: 5 });
try {
  // `users` only exists once migrations have run, so this also catches a stack
  // that started against a database the migrations never reached.
  await sql`select 1 as ok from users limit 1`;
} catch (err) {
  await sql.end({ timeout: 1 }).catch(() => {});
  fail(`database is not usable (${err.message})`);
}
await sql.end({ timeout: 1 }).catch(() => {});
