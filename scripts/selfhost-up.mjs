#!/usr/bin/env node
// One-command start for the personal self-hosted stack (R-6.1).
//
//   node scripts/selfhost-up.mjs
//
// Does exactly three things, in this order, and then gets out of the way:
//
//   1. makes sure docker/.env.selfhost has POSTGRES_PASSWORD and AUTH_SECRET
//      (generated once, never rewritten — see scripts/selfhost-env.mjs);
//   2. builds and starts the stack in the background;
//   3. waits until every service reports healthy and prints the address.
//
// It is a wrapper, not a second source of truth: the stack is
// docker/docker-compose.selfhost.yml, and every flag after "--" is passed
// straight to "docker compose" (e.g. "-- --pull always").
//
// Exit codes: 0 stack healthy, 1 anything went wrong (compose config invalid,
// build failed, a service never became healthy). On failure it prints the
// relevant logs: a personal server has no dashboard to open.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureSelfhostEnv, envPath, parseEnv } from './selfhost-env.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const composeFile = join(repoRoot, 'docker', 'docker-compose.selfhost.yml');
const HEALTH_TIMEOUT_MS = 10 * 60 * 1000;
const POLL_MS = 3000;

function run(args, { capture = false } = {}) {
  const result = spawnSync(
    'docker',
    ['compose', '-f', composeFile, '--env-file', envPath, ...args],
    { cwd: repoRoot, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit' },
  );
  if (result.error) throw new Error('docker is not runnable: ' + result.error.message);
  return result;
}

function fail(message, hint) {
  console.error('\nFAIL ' + message);
  if (hint) console.error('\n' + hint);
  process.exit(1);
}

const passthrough = process.argv.slice(2);
if (passthrough[0] === '--') passthrough.shift();

if (!existsSync(composeFile) || !existsSync(join(repoRoot, 'docker', 'Dockerfile.prod'))) {
  fail(
    'docker/docker-compose.selfhost.yml or docker/Dockerfile.prod is missing',
    'Run this from the Rationo repository root.',
  );
}
for (const helper of ['web-api-url-boot.mjs', 'web-api-url-cli.mjs']) {
  if (!existsSync(join(repoRoot, 'docker', helper))) {
    fail(
      'docker/' + helper + ' is missing',
      'The web image copies it in to decide the API address at run time (R-7.1).',
    );
  }
}

let env;
try {
  env = ensureSelfhostEnv();
} catch (err) {
  // An unsupported SELFHOST_TLS (e.g. "caddy" from the older plan) is a
  // configuration decision, not a crash: say what to write instead.
  fail('the env file says ' + (err && err.message ? err.message : String(err)));
}
console.log(
  env.created ? 'ok   created ' + env.path + ' with fresh secrets' : 'ok   using ' + env.path,
);
if (env.normalized.length > 0) {
  console.log('ok   repaired ' + env.normalized.join(', ') + ' (behind nginx both are fixed)');
}

// "config" first: a typo in the compose file fails here with a readable
// message, instead of a half-built stack three minutes later.
const check = run(['config', '--quiet'], { capture: true });
if (check.status !== 0) {
  fail('docker compose config rejected the stack', (check.stderr || '').trim() || '(no output)');
}

const values = parseEnv(readFileSync(envPath, 'utf8'));

console.log('ok   compose config is valid; building and starting (a few minutes the first time)');
const up = run(['up', '-d', '--build', ...passthrough]);
if (up.status !== 0) {
  fail(
    'docker compose up failed',
    'Fix what is printed above and run the same command again. Nothing was deleted: the volumes and the env file stay. If it says "address already in use", set the port in ' +
      envPath +
      ' and retry.',
  );
}

// Tail the stack's own health status instead of probing ports from the host:
// the healthchecks are the authority (api reads a real table, web fetches /).
const deadline = Date.now() + HEALTH_TIMEOUT_MS;
let services = [];
for (;;) {
  const ps = run(['ps', '--format', 'json'], { capture: true });
  services = (ps.stdout || '')
    .split('\n')
    .filter((l) => l.trim().startsWith('{'))
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  // Compose v5 reports State: "running" and Health: "healthy" as separate
  // fields (older versions folded "healthy" into State). Read both so a
  // healthy stack is not mistaken for a starting one.
  const isBroken = (s) =>
    /unhealthy|exited|dead/i.test(s.State || '') || /unhealthy/i.test(s.Health || '');
  const isHealthy = (s) => (s.Health ? /healthy/i.test(s.Health) : /running/i.test(s.State || ''));

  const broken = services.filter(isBroken);
  if (broken.length > 0) {
    run(['logs', '--tail', '40', ...broken.map((s) => s.Service)]);
    fail(
      broken.map((s) => s.Service).join(', ') + ' did not become healthy',
      'The logs above say why. Common causes: ports already taken (change WEB_PORT/API_PORT in ' +
        envPath +
        '), or an empty AUTH_SECRET.',
    );
  }
  if (services.length > 0 && services.every(isHealthy)) break;
  if (Date.now() > deadline) {
    run(['ps']);
    fail(
      'services still not healthy after ' + HEALTH_TIMEOUT_MS / 60000 + ' minutes',
      'Run "docker compose -f docker/docker-compose.selfhost.yml ps" and read the logs.',
    );
  }
  spawnSync('sleep', [String(POLL_MS / 1000)]);
}

const bind =
  values.SELFHOST_BIND && values.SELFHOST_BIND !== '0.0.0.0' ? values.SELFHOST_BIND : 'localhost';
console.log('\nRationo is up.');
console.log('  open   http://' + bind + ':' + (values.WEB_PORT || '3000') + '/');
console.log(
  '  proxy  http://127.0.0.1:' +
    (values.WEB_PORT || '3000') +
    ' and /api -> http://127.0.0.1:' +
    (values.API_PORT || '3001') +
    ' (nginx; docs/self-host.md)',
);
console.log('  data   named volumes rationo-selfhost_pgdata and rationo-selfhost_redisdata');
console.log(
  '  stop   docker compose -f docker/docker-compose.selfhost.yml --env-file docker/.env.selfhost down',
);
console.log(
  '  logs   docker compose -f docker/docker-compose.selfhost.yml --env-file docker/.env.selfhost logs -f api',
);
