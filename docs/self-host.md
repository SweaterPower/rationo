# Running Rationo on your own machine

Runbook for the personal self-hosted stack: one machine, one user, one
command. Backlog tasks R-6.3 and R-7.1 (going public behind the existing nginx
on a VPS).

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
| Put it on the internet (VPS + your nginx) | [Public server](#public-server-vps-with-your-own-nginx) |
| Reach it from another device on my network | [Network access](#network-access) |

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
API key prompt: without the optional third-party keys recipe search returns an explicit error and
nutrition validation is skipped, which is a smaller feature set, not an error.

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
| `SELFHOST_TLS` | `external` | how the outside reaches Rationo: TLS is terminated by your own nginx. It is the only accepted value — `caddy` or anything else makes the start script stop and say why, instead of starting a stack that fights nginx for 80/443 |
| `SELFHOST_BIND` | `127.0.0.1` | kept for readability only: the UI and API ports are pinned to `127.0.0.1` in the compose file, and the generator resets this key to `127.0.0.1` if an old file says otherwise |
| `NEXT_PUBLIC_API_URL` | empty | the API address the *browser* uses; empty means "the same address you opened the app on", which is right behind nginx and on a LAN alike. Only set it if the API lives on a different host |
| — | — | Postgres and Redis no longer publish any host port (R-7.1). Database host-port lines in an old file are simply ignored |
| `LOG_LEVEL` | `info` | api log verbosity |
| `SPOONACULAR_API_KEY`, `USDA_FDC_API_KEY`, `EDAMAM_APP_ID`, `EDAMAM_APP_KEY` | empty | optional search/nutrition providers |

`NEXT_PUBLIC_API_URL` is the one that trips people up: it is not read by the
server, it is read by your browser. Leave it empty and the UI calls `/api` on
the same address you opened it on — behind nginx that is your domain, on a LAN
it is the box's address. That is why a fresh install needs no edit before it
works. If the app opens but every action fails with a network error while
`curl http://127.0.0.1:3001/api/health` is fine on the server, that setting was
overridden to an address the browser cannot reach (a leftover
`http://localhost:3001/api` from an older version is repaired automatically the
next time the start script runs).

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

## Debugging during testing

Every API response carries an `X-Request-Id` header. When a click in the UI
fails, open the browser's Network tab, copy the header value from the failed
request and grep the API logs for it — the matching `request completed` line
and any error, audit or CSRF warning for that request carry the same id.

```bash
# self-hosted stack ($COMPOSE is the shortcut from the table above)
$COMPOSE logs -f --tail 100 api
$COMPOSE logs -f --tail 100 web
$COMPOSE logs --tail 500 api | grep '<request-id>'

# dev stack
docker compose -f docker/docker-compose.yml logs -f --tail 100 api
```

The completion line includes `method`, `path`, `status`, `durationMs` and,
when the request was authenticated, `userId` and `actor`. A failed request
also logs the error message (with stack locally, and in production when
`LOG_LEVEL=debug`). No tokens, cookies, passwords or request bodies are logged.

To see debug-level detail, set `LOG_LEVEL=debug` in `docker/.env.selfhost`
(or prefix the dev command) and restart the api with `$COMPOSE restart api`;
put it back to `info` afterwards. Container logs are rotated automatically:
every service uses the `json-file` driver limited to three 10 MB files.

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
startup (for example, the R-9.6 migration drops the unused `nutrition_cache`,
`recipe_cache` tables and `users.clerk_id` column — data-loss-free for live
features, but irreversible). A schema change cannot be un-applied by `git checkout` of the old code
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

## Creating the login user

The web UI asks for an email and a password; there is no public sign-up,
because a self-hosted Rationo belongs to one person. Create the user once, on
the server, with a password of at least 8 characters:

```bash
docker compose -f docker/docker-compose.selfhost.yml exec api \
  node scripts/create-user.mjs --email you@example.com --name "Your name"
```

It asks for the password on the terminal (it is not echoed and never lands in
your shell history) and can be re-run to reset the password later. It runs
inside the running `api` container of the production image, so `DATABASE_URL`
is already the right one and nothing has to be installed on the server: the
script is plain JavaScript that ships in the image and uses the compiled
database package, so no extra tools are needed on the server. (The development
compose file has its own one-off `app` service, see `docs/README.md`.)

The password is stored as a salt+scrypt hash in the same format the login
checks, and the account's email is lowercased. If the user already exists, only
the password is replaced — their plans and profile stay. A deployment that has
been upgraded from before R-7.2 has no password yet: run the command once and
the login page starts working for that email.

Password login is on when `AUTH_MODE=password` **or** when the API runs in
production — a public deployment never accepts the development
`X-User-Id` header. Two optional settings:

| Setting | Effect |
|---------|--------|
| `SESSION_COOKIE_SECURE=0` | Lets the login cookie travel over plain http. Leave unset when you serve the app over https; the API sets `Secure` from nginx's `X-Forwarded-Proto` on its own. |
| `TRUST_PROXY` | `loopback` (pinned in the compose file) | `X-Forwarded-*` counts only when the request came from 127.0.0.1/::1, i.e. the nginx on this box; from anywhere else the headers are ignored. `off` is for a LAN box with no proxy in front. |
| `CORS_ORIGINS=https://…` | Browser origins allowed to call the API cross-origin (comma-separated, exact scheme+host+port). Unset means no cross-origin grant — the UI is same-origin behind nginx and needs none; `*` restores the old reflect-any for a dev box. An external **agent** does not need this: it is an MCP process, not a browser (see [agent-connect.md](agent-connect.md)). |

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
   read them (`RATIONO_AGENT_TOKEN`):
   `node scripts/agent-token.mjs --user <user-id>` (see
   [agent-connect.md](agent-connect.md)). Every token signed with the old secret
   now gets a 401 — by design. Browser sessions are signed with the same secret,
   so log in again once with the password from
   [Creating the login user](#creating-the-login-user).

Notes:

- `node scripts/selfhost-env.mjs --force` is the shortcut for step 2, but it
  rotates **both** secrets, and the Postgres one is the trap described above.
  Use it only when you also intend to deal with the database password (put the
  old one back, or recreate the volume, which deletes the data).
- Browser sessions **are** affected: the login cookie is signed with
  `AUTH_SECRET` too, so rotating it logs everyone out of the web UI. That is
  usually what you want after a leak.
- The login user is not created by the rotation. See
  [Creating the login user](#creating-the-login-user).
- To **keep** old tokens on a new machine, copy the previous
  `docker/.env.selfhost` over before the first start there; the dump's
  `rationo` role password matches it and tokens stay valid. Full walkthrough in
  [backup-restore.md](backup-restore.md).

## Public server (VPS with your own nginx)

This is the setup for the machine the owner actually deploys on: a VPS whose
ports **80 and 443 already belong to nginx** (it serves `claw.kyokol.ru`). So
Rationo does not terminate TLS and does not install a second proxy: the
existing nginx keeps the certificate and forwards one domain to the stack.
Caddy, Cloudflare Tunnel and friends are not part of this.

What the stack does for it (backlog R-7.1, enforced by
`node docker/verify-selfhost-compose.mjs`):

- UI and API are published **on `127.0.0.1` only** — pinned in the compose
  file, so a leftover `SELFHOST_BIND` cannot undo it.
- **Postgres and Redis publish no host port at all.** Nothing outside docker
  needs them.
- The UI calls the API on **the same address the page was opened on** (`/api`),
  so the browser traffic goes back through nginx with the certificate. No
  domain is compiled into the image.
- The API and its healthcheck talk to each other inside the container, never
  through nginx — otherwise every health probe would have to pass the log in
  screen that R-7.2 adds.
- **`X-Forwarded-*` is believed only from nginx on the same box.** The API
  reads the TCP peer's address, and unless it is `127.0.0.1`/`::1` it drops
  `X-Forwarded-For`, `X-Forwarded-Proto`, `X-Real-IP` and friends before the
  rate limiter or the login cookie logic can see them (the switch is
  `TRUST_PROXY`, pinned to `loopback` in the compose file). So the blocks below
  **set** `X-Forwarded-For $remote_addr` — never `$proxy_add_x_forwarded_for`:
  appending would keep a client's own first entry, and the per-client login
  limit keys on exactly that. `X-Forwarded-Proto $scheme` is what makes the
  login cookie come back with `Secure`.

### Step 1 — start the stack

```bash
git clone <repo> rationo && cd rationo
node scripts/selfhost-up.mjs
```

Expected: four containers healthy, and the last line names the proxy targets:

```
Rationo is up.
  open   http://localhost:3000/
  proxy  http://127.0.0.1:3000 and /api -> http://127.0.0.1:3001 (nginx; docs/self-host.md)
```

Check the promise, not the log:

```bash
node docker/verify-selfhost-compose.mjs --up
```

Expected, on top of the static checks: `ok the running stack publishes only web
and api, only on loopback`. It fails if a database port is published, if
anything listens on `0.0.0.0`, or if a container is not running.

### Step 2 — DNS

At your DNS provider, add an **A record** `<domain> -> <the VPS public IP>`
(and `AAAA` only if the VPS really has a routeable IPv6 address). Expected:

```bash
dig +short <domain>
# <the VPS public IP>
```

### Step 3 — the nginx server block

Create `/etc/nginx/sites-available/rationo`:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name <domain>;

    # 10 MB: the API caps bodies at 100 KB, this only leaves room for headers.
    client_max_body_size 10m;

    # UI
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Set, never append: the API trusts this header from loopback, and an
        # appended list would keep a client-chosen first entry (R-7.1).
        proxy_set_header X-Forwarded-For   $remote_addr;
        proxy_set_header Connection        "";
    }

    # API (the UI calls this same-origin path)
    location /api/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For   $remote_addr;
        proxy_set_header Connection        "";
    }

    # Loud and uncached: what you curl when the domain "does not work".
    location = /api/health {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
        access_log off;
    }
}
```

Then:

```bash
sudo ln -s /etc/nginx/sites-available/rationo /etc/nginx/sites-enabled/rationo
sudo nginx -t                 # expected: syntax is ok / test is successful
sudo systemctl reload nginx   # reload, not restart: claw.kyokol.ru stays up
curl -I http://<domain>/      # expected: 200 (or a redirect the UI issues)
curl http://<domain>/api/health
# expected: {"status":"ok","timestamp":"..."}
```

> If the existing nginx has a catch-all `default_server` block (for example a
> `server { listen 80 default_server; return 444; }` or one that proxies
> `127.0.0.1:3000` to another app), make sure the Rationo blocks are matched by
> `server_name`: request the domain, not the bare IP. If another app already
> owns `127.0.0.1:3000` or `:3001`, set `WEB_PORT`/`API_PORT` in
> `docker/.env.selfhost`, run the start script again, and update `proxy_pass`
> to match — `docker/verify-selfhost-compose.mjs --up` will show the real ports.

### Step 4 — certificate (certbot)

```bash
sudo apt install certbot python3-certbot-nginx   # once
sudo certbot --nginx -d <domain>
# choose "redirect" when asked; expected: "Congratulations! ... certificate
# deployed" and the block above gains listen 443 ssl
```

Automatic renewal is installed by the package:

```bash
sudo systemctl status certbot.timer   # expected: active (waiting)
sudo certbot renew --dry-run          # expected: "simulating renewal ... succeeded"
curl -I https://<domain>/             # expected: 200, no certificate warning
```

The certificate is nginx's, not Rationo's: nothing in the stack reads it, and
`docker compose down` does not touch it.

### Step 5 — what to check when something is wrong

| Symptom | Where to look |
|---|---|
| `502 Bad Gateway` from nginx | is the stack running? `docker compose -f docker/docker-compose.selfhost.yml --env-file docker/.env.selfhost ps`; then `node docker/verify-selfhost-compose.mjs --up` |
| Page loads, every action fails | the browser is calling some other address. `NEXT_PUBLIC_API_URL` in `docker/.env.selfhost` must be empty; the start script repairs a leftover `http://localhost:3001/api` |
| Health is fine, the UI is not | `curl -s http://127.0.0.1:3000/api/health` on the server — the UI path must reach the API through nginx, and the same request from outside proves the block matches |
| Something listens on 0.0.0.0 | `ss -ltnp` on the VPS; compare with `docker/verify-selfhost-compose.mjs --up`. Postgres/Redis lines on `:5432`/`:6379` would be the bug |

## Network access

By default **every port listens on `127.0.0.1` only**. "The stack is up" does
not mean "it is on the internet": from another machine, nothing answers, and
that is deliberate — the supported way to expose it is the nginx section above.

For a phone or laptop on the *same* network as the machine, the safe route is
an SSH tunnel that keeps everything on loopback:

```bash
ssh -N -L 3000:127.0.0.1:3000 <user>@<the-host>
# then open http://localhost:3000 on your device
```

Do **not** publish the stack on `0.0.0.0` to get the same result. The compose
file pins the UI and API to loopback on purpose, and the databases are no
longer published at all precisely so that this shortcut cannot happen: Redis
has no password and would accept any client that can reach it.

**The login screen is live (R-7.2).** A public deployment runs in production
mode: create the account with `scripts/create-user.mjs` (see
[Creating the login user](#creating-the-login-user)) and sign in at `/login`;
the dev `X-User-Id` header is rejected. The full VPS runbook — DNS, nginx,
certbot, no-downtime updates and token revocation — is
[expose.md](expose.md).

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `selfhost-up` stops at "docker compose config rejected the stack" | the compose file or `.env.selfhost` is malformed; the error names the line. A value with spaces needs to be quoted. |
| "address already in use" | another process holds 3000 or 3001 (on a VPS with nginx that is common); change `WEB_PORT` / `API_PORT` in `docker/.env.selfhost` and point `proxy_pass` at the new ports. |
| api keeps restarting, logs say `FATAL: AUTH_SECRET is empty` | the secret line in `docker/.env.selfhost` is empty; fill it and restart. |
| stack healthy but every request fails | either a password mismatch (the volume was initialised with another password — put the original `POSTGRES_PASSWORD` back) or `NEXT_PUBLIC_API_URL` points where the browser cannot reach. |
| update changed behaviour of an old page | browser cache; hard refresh. If it is the API address that moved, nothing needs rebuilding: it is decided at start-up. |
| `docker/.env.selfhost` missing after `git pull` | it is git-ignored and stays; if it is gone, `selfhost-up` creates a new one — but the database volume still has the old password, so restore the file from a copy first. |

## Related

- [backup-restore.md](backup-restore.md) — dumps, the systemd timer, restore
  onto a clean machine.
- [../README.md](../README.md) — the short version of this page.
- [../agent-skills/INSTALL.md](../agent-skills/INSTALL.md) — connecting an agent
  (MCP server, bearer token).
- [agent-connect.md](agent-connect.md) — an agent on **another machine**:
  token script, https address, CORS allow-list, proving the token works and
  does not leak.
- [expose.md](expose.md) — exposing on a VPS with nginx: DNS, server block,
  certbot, zero-downtime updates, token revocation and leak response.
- `docs/decisions.md` — why a separate compose file, why secrets are generated
  once, why Redis is not backed up.
