# Running Rationo on your own machine

Runbook for the personal self-hosted stack: one machine, one user, one
command. Backlog task R-6.3.

This is the page to open when something has to change — updating, rolling back,
finding the data, rotating the signing secret. It does not repeat the backup
procedure: that lives in [backup-restore.md](backup-restore.md) and is linked
where it matters.

| I want to… | Go to |
|---|---|
| Install on a fresh machine | [Install](#install) |
| Update to the latest code | [Update](#update) |
| Undo an update | [Roll back](#roll-back) |
| Back up / restore | [backup-restore.md](backup-restore.md) |
| Know where my data is | [Where the data lives](#where-the-data-lives) |
| Change `AUTH_SECRET` (revoke all agent tokens) | [Changing AUTH_SECRET](#changing-auth_secret) |
| Reach it from another device | [Network access](#network-access) |

## What you need

- Docker with Compose v2 (`docker compose`, not the old `docker-compose`).
- Node.js ≥ 22 on the host and this repository checked out. The stack itself
  runs entirely in containers — Node is only there because the start script
  (`node scripts/selfhost-up.mjs`) is a Node script.
- About 2 GB of disk for images plus whatever your recipes and plans take
  (the database starts at a few dozen MB).
- Linux, macOS with Docker Desktop, or Windows with WSL2. The systemd timer for
  backups is Linux-only; elsewhere use the cron line from
  [backup-restore.md](backup-restore.md).

## Install

```bash
git clone <repo> rationo && cd rationo
node scripts/selfhost-up.mjs
```

That one command:

1. creates `docker/.env.selfhost` (mode `600`, git-ignored) with a random
   Postgres password and a random `AUTH_SECRET` — once. An existing file is
   never rewritten, because the database volume was initialised with the
   password already in it;
2. validates the compose file, then builds the images and starts the four
   services in the background (postgres, redis, api, web);
3. waits until every service reports *healthy* and prints the address.

It takes a few minutes the first time (the images are built from source).
When it finishes you see:

```
Rationo is up.
  open   http://localhost:3000/
```

Open that address — it redirects to the planner. There is no setup wizard and no
API key prompt: without the optional third-party keys recipe search falls back
to TheMealDB and nutrition validation is skipped, which is a smaller feature
set, not an error.

If it exits with an error, it says which step failed. When a container never
becomes healthy, it also prints that container's last 40 log lines; when
`docker compose up` itself fails (for example `address already in use`), the
compose error is shown instead. The usual causes are a port already taken (set
`WEB_PORT` / `API_PORT` in `docker/.env.selfhost`) or a container that never
became healthy. Nothing is deleted on failure — fix what is printed and run the
same command again.

### Settings you may want before the first start

Edit `docker/.env.selfhost` (it is created by the first run, or create it by
hand with just the keys you care about — the script fills the two secrets):

| Key | Default | What it does |
|---|---|---|
| `WEB_PORT` | `3000` | port of the UI |
| `API_PORT` | `3001` | port of the API |
| `POSTGRES_PORT`, `REDIS_PORT` | `5432`, `6379` | host ports of the databases (loopback only) |
| `SELFHOST_BIND` | `127.0.0.1` | interface the ports are published on — see [Network access](#network-access) |
| `NEXT_PUBLIC_API_URL` | `http://localhost:3001/api` | the API address the *browser* uses; baked into the web image at build time, so changing it needs a rebuild |
| `LOG_LEVEL` | `info` | api log verbosity |
| `SPOONACULAR_API_KEY`, `USDA_FDC_API_KEY`, `EDAMAM_APP_ID`, `EDAMAM_APP_KEY`, `THEMEALDB_API_KEY` | empty | optional search/nutrition providers |

`NEXT_PUBLIC_API_URL` is the one that trips people up: it is not read by the
server, it is read by your browser. If the app opens but every action fails
with a network error while `curl http://127.0.0.1:3001/api/health` is fine,
that value points at an address the browser cannot reach. Set it, then run
`node scripts/selfhost-up.mjs` again (it rebuilds).

## Everyday commands

All of them run from the repository root. The long form is shown once and
shortened afterwards; `$COMPOSE` is:

```bash
COMPOSE="docker compose -f docker/docker-compose.selfhost.yml --env-file docker/.env.selfhost"
```

| Action | Command |
|---|---|
| status, with health | `$COMPOSE ps` |
| logs of one service | `$COMPOSE logs -f --tail 100 api` |
| stop everything, **keep data** | `$COMPOSE down` |
| start again after `down` | `node scripts/selfhost-up.mjs` (or `$COMPOSE up -d`) |
| restart one service | `$COMPOSE restart web` |
| health check | `curl -s http://127.0.0.1:3001/api/health` |
| **delete all data** | `$COMPOSE down -v` — see the warning below |

> `down` keeps the database. Only `down -v` deletes the named volumes, i.e.
> every recipe, plan, shopping list and user. There is no undo except
> [restoring a backup](backup-restore.md).

The services have `restart: unless-stopped`, so after a reboot of the machine
they come back by themselves as long as Docker starts at boot (`sudo systemctl
enable docker`).

## Update

Your data is in named volumes, not in the checkout, so updating is: get the new
code, rebuild, restart. Nothing in the database is touched by the update itself
— migrations run when the api starts and only move the schema forward.

```bash
cd rationo
git status                      # should be clean; commit or stash local edits
scripts/backup.sh               # 1. a backup you can come back to
git pull                        # 2. new code
node scripts/selfhost-up.mjs    # 3. rebuild + restart + wait for healthy
```

Step 3 is the same command as the first install, on purpose: it rebuilds both
images from the new checkout and restarts whatever changed.

**Why the backup comes first.** The api applies pending database migrations at
startup. A schema change cannot be un-applied by `git checkout` of the old code
— the old build on the new schema is exactly the state where you need the dump
from step 1. Take it every time, not only when you suspect trouble; it is one
file and a few seconds.

After the stack is healthy, `curl -s http://127.0.0.1:3001/api/health` and open
the planner. If a log line mentions a failed migration, stop here: restore the
dump from step 1 (see [backup-restore.md](backup-restore.md)) and report the
migration rather than patching the database by hand.

To update only the base images (postgres/redis security patches):

```bash
node scripts/selfhost-up.mjs -- --pull always
```

Everything after `--` is passed to `docker compose up`, so the same wrapper is
used and the health wait still applies.

### Check that a backup still restores

Once after setup and once after every update:

```bash
node docker/verify-backup-restore.mjs
```

It restores into a throwaway database and compares the data — your live data is
not touched. Exit code 0 means the backup you just made can be restored.

## Roll back

Two kinds of rollback. Which one you need depends on whether the bad update
changed the database schema.

**1. Code only (the new version misbehaves, no migration ran).** Nothing in the
database moved, so going back is a rebuild of the older commit:

```bash
cd rationo
git log --oneline -10          # find the commit you were on before the update
git checkout <old-commit>      # or: git switch -c rollback <old-commit>
node scripts/selfhost-up.mjs   # rebuild images from that commit, restart
```

The images are tagged by name (`rationo-api:prod`, `rationo-web:prod`) and
rebuilt in place, so there is no "old image" to select: the rebuild is the
rollback. The volumes, `docker/.env.selfhost` and therefore the data stay put.

**2. Code and data (a migration ran in the bad update).** The old code cannot
read a schema that was migrated past it, so restore the dump taken before the
update and check out the commit from that same moment:

```bash
cd rationo
git checkout <old-commit>
node scripts/selfhost-up.mjs                                  # old code, old-schema expectation
scripts/restore.sh backups/<dump-from-before-the-update>.dump --restart-api
```

Order matters: start the old code first so the api is up (a migration that
cannot apply is logged as a warning, and it keeps serving), then load the dump.
The restore ends with `$COMPOSE restart api` (that is what `--restart-api`
does), so the api reconnects to the database you just replaced. After that
`$COMPOSE ps` must show four `healthy` services.

A rollback does not change `AUTH_SECRET`; agent tokens keep working. The
restore replaces data written after the dump, so anything done in between is
gone — that is the cost of step 2.

## Where the data lives

Everything that matters is in two named Docker volumes and one file:

| What | Where | Survives `git pull` | Survives `down` | Survives `down -v` | Survives a fresh clone |
|---|---|---|---|---|---|
| Users, profiles, recipes, plans, items, shopping lists, caches, audit rows | volume `rationo-selfhost_pgdata` (`/var/lib/postgresql/data` in the postgres container) | yes | yes | **no** | no |
| Rate-limit windows, queued validation jobs | volume `rationo-selfhost_redisdata` | yes | yes | **no** | no |
| Secrets: Postgres password, `AUTH_SECRET`, ports | file `docker/.env.selfhost` (mode 600, git-ignored) | yes | yes | yes | **no** |
| Backups | `backups/` in the checkout by default, or `BACKUP_DIR` | yes | yes | yes | only if you copied them |

The volume names come from the compose project name `rationo-selfhost` and are
stable across updates; they are the reason a rebuild does not cost you data.

Useful lookups:

```bash
docker volume ls | grep rationo              # the two volumes
docker volume inspect rationo-selfhost_pgdata
$COMPOSE exec postgres pg_dump -U rationo -d rationo -Fc > /tmp/manual.dump   # ad-hoc dump
```

Do not "back up" the volume directory with `cp` while postgres runs: you get a
torn copy that may not open. Use `scripts/backup.sh`, which dumps through
postgres itself.

Redis holds nothing you cannot lose: rate-limit counters and validation jobs
are rebuilt or dropped harmlessly. The database is the only data that needs a
backup plan — and it needs one, see [backup-restore.md](backup-restore.md).

## Checking the runbook itself

The commands on this page come from files that are checked in, so the page can
be checked against them without starting anything:

```bash
docker compose -f docker/docker-compose.selfhost.yml --env-file docker/.env.selfhost config --quiet
node docker/verify-selfhost-compose.mjs
```

The first proves the compose file and env are valid; the second checks the
stack's promises (loopback ports, named volumes, healthchecks, restart policy,
secrets not baked in, the env file git-ignored). The launcher runs the first
one itself before it builds.

## Changing AUTH_SECRET

`AUTH_SECRET` signs the bearer tokens agents use (and is required for the api
to start — an empty value makes the container exit on boot). Change it when a
token leaked, when an agent should be cut off, or when you restore onto a new
machine and want the old tokens to keep working (copy the old file instead, see
below).

Rotating it is deliberate and immediate:

1. **Back up first** — you are changing the key to a live database:
   `scripts/backup.sh`. (The data does not depend on the secret; the backup
   is here so a mistake in the file cannot lock you out of a working setup.)
2. **Edit the file while the stack is stopped:**
   ```bash
   $COMPOSE down
   ```
   open `docker/.env.selfhost` and replace the `AUTH_SECRET=…` line with a new
   random value, for example
   ```bash
   openssl rand -hex 32
   ```
   Keep it hex — 64 characters, no quotes or spaces. Leave `POSTGRES_PASSWORD`
   alone: the database volume still has the old password and changing it means
   `password authentication failed` on every query while the stack looks
   healthy.
3. **Start again:** `node scripts/selfhost-up.mjs` (or `$COMPOSE up -d`).
4. **Re-issue agent tokens** with the new secret and put them where the agents
   read them (`RATIONO_AGENT_TOKEN`). Every token signed with the old secret now
   gets a 401 — by design.

Notes:

- `node scripts/selfhost-env.mjs --force` is the shortcut for step 2, but it
  rotates **both** secrets, and the Postgres one is the trap described above.
  Use it only when you also intend to deal with the database password (put the
  old one back, or recreate the volume, which deletes the data).
- The app's own browser sessions are not affected by this secret; it is agent
  auth.
- To **keep** old tokens on a new machine, copy the previous
  `docker/.env.selfhost` over before the first start there; the dump's
  `rationo` role password matches it and tokens stay valid. Full walkthrough in
  [backup-restore.md](backup-restore.md).

## Network access

By default **every port listens on `127.0.0.1` only**. "The stack is up" does
not mean "it is on the internet": from another machine, nothing answers.

To reach it from your phone or laptop on the same network, two lines go into
`docker/.env.selfhost`:

```
SELFHOST_BIND=0.0.0.0
NEXT_PUBLIC_API_URL=http://<the-host-ip>:3001/api
```

Then run `node scripts/selfhost-up.mjs` again (the API URL is baked into the
web image, so this is a rebuild).

That also publishes Postgres and Redis on the network, and you should know what
stands behind them: Postgres needs the generated password, Redis has **no
password at all** and accepts any client that can reach port 6379. Both belong
on a private network only — if this machine is not behind a firewall or a NAT
you trust, do not do it. If you only need the web app from your phone, the
safer route is to keep the bind on `127.0.0.1` and reach it through that trusted
network or an SSH tunnel.

**There is no TLS and no login screen in front of Rationo yet.** That is the
next step, for when you decide to expose it beyond your own machine (reverse
proxy with a certificate, and then revisit auth). Until then, treat the stack
as a tool for a trusted home network.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `selfhost-up` stops at "docker compose config rejected the stack" | the compose file or `.env.selfhost` is malformed; the error names the line. A value with spaces needs to be quoted. |
| "address already in use" | another process on 3000/3001/5432/6379; change `WEB_PORT` / `API_PORT` / `POSTGRES_PORT` / `REDIS_PORT`. |
| api keeps restarting, logs say `FATAL: AUTH_SECRET is empty` | the secret line in `docker/.env.selfhost` is empty; fill it and restart. |
| stack healthy but every request fails | either a password mismatch (the volume was initialised with another password — put the original `POSTGRES_PASSWORD` back) or `NEXT_PUBLIC_API_URL` points where the browser cannot reach. |
| update changed behaviour of an old page | browser cache; hard refresh, or update the value and rebuild. |
| `docker/.env.selfhost` missing after `git pull` | it is git-ignored and stays; if it is gone, `selfhost-up` creates a new one — but the database volume still has the old password, so restore the file from a copy first. |

## Related

- [backup-restore.md](backup-restore.md) — dumps, the systemd timer, restore
  onto a clean machine.
- [../README.md](../README.md) — the short version of this page.
- [../agent-skills/INSTALL.md](../agent-skills/INSTALL.md) — connecting an agent
  (MCP server, bearer token).
- `docs/decisions.md` — why a separate compose file, why secrets are generated
  once, why Redis is not backed up.
