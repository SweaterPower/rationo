#!/usr/bin/env node
// Invariant check for docker/docker-compose.prod.yml.
//
// The prod stack is config, not code, so there is nothing to unit-test in the
// usual sense — but its promises are exactly the kind that rot silently: a
// published database port, a re-added bind mount, a missing healthcheck. This
// script renders the real compose config (the same `docker compose config` the
// accept criterion names) and asserts those promises against it.
//
// Usage:
//   node docker/verify-prod-compose.mjs
//
// Exits 0 and prints one line per check on success, exits 1 on the first broken
// invariant. No dependencies, no network, does not start anything.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDatabaseUrl, databaseUrlFromEnv } from './build-database-url.mjs';

const dockerDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(dockerDir, '..');
const prodCompose = join(dockerDir, 'docker-compose.prod.yml');
const devCompose = join(dockerDir, 'docker-compose.yml');

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failures += 1;
    console.log(`FAIL ${name}\n     ${err.message}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/**
 * Renders the prod compose file the way the accept criterion does.
 *
 * `envBody` lets one check render with a hostile password — the point of the
 * regression this script missed before: `config` is happy with any string,
 * and only the runtime disagrees.
 */
function renderProdConfig(envBody = 'POSTGRES_PASSWORD=check-only\nAUTH_SECRET=check-only\n') {
  // Throwaway env file: secrets are required to be supplied, not baked in, so
  // the check must not depend on the developer's real .env.prod.
  const dir = mkdtempSync(join(tmpdir(), 'rationo-prod-'));
  const envFile = join(dir, '.env.prod');
  writeFileSync(envFile, envBody);
  try {
    const out = execFileSync(
      'docker',
      ['compose', '-f', prodCompose, '--env-file', envFile, 'config', '--format', 'json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return JSON.parse(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const config = renderProdConfig();
const services = config.services ?? {};

check('prod compose renders and declares the four services', () => {
  assert(
    ['postgres', 'redis', 'api', 'web'].every((s) => s in services),
    `missing services: ${['postgres', 'redis', 'api', 'web'].filter((s) => !(s in services)).join(', ')}`,
  );
});

check('dev compose is a separate, untouched file', () => {
  const dev = readFileSync(devCompose, 'utf8');
  assert(
    !dev.includes('docker-compose.prod.yml'),
    'dev compose should not reference the prod file',
  );
  const prod = readFileSync(prodCompose, 'utf8');
  assert(prod !== dev, 'prod compose must not be a copy of the dev file');
  assert(
    prod.includes('Dockerfile.prod'),
    'prod compose must build from Dockerfile.prod, not the dev Dockerfile',
  );
});

check('database and cache publish no ports to the host', () => {
  for (const name of ['postgres', 'redis']) {
    const published = services[name]?.ports ?? [];
    assert(
      published.length === 0,
      `${name} publishes ${published.map((p) => p.published).join(', ')} — it must stay internal`,
    );
  }
});

check('only api and web publish ports', () => {
  const published = Object.entries(services)
    .filter(([, svc]) => (svc.ports ?? []).length > 0)
    .map(([name]) => name)
    .sort();
  assert(
    published.join(',') === 'api,web',
    `expected only api,web to publish ports, got: ${published.join(',') || 'none'}`,
  );
});

check('nothing is bind-mounted from the host (built images only)', () => {
  for (const [name, svc] of Object.entries(services)) {
    for (const mount of svc.volumes ?? []) {
      assert(
        mount.type !== 'bind',
        `${name} bind-mounts ${mount.source} → ${mount.target}; prod must run the built image`,
      );
    }
  }
});

check('every service has a healthcheck', () => {
  for (const [name, svc] of Object.entries(services)) {
    assert(svc.healthcheck?.test, `${name} has no healthcheck`);
    assert(!svc.healthcheck.disable, `${name} explicitly disables its healthcheck`);
  }
});

check('every service restarts unless stopped', () => {
  for (const [name, svc] of Object.entries(services)) {
    assert(
      svc.restart === 'unless-stopped',
      `${name} restart policy is ${svc.restart ?? 'unset'}, expected unless-stopped`,
    );
  }
});

check('api and web are built from the prod Dockerfile targets', () => {
  for (const name of ['api', 'web']) {
    const build = services[name]?.build;
    assert(build, `${name} has no build section`);
    assert(
      String(build.dockerfile ?? '').endsWith('Dockerfile.prod'),
      `${name} builds from ${build.dockerfile ?? 'nothing'}`,
    );
    assert(build.target === name, `${name} builds target ${build.target}`);
  }
});

check('api starts the compiled server, not a watcher', () => {
  const command = [services.api?.command ?? [], services.api?.entrypoint ?? []].flat().join(' ');
  assert(!command.includes('watch'), `api command still contains a watcher: ${command}`);
  assert(!command.includes('tsx'), `api command runs tsx instead of node: ${command}`);
  const image = readFileSync(join(dockerDir, 'Dockerfile.prod'), 'utf8');
  assert(
    image.includes('CMD ["node", "apps/api/dist/index.js"]'),
    'Dockerfile.prod api target must start the compiled entry point',
  );
});

check('secrets are supplied, not baked in', () => {
  const prod = readFileSync(prodCompose, 'utf8');
  assert(
    /\$\{POSTGRES_PASSWORD:-\}/.test(prod),
    'POSTGRES_PASSWORD must come from the environment with an empty default',
  );
  assert(
    /\$\{AUTH_SECRET:-\}/.test(prod),
    'AUTH_SECRET must come from the environment with an empty default',
  );
  for (const secret of ['rationo_pass', 'change-me']) {
    assert(!prod.includes(secret), `prod compose hardcodes a default secret: ${secret}`);
  }
  assert(
    services.api?.environment?.NODE_ENV === 'production',
    'api must run with NODE_ENV=production',
  );
});

check('api refuses to boot without AUTH_SECRET or with an unparseable DATABASE_URL', () => {
  const entrypoint = [services.api?.entrypoint ?? []].flat().join(' ');
  assert(
    entrypoint.includes('api-entrypoint.sh'),
    'api has no entrypoint — nothing would stop it from booting without AUTH_SECRET',
  );
  const script = readFileSync(join(dockerDir, 'api-entrypoint.sh'), 'utf8');
  assert(
    /AUTH_SECRET/.test(script) && /exit 1/.test(script),
    'api-entrypoint.sh must fail the container when AUTH_SECRET is empty',
  );
  assert(
    /new URL\(/.test(script),
    'api-entrypoint.sh must reject a DATABASE_URL that new URL() cannot parse',
  );
  assert(
    /build-database-url\.mjs/.test(script),
    'api-entrypoint.sh must assemble DATABASE_URL with percent-encoding',
  );
});

// The regression that got this file returned once: `config` renders fine, and
// the container then dies on `new URL()` because the password had a `/` in it.
// `openssl rand -base64 24` produces `/` ~1 time in 3, so this was the normal
// path, not an edge case.
check('a password with / + @ : still yields a DATABASE_URL that parses', () => {
  const env = services.api?.environment ?? {};
  assert(
    'POSTGRES_PASSWORD' in env,
    'api does not receive POSTGRES_PASSWORD — the URL cannot be built from parts',
  );
  assert(
    'POSTGRES_HOST' in env && 'POSTGRES_PORT' in env && 'POSTGRES_DB' in env,
    'api is missing POSTGRES_HOST/PORT/DB, so the URL would have hardcoded defaults',
  );
  // Rendered default is empty on purpose (see .env.prod.example): the built URL
  // then carries an empty password and postgres refuses to initialise.
  assert(
    String(env.DATABASE_URL ?? '') === '',
    `api ships a DATABASE_URL of "${env.DATABASE_URL}" — it must be assembled at boot`,
  );

  const hostile = [
    'aB3/xY9+zz=', // base64 alphabet: what `openssl rand -base64 24` emits
    'p@ss:w/rd#1?2',
    'plain-hex-0123456789abcdef',
  ];
  for (const password of hostile) {
    const url = buildDatabaseUrl({ POSTGRES_PASSWORD: password });
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error(`password ${JSON.stringify(password)} produced an unparseable URL: ${url}`);
    }
    const roundTrip = decodeURIComponent(parsed.password);
    assert(
      roundTrip === password,
      `password ${JSON.stringify(password)} round-trips to ${JSON.stringify(roundTrip)}`,
    );
    assert(
      !/(^postgres:\/\/[^/]*@[^/]*$)/.test(url) || parsed.host === 'postgres:5432',
      'host drifted',
    );
  }

  // Same thing end to end: render the real config with a password that contains
  // the characters base64 emits, then build the URL from the env the container
  // will actually see.
  const base64ish = 'Zm9v/YmFy+9x';
  const rendered = renderProdConfig(`POSTGRES_PASSWORD=${base64ish}\nAUTH_SECRET=check-only\n`);
  const liveEnv = rendered.services?.api?.environment ?? {};
  assert(
    liveEnv.POSTGRES_PASSWORD === base64ish,
    `compose did not pass the password through: got ${JSON.stringify(liveEnv.POSTGRES_PASSWORD)}`,
  );
  let liveParsed;
  try {
    liveParsed = new URL(databaseUrlFromEnv(liveEnv));
  } catch {
    throw new Error(`rendered config yields an unparseable URL: ${databaseUrlFromEnv(liveEnv)}`);
  }
  assert(
    decodeURIComponent(liveParsed.password) === base64ish,
    'the password does not survive compose + URL building',
  );
  assert(liveParsed.host === 'postgres:5432', `unexpected host ${liveParsed.host}`);

  // An explicitly supplied DATABASE_URL wins and is not re-encoded.
  const explicit = 'postgres://u:p%2Fq@db:5432/rationo';
  assert(
    databaseUrlFromEnv({ DATABASE_URL: explicit }) === explicit,
    'an explicit DATABASE_URL must be used verbatim',
  );
  assert(
    databaseUrlFromEnv({ DATABASE_URL: '   ' }).startsWith('postgres://rationo:'),
    'a blank DATABASE_URL must fall back to the POSTGRES_* parts',
  );
});

check('api healthcheck actually reaches the database', () => {
  const test = [services.api?.healthcheck?.test ?? []].flat().join(' ');
  assert(
    test.includes('healthcheck-api.mjs'),
    `api healthcheck is "${test}" — /api/health alone stays green when migrations never ran`,
  );
  const script = readFileSync(join(dockerDir, 'healthcheck-api.mjs'), 'utf8');
  assert(
    /from users/i.test(script),
    'healthcheck-api.mjs must read a real table, not only /api/health',
  );
  assert(
    /api\/health/.test(script),
    'healthcheck-api.mjs must still check that the HTTP server answers',
  );
});

check('the stack has its own compose project name', () => {
  assert(
    config.name && config.name !== 'docker',
    `project name is "${config.name}" — a dev stack would be adopted by the same name`,
  );
});

if (failures > 0) {
  console.log(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll prod compose invariants hold.');
