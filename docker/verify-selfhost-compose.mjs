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
//   node docker/verify-selfhost-compose.mjs --up   # also checks the running
//                                                  # stack's port bindings
//
// Exits 0 and prints one line per check, exits 1 if any invariant is broken.
// No dependencies, does not start anything.

import { execFileSync, spawnSync } from 'node:child_process';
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

// R-7.1: only the UI and the API are reachable at all, only through the
// loopback the existing nginx proxies to, and below those two the stack has no
// door. A published postgres/redis (or an API bound to 0.0.0.0) is invisible
// in `docker compose ps` until it is being abused.
const NON_PUBLIC = ['postgres', 'redis'];

function publishedPorts(conf) {
  const out = [];
  for (const name of Object.keys(conf.services || {})) {
    for (const port of conf.services[name].ports || []) {
      out.push({ name: name, published: port.published, host_ip: port.host_ip });
    }
  }
  return out;
}

check('the database and the cache publish nothing outside the stack', () => {
  const published = publishedPorts(config);
  for (const port of published) {
    assert(
      NON_PUBLIC.indexOf(port.name) === -1,
      port.name + ' publishes ' + port.published + ' — it used to be loopback, now it must be none',
    );
  }
  for (const name of NON_PUBLIC) {
    assert(!(services[name].ports || []).length, name + ' still has a ports: entry');
  }
  // A mapping that only appears inside a comment is still gone; one in the
  // `ports:` list is not.
  const text = readFileSync(selfhostCompose, 'utf8');
  const live = text
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
  for (const variable of ['POSTGRES_PORT', 'REDIS_PORT']) {
    const hostMapping = new RegExp('\\${' + variable + '\\}:[0-9]+');
    assert(
      !hostMapping.test(live),
      'compose still publishes ' + variable + '; the host port is gone, not remapped',
    );
  }
});

check('only web and api are published, and only on loopback', () => {
  const text = readFileSync(selfhostCompose, 'utf8');
  assert(
    /'127\.0\.0\.1:/.test(text),
    'ports must be pinned to 127.0.0.1 in the file, not taken from the env',
  );
  const published = publishedPorts(config);
  const names = published.map((p) => p.name).sort();
  assert(
    names.join(',') === 'api,web',
    'expected exactly api and web to publish a port, got ' + (names.join(',') || 'none'),
  );
  for (const port of published) {
    assert(
      port.host_ip === '127.0.0.1',
      port.name + ' publishes on ' + (port.host_ip || '0.0.0.0'),
    );
    assert(port.published, port.name + ' has a host port entry with no published port');
  }
  // The sample env moves both ports: the mapping must follow the env.
  const byName = {};
  for (const port of published) byName[port.name] = String(port.published);
  assert(byName.web === '3080', 'WEB_PORT is not honoured: web publishes ' + byName.web);
  assert(byName.api === '3081', 'API_PORT is not honoured: api publishes ' + byName.api);
});

check('a stray SELFHOST_BIND=0.0.0.0 cannot open the stack to the world', () => {
  // The runbook used to tell the operator to set exactly this to reach the
  // app from a phone. Behind nginx it would publish the API next to the proxy,
  // so the generator repairs it; composition with something else must not
  // silently re-open it either.
  const config = composeConfig(selfhostCompose, SAMPLE_ENV + 'SELFHOST_BIND=0.0.0.0\n');
  for (const port of publishedPorts(config)) {
    assert(
      port.host_ip !== '0.0.0.0' && port.host_ip !== '::',
      port.name + ' followed SELFHOST_BIND=0.0.0.0 instead of staying on loopback',
    );
  }
});

// R-7.1 flipped this from "nothing trusts X-Forwarded-*" to "only the local
// proxy is trusted". The API now has a trust-proxy filter, so the stack pins
// TRUST_PROXY=loopback and the verifier checks both halves: the switch is set
// to the safe value in the file, and the code really distrusts non-loopback
// peers (a stranger's X-Forwarded-For/X-Forwarded-Proto is dropped).
check('X-Forwarded-* is trusted only from the loopback proxy', () => {
  const text = readFileSync(selfhostCompose, 'utf8');
  const live = text
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
  assert(
    /TRUST_PROXY:\s*'loopback'/.test(live),
    'compose must pin TRUST_PROXY to loopback (the API distrusts forwarded headers elsewhere)',
  );
  assert(
    text.indexOf('SELFHOST_BIND') === -1 || !/ports:[\s\S]*\$\{SELFHOST_BIND/.test(live),
    'a bind variable must never reach ports:',
  );
  const trustProxy = (() => {
    try {
      return readFileSync(
        join(repoRoot, 'apps', 'api', 'src', 'middleware', 'trust-proxy.ts'),
        'utf8',
      );
    } catch {
      return '';
    }
  })();
  assert(trustProxy.length > 0, 'apps/api/src/middleware/trust-proxy.ts is missing');
  assert(
    /trustProxy\(\)/.test(readFileSync(join(repoRoot, 'apps', 'api', 'src', 'index.ts'), 'utf8')),
    'the trust-proxy middleware is not mounted in apps/api/src/index.ts',
  );
  assert(
    /LOOPBACK/.test(trustProxy) && /127\.0\.0\.1/.test(trustProxy),
    'the trust-proxy filter no longer keys on the loopback peer',
  );
  // Where the risk lives: the rate limiter keys on X-Forwarded-For while there
  // is no user yet. With the filter mounted first that header is only present
  // when the proxy sent it, so nginx must *pin* it to $remote_addr — an
  // appended list would let a client's value choose the bucket and the
  // per-client login limit would be bypassable by rotating the first entry.
  const limiter = readFileSync(
    join(repoRoot, 'apps', 'api', 'src', 'middleware', 'rate-limit.ts'),
    'utf8',
  );
  assert(
    /c\.req\.header\('x-forwarded-for'\)/.test(limiter),
    'rate-limit.ts no longer keys anonymous callers on X-Forwarded-For — ' +
      'update this check, the compose comments and docs/self-host.md together',
  );
  // nginx must pin the header, not append to it.
  const runbook = readFileSync(join(repoRoot, 'docs', 'self-host.md'), 'utf8');
  // "Do **not** add proxy_set_header X-Forwarded-For" is the opposite of a
  // directive. Count the directive only inside a fenced nginx block, and only
  // on a line that is not a comment and whose sentence does not forbid it.
  const fenced = runbook.split('\n');
  let inNginx = false;
  let proxyDirective = false;
  for (const line of fenced) {
    if (/^\s*```/.test(line)) {
      inNginx = /^\s*```nginx/.test(line);
      continue;
    }
    if (!inNginx || /^\s*#/.test(line)) continue;
    if (/proxy_set_header\s+X-Forwarded-For/i.test(line)) proxyDirective = true;
  }
  if (proxyDirective) {
    assert(
      /proxy_set_header\s+X-Forwarded-For[^;]*\$remote_addr\s*;/i.test(runbook),
      'docs/self-host.md forwards X-Forwarded-For without pinning it to $remote_addr',
    );
  }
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
  assert(
    apiTest.indexOf('http://localhost:3001') !== -1,
    'api healthcheck must probe the container itself, not go back out through nginx',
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
  // Build argument: still honoured, so a deliberately fixed URL keeps working.
  const args = (services.web.build && services.web.build.args) || {};
  assert(
    String(args.NEXT_PUBLIC_API_URL || '').indexOf('example-box:3081') !== -1,
    'NEXT_PUBLIC_API_URL is not passed through: got ' + JSON.stringify(args.NEXT_PUBLIC_API_URL),
  );
  // Runtime: without an explicit value the web server answers each request
  // with its own origin, which behind nginx is the domain — the reason a
  // fresh install needs no edit before it works over HTTPS.
  const webEnv = (services.web && services.web.environment) || {};
  assert(
    Object.prototype.hasOwnProperty.call(webEnv, 'NEXT_PUBLIC_API_URL') ||
      webEnv.NEXT_PUBLIC_API_URL === '',
    'web must receive NEXT_PUBLIC_API_URL at runtime (empty = same origin)',
  );
  assert(
    webEnv.NEXT_PUBLIC_API_URL === '' ||
      webEnv.NEXT_PUBLIC_API_URL === 'http://example-box:3081/api',
    'the runtime API URL is neither the env value nor "same origin": ' +
      JSON.stringify(webEnv.NEXT_PUBLIC_API_URL),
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

// R-7.5 — public-mode hygiene. Compose alone cannot show response headers, so
// this check reads the two places the headers are configured and the mount
// points that make them real: the API's security-headers middleware mounted in
// index.ts, and the web app's next.config.js. A silently dropped header
// (renamed middleware, cleared next.config) fails here instead of in a
// scanner report weeks later.
check('public mode ships security headers and no dev headers', () => {
  const apiIndex = readFileSync(join(repoRoot, 'apps', 'api', 'src', 'index.ts'), 'utf8');
  assert(
    /app\.use\('\*',\s*securityHeaders\(\)\)/.test(apiIndex),
    'apps/api/src/index.ts no longer mounts securityHeaders() on every route',
  );
  const secHeaders = readFileSync(
    join(repoRoot, 'apps', 'api', 'src', 'middleware', 'security-headers.ts'),
    'utf8',
  );
  for (const header of [
    'X-Content-Type-Options',
    'Referrer-Policy',
    'Content-Security-Policy',
    'X-Frame-Options',
  ]) {
    assert(secHeaders.indexOf(header) !== -1, 'security-headers.ts lost ' + header);
  }
  assert(
    secHeaders.indexOf("'none'") !== -1 && secHeaders.indexOf('frame-ancestors') !== -1,
    'the API CSP lost its default-src/frame-ancestors baseline',
  );
  const nextConfig = readFileSync(join(repoRoot, 'apps', 'web', 'next.config.js'), 'utf8');
  for (const header of [
    'X-Content-Type-Options',
    'Referrer-Policy',
    'Content-Security-Policy',
    'X-Frame-Options',
  ]) {
    assert(nextConfig.indexOf(header) !== -1, 'apps/web/next.config.js lost ' + header);
  }
  assert(
    /poweredByHeader:\s*false/.test(nextConfig),
    'next.config.js advertises X-Powered-By again',
  );
  assert(
    /async headers\(\)/.test(nextConfig) && /source:\s*'\/:path\*'/.test(nextConfig),
    'next.config.js no longer applies headers to every path',
  );
  // Dev-only identity must stay gated: X-User-Id is rejected in production / password mode.
  const auth = readFileSync(join(repoRoot, 'apps', 'api', 'src', 'middleware', 'auth.ts'), 'utf8');
  assert(
    /if \(isProduction \|\| passwordModeEnabled\(\)\)/.test(auth),
    'auth.ts no longer rejects X-User-Id in production/password mode',
  );
  // Production error hygiene: 5xx never echoes an internal message; the recipe
  // extraction route does not quote the upstream error in production.
  const errorTs = readFileSync(
    join(repoRoot, 'apps', 'api', 'src', 'middleware', 'error.ts'),
    'utf8',
  );
  assert(/Internal server error/.test(errorTs), 'error.ts lost the generic production message');
  assert(
    /res\.status >= 500 && isProduction/.test(errorTs),
    'error.ts echoes 5xx HTTPException messages in production again',
  );
  const recipes = readFileSync(
    join(repoRoot, 'apps', 'api', 'src', 'routes', 'recipes.ts'),
    'utf8',
  );
  assert(
    /NODE_ENV === 'production'/.test(recipes) && /Upstream error/.test(recipes),
    'recipes.ts extraction error quotes the upstream message in production',
  );
  // CSRF: mounted after auth (it reads authVia); the session cookie stays Lax + HttpOnly.
  assert(
    /app\.use\('\/api\/\*',\s*csrfProtection\)/.test(apiIndex),
    'apps/api/src/index.ts no longer mounts csrfProtection on /api/*',
  );
  assert(
    apiIndex.indexOf("app.use('/api/*', authMiddleware)") <
      apiIndex.indexOf("app.use('/api/*', csrfProtection)"),
    'csrfProtection is mounted before authMiddleware — authVia would be empty',
  );
  const sessionTs = readFileSync(
    join(repoRoot, 'apps', 'api', 'src', 'services', 'session.ts'),
    'utf8',
  );
  assert(/SameSite=Lax/.test(sessionTs), 'session cookie lost SameSite=Lax');
  assert(/HttpOnly/.test(sessionTs), 'session cookie lost HttpOnly');
});

check('public stack pins production mode on both app services', () => {
  const apiEnvText = (services.api && services.api.environment) || {};
  const webEnvText = (services.web && services.web.environment) || {};
  assert(apiEnvText.NODE_ENV === 'production', 'api must run NODE_ENV=production');
  assert(webEnvText.NODE_ENV === 'production', 'web must run NODE_ENV=production');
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
    // A run that may fail: its exit status and message are the point. The
    // extra entries are argv, which the generator ignores — the file on disk
    // is what it validates.
    const runMaybeFail = function (extra) {
      const result = spawnSync(process.execPath, [copy].concat(extra || []), {
        encoding: 'utf8',
        env: Object.assign({}, process.env),
      });
      return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '' };
    };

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

    // R-7.1: a fresh file is already the proxied shape — loopback, no host
    // ports for the databases, "same origin" for the browser.
    assert(
      parsed.SELFHOST_BIND === '127.0.0.1',
      'generated SELFHOST_BIND is ' + parsed.SELFHOST_BIND,
    );
    assert(parsed.NEXT_PUBLIC_API_URL === '', 'generated NEXT_PUBLIC_API_URL must be empty');
    assert(!('POSTGRES_PORT' in parsed), 'the generated file still has POSTGRES_PORT');
    assert(!('REDIS_PORT' in parsed), 'the generated file still has REDIS_PORT');
    assert(created.indexOf('0.0.0.0') === -1, 'the generated file contains 0.0.0.0');
    assert(parsed.SELFHOST_TLS === 'external', 'the generated file must say SELFHOST_TLS=external');

    writeFileSync(path, created.replace(/^AUTH_SECRET=.*$/m, 'AUTH_SECRET='));
    const repaired = run();
    assert(repaired.indexOf('filled') !== -1, 'a blank AUTH_SECRET was not repaired: ' + repaired);

    const before = readFileSync(path, 'utf8');
    const beforeParsed = {};
    for (const line of before.split('\n')) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (match) beforeParsed[match[1]] = match[2];
    }

    // A pre-R-7.1 file: the runbook used to tell the operator to set exactly
    // these two lines to reach the app over the LAN. After an update they must
    // be repaired, not honoured — otherwise the API is published next to
    // nginx, on every interface, outside the proxy.
    writeFileSync(
      path,
      before
        .replace(/^SELFHOST_BIND=.*$/m, 'SELFHOST_BIND=0.0.0.0')
        .replace(/^NEXT_PUBLIC_API_URL=.*$/m, 'NEXT_PUBLIC_API_URL=http://192.168.1.20:3001/api'),
    );
    const legacy = run();
    assert(legacy.indexOf('repaired') !== -1, 'a legacy bind was not reported: ' + legacy);
    const repairedText = readFileSync(path, 'utf8');
    const fixed = {};
    for (const line of repairedText.split('\n')) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (match) fixed[match[1]] = match[2];
    }
    assert(fixed.SELFHOST_BIND === '127.0.0.1', 'legacy bind survived: ' + fixed.SELFHOST_BIND);
    assert(fixed.NEXT_PUBLIC_API_URL === '', 'legacy NEXT_PUBLIC_API_URL survived');
    assert(
      fixed.POSTGRES_PASSWORD === beforeParsed.POSTGRES_PASSWORD &&
        fixed.AUTH_SECRET === beforeParsed.AUTH_SECRET,
      'repairing the bind/URL must not touch the secrets',
    );
    const againRun = run();
    assert(againRun.indexOf('left untouched') !== -1, 'a repaired file was rewritten again');
    assert(readFileSync(path, 'utf8') === repairedText, 'a repaired file changed on the next run');

    // SELFHOST_TLS has exactly one value. "caddy" is what the older, wider
    // plan said; it must fail loudly and leave the file alone, not start a
    // stack that believes TLS is its job.
    writeFileSync(path, repairedText.replace(/^SELFHOST_TLS=.*$/m, 'SELFHOST_TLS=caddy'));
    const refused = runMaybeFail([]);
    assert(refused.status !== 0, 'SELFHOST_TLS=caddy was accepted — Caddy must not be a mode');
    assert(
      /not supported/.test(refused.stderr + refused.stdout),
      'the refusal does not explain itself: ' + (refused.stderr || refused.stdout),
    );
    assert(
      readFileSync(path, 'utf8').indexOf('SELFHOST_TLS=caddy') !== -1,
      'a refused SELFHOST_TLS must leave the file untouched',
    );
    writeFileSync(path, repairedText);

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
  assert(/s\.Health/.test(launcher), 'launcher must read Compose v5 Health field, not only State');
  assert(/s\.State/.test(launcher), 'launcher must still inspect State for exited/dead services');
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

// The rendered config says where ports *would* be published; the kernel says
// where they *are*. \"--up\" closes that gap on an operator's VPS, where
// something else may hold the port or an older stack may still be running:
//
//   node docker/verify-selfhost-compose.mjs --up
//
// It reads the selfhost project's containers and fails on: a database or cache
// port published at all, anything published on a non-loopback address, any
// container not running, and any port on the host that answers on a public
// interface while belonging to this project.
function checkRunningStack(name) {
  let psOut = '';
  try {
    psOut = execFileSync(
      'docker',
      [
        'ps',
        '-a',
        '--filter',
        'label=com.docker.compose.project=' + config.name,
        '--format',
        '{{json .}}',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } catch (err) {
    throw new Error('docker ps failed: ' + (err.stderr || err.message).toString().trim());
  }
  const rows = psOut
    .split('\n')
    .filter((line) => line.trim().startsWith('{'))
    .map((line) => JSON.parse(line));
  assert(rows.length > 0, 'the stack (' + config.name + ') is not running — start it first');
  const broken = [];
  for (const row of rows) {
    if (row.State !== 'running') broken.push(row.Service + ' is ' + row.State);
    if (NON_PUBLIC.indexOf(row.Service) !== -1 && String(row.Ports || '').indexOf('->') !== -1) {
      broken.push(row.Service + ' publishes ' + row.Ports);
    }
  }
  assert(broken.length === 0, broken.join('; '));

  // \"docker ps\" shows 127.0.0.1:3001->3001/tcp for a loopback publish and
  // 0.0.0.0:3001->3001/tcp otherwise. Only the former is allowed.
  const published = [];
  for (const row of rows) {
    for (const part of String(row.Ports || '').split(',')) {
      const match = /^\s*(\d+\.\d+\.\d+\.\d+|::|\[[^\]]+\]):(\d+)->/.exec(part.trim());
      if (match) published.push({ service: row.Service, hostIp: match[1], port: match[2] });
    }
  }
  assert(published.length > 0, 'no published ports at all — nginx would have nothing to proxy to');
  const exposed = published.filter((p) => p.hostIp !== '127.0.0.1' && p.hostIp !== '::1');
  assert(
    exposed.length === 0,
    'published outside loopback: ' + exposed.map((p) => p.service + ' on ' + p.hostIp).join(', '),
  );
  console.log(
    '     running: ' +
      rows.length +
      ' containers, published ' +
      published.map((p) => p.hostIp + ':' + p.port).join(', '),
  );
}

if (process.argv.includes('--up')) {
  check('the running stack publishes only web and api, only on loopback', () =>
    checkRunningStack('running stack'),
  );
}

if (failures > 0) {
  console.log('\n' + failures + ' check(s) failed.');
  process.exit(1);
}
console.log('\nAll selfhost compose invariants hold.');
