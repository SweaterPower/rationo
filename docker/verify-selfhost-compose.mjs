#!/usr/bin/env node
// Invariant check for the personal self-hosted stack (docker-compose.selfhost.yml).
//
// docker/verify-prod-compose.mjs already guards the prod file. This one has its
// own promises — "one command on a clean machine", "your data lives in a
// volume", "nothing is open to the internet" — and those rot silently just as
// well. It renders the real compose config and asserts them.
//
// Usage:
//   node docker/verify-selfhost-compose.mjs
//
// Exits 0 and prints one line per check, exits 1 if any invariant is broken.
// No dependencies, does not start anything.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDatabaseUrl } from './build-database-url.mjs';

const dockerDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(dockerDir, '..');
const selfhostCompose = join(dockerDir, 'docker-compose.selfhost.yml');
const prodCompose = join(dockerDir, 'docker-compose.prod.yml');
const envScript = join(repoRoot, 'scripts', 'selfhost-env.mjs');

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log('ok   ' + name);
  } catch (err) {
    failures += 1;
    console.log('FAIL ' + name + '\n     ' + err.message);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const SERVICES = ['postgres', 'redis', 'api', 'web'];

function composeConfig(file, envBody) {
  const dir = mkdtempSync(join(tmpdir(), 'rationo-selfhost-'));
  const envFile = join(dir, '.env.check');
  writeFileSync(envFile, envBody);
  try {
    const out = execFileSync(
      'docker',
      ['compose', '-f', file, '--env-file', envFile, 'config', '--format', 'json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return JSON.parse(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// What a fresh install hands to compose: the generator's real output shape.
const SAMPLE_ENV = [
  'POSTGRES_PASSWORD=' + 'a1b2c3d4'.repeat(6),
  'AUTH_SECRET=' + 'e5f6a7b8'.repeat(8),
  'WEB_PORT=3080',
  'API_PORT=3081',
  'POSTGRES_PORT=5480',
  'REDIS_PORT=6480',
  'NEXT_PUBLIC_API_URL=http://example-box:3081/api',
  '',
].join('\n');

const config = composeConfig(selfhostCompose, SAMPLE_ENV);
const services = config.services;
const apiEnv = (services.api && services.api.environment) || {};

check('selfhost compose renders and declares the four services', () => {
  const missing = SERVICES.filter((s) => !services[s]);
  assert(missing.length === 0, 'missing services: ' + missing.join(', '));
});

check('prod compose is untouched by this profile', () => {
  const prod = readFileSync(prodCompose, 'utf8');
  assert(prod.indexOf('selfhost') === -1, 'prod compose references the selfhost file');
  const selfhost = readFileSync(selfhostCompose, 'utf8');
  assert(
    selfhost.indexOf('docker/Dockerfile.prod') !== -1,
    'selfhost must build from Dockerfile.prod',
  );
  assert(selfhost !== prod, 'selfhost must not be a copy of prod');
});

check('it has its own compose project name, so its volumes are stable', () => {
  assert(config.name && config.name !== 'docker', 'project name is "' + config.name + '"');
  const prodName = composeConfig(prodCompose, 'POSTGRES_PASSWORD=x\nAUTH_SECRET=y\n').name;
  assert(
    config.name !== prodName,
    'selfhost reuses the prod project name — both stacks would share volumes',
  );
  const volumes = Object.keys(config.volumes || {});
  for (const name of ['pgdata', 'redisdata']) {
    assert(volumes.indexOf(name) !== -1, 'missing named volume ' + name);
  }
});

check('database and cache data live in named volumes, never a bind mount', () => {
  const expected = [
    ['postgres', 'pgdata', '/var/lib/postgresql/data'],
    ['redis', 'redisdata', '/data'],
  ];
  for (const item of expected) {
    const name = item[0];
    const volume = item[1];
    const target = item[2];
    const mounts = (services[name] && services[name].volumes) || [];
    const mount = mounts.find((m) => m.target === target);
    assert(mount, name + ' has no mount at ' + target);
    assert(
      mount.type === 'volume',
      name + ' mounts ' + mount.type + ' — data would not survive a rebuild',
    );
    assert(
      String(mount.source).indexOf(volume) !== -1,
      name + ' volume at ' + target + ' is ' + mount.source,
    );
  }
  for (const name of Object.keys(services)) {
    const mounts = services[name].volumes || [];
    for (const mount of mounts) {
      assert(
        mount.type !== 'bind',
        name + ' bind-mounts ' + mount.source + '; a clean machine has no checkout',
      );
    }
  }
});

check('nothing is reachable from outside the machine by default', () => {
  const text = readFileSync(selfhostCompose, 'utf8');
  assert(text.indexOf('SELFHOST_BIND:-127.0.0.1') !== -1, 'ports must default to 127.0.0.1');
  const published = [];
  for (const name of Object.keys(services)) {
    const ports = services[name].ports || [];
    for (const port of ports)
      published.push({ name: name, published: port.published, host_ip: port.host_ip });
  }
  assert(
    published.length >= 4,
    'expected the four services to publish a port, got ' + published.length,
  );
  for (const port of published) {
    assert(
      port.host_ip === '127.0.0.1',
      port.name + ' publishes on ' + (port.host_ip || '0.0.0.0'),
    );
  }
  // The sample env moves every port: the mapping must follow the env.
  const byName = {};
  for (const port of published) byName[port.name] = String(port.published);
  assert(byName.web === '3080', 'WEB_PORT is not honoured: web publishes ' + byName.web);
  assert(byName.api === '3081', 'API_PORT is not honoured: api publishes ' + byName.api);
  assert(
    byName.postgres === '5480',
    'POSTGRES_PORT is not honoured: postgres publishes ' + byName.postgres,
  );
  assert(byName.redis === '6480', 'REDIS_PORT is not honoured: redis publishes ' + byName.redis);
});

check('every service has a healthcheck that means something, and restarts', () => {
  for (const name of Object.keys(services)) {
    const svc = services[name];
    assert(svc.healthcheck && svc.healthcheck.test, name + ' has no healthcheck');
    assert(!svc.healthcheck.disable, name + ' disables its healthcheck');
    assert(svc.restart === 'unless-stopped', name + ' restart is ' + (svc.restart || 'unset'));
  }
  const apiTest = [].concat(services.api.healthcheck.test).join(' ');
  assert(
    apiTest.indexOf('healthcheck-api.mjs') !== -1,
    'api healthcheck must read the database, not only /api/health',
  );
  const webTest = [].concat(services.web.healthcheck.test).join(' ');
  assert(/127\.0\.0\.1:3000/.test(webTest), 'web healthcheck does not fetch the server');
});

check('api and web wait for their dependencies to be healthy', () => {
  const api = services.api.depends_on || {};
  assert(
    api.postgres &&
      api.postgres.condition === 'service_healthy' &&
      api.redis &&
      api.redis.condition === 'service_healthy',
    'api must start only when postgres and redis are healthy',
  );
  const web = services.web.depends_on || {};
  assert(
    web.api && web.api.condition === 'service_healthy',
    'web must start only when the api is healthy',
  );
});

check('the browser gets the address the operator actually opened', () => {
  const args = (services.web.build && services.web.build.args) || {};
  assert(
    String(args.NEXT_PUBLIC_API_URL || '').indexOf('example-box:3081') !== -1,
    'NEXT_PUBLIC_API_URL is not passed through: got ' + JSON.stringify(args.NEXT_PUBLIC_API_URL),
  );
});

check('secrets come from the env file and are never baked in', () => {
  const text = readFileSync(selfhostCompose, 'utf8');
  assert(
    text.indexOf('POSTGRES_PASSWORD:-') !== -1,
    'POSTGRES_PASSWORD must come from the environment',
  );
  assert(text.indexOf('AUTH_SECRET:-') !== -1, 'AUTH_SECRET must come from the environment');
  for (const secret of ['change-me', 'rationo_pass', 'password123']) {
    assert(text.indexOf(secret) === -1, 'the compose file hardcodes ' + secret);
  }
  assert(
    /^a1b2c3d4/.test(String(apiEnv.POSTGRES_PASSWORD)),
    'compose did not pass the generated password through',
  );
  assert(
    apiEnv.NODE_ENV === 'production',
    'api must run with NODE_ENV=production (X-User-Id auth is dev-only)',
  );
  assert(
    apiEnv.DATABASE_URL === '',
    'DATABASE_URL must be assembled inside the container from parts',
  );
  const url = buildDatabaseUrl(apiEnv);
  assert(new URL(url).password.length > 0, 'the env parts do not produce a database password');
});

check('the env generator creates the secrets once and never rewrites them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rationo-envgen-'));
  try {
    // The generator derives its path from its own location, so a copy of the
    // script inside a temporary scripts/ + docker/ pair exercises the real code
    // without touching the checkout.
    mkdirSync(join(dir, 'scripts'));
    mkdirSync(join(dir, 'docker'));
    const copy = join(dir, 'scripts', 'gen.mjs');
    writeFileSync(copy, readFileSync(envScript, 'utf8'));
    const run = function () {
      return execFileSync(process.execPath, [copy].concat(Array.prototype.slice.call(arguments)), {
        encoding: 'utf8',
      });
    };
    const path = join(dir, 'docker', '.env.selfhost');

    const first = run();
    assert(first.indexOf('created') !== -1, 'first run did not create the file: ' + first);
    const created = readFileSync(path, 'utf8');
    const second = run();
    assert(second.indexOf('left untouched') !== -1, 'second run rewrote the file: ' + second);
    assert(readFileSync(path, 'utf8') === created, 'the env file changed on a second run');

    const parsed = {};
    for (const line of created.split('\n')) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (match) parsed[match[1]] = match[2];
    }
    assert(
      (parsed.POSTGRES_PASSWORD || '').length >= 32,
      'generated POSTGRES_PASSWORD is too short',
    );
    assert((parsed.AUTH_SECRET || '').length >= 48, 'generated AUTH_SECRET is too short');
    assert(
      /^[0-9a-f]+$/.test(parsed.POSTGRES_PASSWORD || ''),
      'POSTGRES_PASSWORD must be hex, not base64',
    );
    assert(/^[0-9a-f]+$/.test(parsed.AUTH_SECRET || ''), 'AUTH_SECRET must be hex');

    writeFileSync(path, created.replace(/^AUTH_SECRET=.*$/m, 'AUTH_SECRET='));
    const repaired = run();
    assert(repaired.indexOf('filled') !== -1, 'a blank AUTH_SECRET was not repaired: ' + repaired);

    const before = readFileSync(path, 'utf8');
    const forced = run('--force');
    assert(forced.indexOf('rotated') !== -1, '--force did not rotate: ' + forced);
    assert(readFileSync(path, 'utf8') !== before, '--force left the file unchanged');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check('the one-command launcher validates, waits for health and fails loudly', () => {
  const launcher = readFileSync(join(repoRoot, 'scripts', 'selfhost-up.mjs'), 'utf8');
  assert(launcher.indexOf("'up', '-d', '--build'") !== -1, 'launcher does not run "up -d --build"');
  assert(
    launcher.indexOf("'config', '--quiet'") !== -1,
    'launcher must validate the compose config first',
  );
  assert(launcher.indexOf('ensureSelfhostEnv') !== -1, 'launcher must create the env file itself');
  assert(/healthy/i.test(launcher), 'launcher must wait for healthy services');
  assert(launcher.indexOf('process.exit(1)') !== -1, 'launcher must exit non-zero on failure');
});

check('the selfhost env file is never committed', () => {
  const ignore = readFileSync(join(dockerDir, '.gitignore'), 'utf8');
  assert(
    /^\.env\.\*$/m.test(ignore),
    'docker/.gitignore must cover .env.* — .env.selfhost would be committed',
  );
  assert(!/^!\.env\.selfhost$/m.test(ignore), 'docker/.gitignore un-ignores .env.selfhost');
});

if (failures > 0) {
  console.log('\n' + failures + ' check(s) failed.');
  process.exit(1);
}
console.log('\nAll selfhost compose invariants hold.');
