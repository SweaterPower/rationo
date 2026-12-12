#!/usr/bin/env node
// Proof that a backup can be restored (backlog R-6.2).
//
//   node docker/verify-backup-restore.mjs
//
// "We have backups" is a claim, not a fact. This script turns it into a fact:
//
//   1. writes a known user + recipe with a recognizable marker into the dev
//      database (docker/docker-compose.yml, the stack that is always up);
//   2. runs scripts/backup.sh against that same database into a temp dir;
//   3. restores the dump with scripts/restore.sh --target oneoff into an
//      *empty* throwaway postgres container (nothing of the running stack is
//      touched) and checks the marker is there with the same row counts and the
//      live-cell unique index that makes a second meal in one cell a 409;
//   4. proves the failure paths: a truncated dump and a checksum mismatch are
//      both refused with a non-zero exit, not silently "restored";
//   5. proves retention: KEEP=2 over three dumps leaves the two newest;
//   6. deletes its test rows and its temp files.
//
// It deliberately uses the dev compose, not the selfhost one: the selfhost stack
// is the user's real data and a verification run must never drop its schema into
// a test restore target by mistake. Container names differ, so the same
// pg_dump/pg_restore code path is exercised through PG_SERVICE/COMPOSE_FILE.
//
// Exit codes: 0 every check ok, 1 at least one check failed.

import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
  cpSync,
  statSync,
  truncateSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const composeFile = join(repoRoot, 'docker', 'docker-compose.yml');
const devUser = '00000000-0000-4000-a000-000000000001';
const marker = 'r62-backup-probe-' + Date.now();
const workDir = mkdtempSync(join(tmpdir(), 'rationo-backup-check-'));

let failed = 0;
const ok = (name, extra = '') => console.log('ok   ' + name + (extra ? ' — ' + extra : ''));
const bad = (name, detail = '') => {
  failed += 1;
  console.log('FAIL ' + name + (detail ? ' — ' + detail : ''));
};

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, COMPOSE_FILE: composeFile, SELFHOST_ENV_FILE: join(workDir, 'no-env') },
    ...opts,
  });
  if (result.error) throw result.error;
  return result;
}

const container = () => {
  const id = run('docker', ['compose', '-f', composeFile, 'ps', '-q', 'postgres']).stdout.trim();
  if (!id)
    throw new Error(
      'dev postgres container is not running (docker compose -f docker/docker-compose.yml up -d)',
    );
  return id;
};

const psql = (id, sql) => {
  const result = run('docker', [
    'exec',
    '-i',
    id,
    'psql',
    '-U',
    'rationo',
    '-d',
    'rationo',
    '-tAc',
    sql,
  ]);
  if (result.status !== 0) throw new Error('psql failed: ' + result.stderr.trim());
  return result.stdout.trim();
};

const backup = (dir, keep) => {
  const result = run('bash', [join(repoRoot, 'scripts', 'backup.sh')], {
    env: {
      ...process.env,
      BACKUP_DIR: dir,
      COMPOSE_FILE: composeFile,
      SELFHOST_ENV_FILE: join(workDir, 'no-env'),
      KEEP: String(keep),
    },
  });
  return result;
};

const restore = (dump, target) => {
  const result = run('bash', [join(repoRoot, 'scripts', 'restore.sh'), dump, '--target', target], {
    env: { ...process.env, COMPOSE_FILE: composeFile, SELFHOST_ENV_FILE: join(workDir, 'no-env') },
  });
  return result;
};

const dumpsIn = (dir) =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.dump'))
    .sort();

function main() {
  const id = container();
  const dumps = join(workDir, 'dumps');
  const keepDir = join(workDir, 'keep');

  // 1. Known data, written the way the app would: one user, one recipe.
  psql(
    id,
    `insert into users (id, email, name) values ('${devUser}', 'verify@rationo.local', 'Verify User')
             on conflict (id) do nothing`,
  );
  const recipeId = psql(
    id,
    `insert into recipes (user_id, source_type, title, ingredients, instructions)
     values ('${devUser}', 'manual', '${marker}', '[{"name":"probe","quantity":1,"unit":"g"}]'::jsonb, array['probe'])
     returning id`,
  );
  const users = Number(psql(id, 'select count(*) from users'));
  const recipes = Number(psql(id, 'select count(*) from recipes'));
  const audit = Number(psql(id, 'select count(*) from entity_changes'));
  ok('known data written', 'user ' + devUser + ', recipe ' + recipeId);

  try {
    // 2. Backup.
    const first = backup(dumps, 14);
    if (first.status !== 0) bad('backup.sh exits 0', first.stderr.trim().slice(0, 200));
    const made = dumpsIn(dumps);
    if (made.length === 1) ok('dump file written', made[0]);
    else bad('dump file written', 'expected 1 dump, got ' + made.length);
    const dumpPath = join(dumps, made[0] ?? '');
    if (made.length === 1 && statSync(dumpPath).size > 4096)
      ok('dump is not a header-only stub', statSync(dumpPath).size + ' bytes');
    else bad('dump is not a header-only stub');

    // 3. Restore into an empty database. restore.sh --target oneoff proves
    // the path an operator would take; a second, still-alive scratch container
    // is then loaded so the data can actually be read back.
    const restored = restore(dumpPath, 'oneoff');
    if (restored.status === 0) ok('restore.sh into an empty database exits 0');
    else bad('restore.sh into an empty database exits 0', restored.stderr.trim().slice(0, 300));
    const tables = /(\d+) tables in public schema/.exec(restored.stdout)?.[1];
    if (tables === '9') ok('restored schema is complete', '9 tables');
    else bad('restored schema is complete', tables + ' tables, expected 9');

    const rows = readBack(dumpPath);
    if (rows) {
      if (rows.marker === '1') ok('the probe recipe came back from the dump');
      else bad('the probe recipe came back from the dump');
      if (rows.users === String(users) && rows.recipes === String(recipes)) {
        ok(
          'row counts after restore match the source',
          rows.users + ' users, ' + rows.recipes + ' recipes, ' + rows.audit + ' audit rows',
        );
      } else {
        bad(
          'row counts after restore match the source',
          rows.users + '/' + rows.recipes + ' vs ' + users + '/' + recipes,
        );
      }
      if (rows.constraint === 'uq_meal_plan_items_cell')
        ok('the live-cell unique index came back', rows.constraint);
      else bad('the live-cell unique index came back', rows.constraint || 'not found');
      if (rows.partial) ok('the cell index is still partial (deleted_at IS NULL)', rows.partial);
      else
        bad('the cell index is still partial (deleted_at IS NULL)', rows.partial || 'not partial');
    }

    // 4. A damaged backup is refused, not "restored".
    const truncated = join(workDir, 'truncated.dump');
    cpSync(dumpPath, truncated);
    truncateSync(truncated, 3000);
    writeFileSync(truncated + '.sha256', hash(truncated));
    const truncRun = restore(truncated, 'oneoff');
    if (
      truncRun.status !== 0 &&
      /not a complete pg_dump|end of file|too short|cannot read/i.test(
        truncRun.stderr + truncRun.stdout,
      )
    ) {
      ok('a truncated dump is refused');
    } else {
      bad('a truncated dump is refused', 'exit ' + truncRun.status);
    }

    const tampered = join(workDir, 'tampered.dump');
    cpSync(dumpPath, tampered);
    writeFileSync(tampered + '.sha256', hash(tampered));
    const bytes = readFileSync(tampered);
    bytes[Math.floor(bytes.length / 2)] ^= 0xff;
    writeFileSync(tampered, bytes);
    const tamperRun = restore(tampered, 'oneoff');
    if (tamperRun.status !== 0 && /checksum mismatch/i.test(tamperRun.stderr)) {
      ok('a dump that does not match its .sha256 is refused');
    } else {
      bad('a dump that does not match its .sha256 is refused', 'exit ' + tamperRun.status);
    }

    // 5. Retention: three dumps, KEEP=2, only the two newest survive.
    for (let i = 0; i < 3; i += 1) {
      const r = backup(keepDir, 2);
      if (r.status !== 0) bad('retention backup run ' + (i + 1));
      // Distinct names: the timestamp is second-precise.
      sleepMs(1100);
    }
    const kept = dumpsIn(keepDir);
    const checksums = readdirSync(keepDir).filter((f) => f.endsWith('.sha256'));
    if (kept.length === 2) ok('retention keeps the newest 2 of 3');
    else bad('retention keeps the newest 2 of 3', kept.length + ' kept');
    if (checksums.length === 2) ok('retention removes orphaned .sha256 files');
    else bad('retention removes orphaned .sha256 files', checksums.length + ' left');
  } finally {
    // 6. Cleanup: the probe rows go even if a check failed above.
    psql(id, `delete from recipes where title = '${marker}'`);
    psql(id, `delete from users where id = '${devUser}' and email = 'verify@rationo.local'`);
    const leftUsers = Number(
      psql(id, "select count(*) from users where email = 'verify@rationo.local'"),
    );
    const leftRecipes = Number(psql(id, `select count(*) from recipes where title = '${marker}'`));
    if (leftUsers === 0 && leftRecipes === 0)
      ok(
        'probe data removed',
        'users ' +
          users +
          '→' +
          psql(id, 'select count(*) from users') +
          ', recipes ' +
          recipes +
          '→' +
          psql(id, 'select count(*) from recipes') +
          ', audit ' +
          audit,
      );
    else bad('probe data removed');
    rmSync(workDir, { recursive: true, force: true });
    const leftovers = run('docker', [
      'ps',
      '-a',
      '--filter',
      'name=rationo-restore-oneoff',
      '--format',
      '{{.Names}}',
    ]).stdout.trim();
    if (!leftovers) ok('no throwaway restore container left behind');
    else bad('no throwaway restore container left behind', leftovers);
  }

  console.log(failed === 0 ? '\nall checks ok' : '\n' + failed + ' check(s) failed');
  process.exit(failed === 0 ? 0 : 1);
}

// Loads the dump into a fresh empty database and reads the marker back out.
// Deliberately not restore.sh --target scratch: this needs the container to
// stay alive for the queries, and the script removes its own container.
function readBack(dumpPath) {
  const name = 'rationo-verify-scratch-' + process.pid;
  try {
    const started = run('docker', [
      'run',
      '-d',
      '--name',
      name,
      '-e',
      'POSTGRES_PASSWORD=verify',
      '-e',
      'POSTGRES_USER=rationo',
      '-e',
      'POSTGRES_DB=rationo',
      'postgres:16-alpine',
    ]);
    if (started.status !== 0) {
      bad('empty postgres container starts', started.stderr.trim().slice(0, 200));
      return null;
    }
    // Same trap as in restore.sh: on a fresh official-image container the init
    // server answers pg_isready, then stops, then the real server starts. A
    // single success here made pg_restore run into 'the database system is
    // shutting down'. waitForPostgres() requires two successes in a row plus a
    // real query and a still-running container.
    if (!waitForPostgres(name, 'rationo')) return null;
    run('docker', ['cp', dumpPath, name + ':/tmp/dump']);
    const loaded = run('docker', [
      'exec',
      name,
      'pg_restore',
      '-U',
      'rationo',
      '-d',
      'rationo',
      '--no-owner',
      '--no-privileges',
      '--single-transaction',
      '--exit-on-error',
      '/tmp/dump',
    ]);
    if (loaded.status !== 0) {
      bad('pg_restore loads the dump into an empty database', loaded.stderr.trim().slice(0, 300));
      return null;
    }
    const q = (sql) =>
      run('docker', [
        'exec',
        name,
        'psql',
        '-U',
        'rationo',
        '-d',
        'rationo',
        '-tAc',
        sql,
      ]).stdout.trim();
    return {
      marker: q(`select count(*) from recipes where title = '${marker}'`),
      users: q('select count(*) from users'),
      recipes: q('select count(*) from recipes'),
      audit: q('select count(*) from entity_changes'),
      // The 409 guard of R-B1 lives in the partial unique index
      // uq_meal_plan_items_cell — not in the primary key. Anything UNIQUE would
      // match the pkey, so ask for the exact name and verify it is partial.
      constraint: q(
        `select indexname from pg_indexes where schemaname = 'public' and tablename = 'meal_plan_items' and indexname = 'uq_meal_plan_items_cell'`,
      ),
      partial: q(
        `select 'where deleted_at IS NULL' from pg_indexes where schemaname = 'public' and tablename = 'meal_plan_items' and indexname = 'uq_meal_plan_items_cell' and indexdef like '%WHERE (deleted_at IS NULL)%'`,
      ),
    };
  } finally {
    run('docker', ['rm', '-f', name]);
  }
}

// Waits until the container serves its *final* postgres, not the temporary one
// the official image starts for init. Two pg_isready successes in a row, a real
// query, and a container that is still running afterwards. Returns true/false.
function waitForPostgres(name, db, timeoutMs = 120000) {
  const started = Date.now();
  let previous = false;
  while (Date.now() - started < timeoutMs) {
    const ready =
      run('docker', ['exec', name, 'pg_isready', '-U', 'rationo', '-d', db]).status === 0;
    if (ready && previous) {
      const query = run('docker', [
        'exec',
        name,
        'psql',
        '-U',
        'rationo',
        '-d',
        db,
        '-tAc',
        'select 1',
      ]);
      const running =
        run('docker', ['inspect', '-f', '{{.State.Running}}', name]).stdout.trim() === 'true';
      if (query.status === 0 && running) return true;
    }
    previous = ready;
    sleepMs(500);
  }
  bad('empty postgres container becomes ready', name + ' was not ready within 120s');
  return false;
}

// Synchronous sleep that actually blocks: Atomics.wait is not allowed on the
// main thread of a running Node process, and the readiness loops need a pause.
function sleepMs(ms) {
  spawnSync('sleep', [String(ms / 1000)]);
}

function hash(file) {
  const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
  return digest + '  ' + file.split(/[\\/]/).pop() + '\n';
}

try {
  main();
} catch (error) {
  console.log('FAIL ' + error.message);
  rmSync(workDir, { recursive: true, force: true });
  process.exit(1);
}
