# Exposing Rationo on a VPS with nginx (R-7.6)

This is the step-by-step runbook for the deployment the owner actually uses:
a VPS whose ports **80 and 443 already belong to nginx** (for example an
existing site on the same box). Rationo does not install a second proxy and
does not run Caddy or a tunnel. nginx terminates TLS with a Let's Encrypt
certificate and forwards one domain to the Rationo stack, which listens only on
`127.0.0.1`.

Every step has a command and the result you should see. Run the commands from
the Rationo repository root on the VPS unless a step says otherwise.

What this runbook gives you:

- DNS A record for `<domain>` → the VPS public IP;
- an nginx server block: `<domain>` → `127.0.0.1:3000`, `<domain>/api/` →
  `127.0.0.1:3001`;
- a certificate with `certbot --nginx` and automatic renewal;
- a zero-downtime update (build first, start a green pair, switch nginx, retire
  the blue pair);
- agent-token revocation and what to do after a leak;
- checks after each step (including security headers and login).

Related pages: [self-host.md](self-host.md) (install, backup, rollback, data),
[agent-connect.md](agent-connect.md) (connecting an agent over TLS),
[backup-restore.md](backup-restore.md).

## 0. Prerequisites

- The VPS has Docker with Compose v2 and this repository checked out, e.g. in
  `/opt/rationo`.
- nginx is already installed and serves another site; do not stop it.
- Ports 80/443 are open in the VPS firewall/security group; ports 3000/3001,
  5432 and 6379 are **not** exposed publicly.
- You control DNS for `<domain>`.
- The stack is started and healthy. If not, do it now with
  `node scripts/selfhost-up.mjs` (see [self-host.md](self-host.md#install)).

Set two shell variables once per session:

```bash
cd /opt/rationo
COMPOSE="docker compose -f docker/docker-compose.selfhost.yml --env-file docker/.env.selfhost"
```

Check the stack:

```bash
$COMPOSE ps
node docker/verify-selfhost-compose.mjs --up
```

Expected: all four services (`postgres`, `redis`, `api`, `web`) are
`healthy`, and the verify script ends with
`ok   the running stack publishes only web and api, only on loopback`.

Create the login user now if this is a fresh deployment (there is no public
sign-up). The command asks for a password without echoing it; re-running it
resets the password for the same email and keeps the user's data:

```bash
$COMPOSE exec api node scripts/create-user.mjs \
  --email you@example.com --name "Your name"
```

Expected: it asks for a password (at least 8 characters) and prints the user
id (`user <uuid>`). Write down that `<user-id>`: it is needed for agent
tokens.

## 1. DNS A record

At your DNS provider add an **A record**:

```
<domain>  A  <the VPS public IPv4 address>
```

Add an `AAAA` record only if the VPS has a routeable IPv6 address and nginx
listens on IPv6; otherwise omit it. Use a short TTL (300 s) while setting up.

Check from your workstation (not the VPS), after the TTL passes:

```bash
dig +short <domain>
```

Expected: exactly the VPS public IP. Do not continue to certbot until this is
correct — Let's Encrypt validates the domain over the public internet.

Also check that HTTP reaches nginx (not Rationo directly yet):

```bash
curl -sS -o /dev/null -w '%{http_code}\n' http://<domain>/
```

Expected: any HTTP status from the existing nginx default site (often 404 or
444); the important part is that a connection is made. Rationo returns no
answer on the public IP until the server block below exists.

## 2. nginx server block

Create `/etc/nginx/sites-available/rationo` (on Debian/Ubuntu; on a distro
without `sites-available`, put the same block in
`/etc/nginx/conf.d/rationo.conf`):

```nginx
upstream rationo_web {
    server 127.0.0.1:3000;
}

upstream rationo_api {
    server 127.0.0.1:3001;
}

server {
    listen 80;
    listen [::]:80;
    server_name <domain>;

    # The API caps bodies at 100 KB; leave room for headers and proxies.
    client_max_body_size 10m;

    # UI (Next.js standalone server)
    location / {
        proxy_pass http://rationo_web;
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
        proxy_pass http://rationo_api;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For   $remote_addr;
        proxy_set_header Connection        "";
    }

    # Loud and uncached health check (no login required)
    location = /api/health {
        proxy_pass http://rationo_api;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For   $remote_addr;
        proxy_set_header Connection        "";
        access_log off;
    }
}
```

Enable it and validate before reloading:

```bash
sudo ln -sfn /etc/nginx/sites-available/rationo /etc/nginx/sites-enabled/rationo
sudo nginx -t
```

Expected: `syntax is ok` and `test is successful`.

Reload (not restart) so the existing site stays up:

```bash
sudo systemctl reload nginx
```

Expected: the command exits 0. Check the UI and API through nginx over HTTP:

```bash
curl -sS -o /dev/null -w '%{http_code}\n' http://<domain>/
curl -sS http://<domain>/api/health
```

Expected: the first prints `200` or `307` (a redirect to `/login` or
`/planner`, not `5xx`); the second prints JSON such as
`{"status":"ok","timestamp":"..."}`.

If the UI returns 502: check
`$COMPOSE ps` and
`curl -sS http://127.0.0.1:3000/api/health` on the server. If a catch-all
nginx `default_server` block handles the IP first, use the domain name, not
the bare IP.

## 3. Certificate with certbot

Install certbot and its nginx plugin once:

```bash
sudo apt update
sudo apt install -y certbot python3-certbot-nginx
```

Request the certificate (choose **Redirect** when certbot asks whether to
redirect HTTP to HTTPS):

```bash
sudo certbot --nginx -d <domain>
```

Expected: `Congratulations! ... certificate deployed`, and certbot rewrites the
server block to add `listen 443 ssl` and the certificate paths. It reloads
nginx itself. Verify the configuration and HTTPS:

```bash
sudo nginx -t
curl -sS -o /dev/null -w '%{http_code}\n' https://<domain>/
curl -sS https://<domain>/api/health
```

Expected: nginx test succeeds; `https://<domain>/` prints `200` or `307`
with no certificate warning; health prints the JSON status.

### Automatic renewal

The Debian/Ubuntu package installs `certbot.timer`, which runs twice a day and
renews when less than 30 days remain:

```bash
systemctl list-timers --all | grep certbot
sudo certbot renew --dry-run
sudo certbot certificates
```

Expected:

- a line with `certbot.timer` and a next-run time;
- `Congratulations, all simulated renewals succeeded`;
- the certificate listed for `<domain>` with an expiry date in the future
  (renewal is attempted automatically before it gets close).

After a renewal, nginx reloads automatically via certbot's deploy hook. Do not
put the certificate inside Docker: it belongs to nginx, and `docker compose
down` does not touch it.

## 4. Checks after exposure

Security headers, API:

```bash
curl -sS -D - -o /dev/null https://<domain>/api/health
```

Expected: HTTP 200 and headers including
`x-content-type-options: nosniff`,
`referrer-policy: no-referrer`,
`x-frame-options: DENY`,
`content-security-policy: ...`.

Security headers, web:

```bash
curl -sSI https://<domain>/ | tr -d '\r'
```

Expected: headers including `x-content-type-options: nosniff`,
`referrer-policy: same-origin`, `x-frame-options: DENY`,
`content-security-policy: ...`, and **no** `x-powered-by`.

Login and dev-header rejection:

```bash
# A browser session is required: no cookie -> 401 (or redirects in the UI).
curl -sS -o /dev/null -w '%{http_code}\n' https://<domain>/api/planner/plans
# The old dev shortcut must be rejected in production.
curl -sS -o /dev/null -w '%{http_code}\n' \
  -H 'X-User-Id: 00000000-0000-4000-a000-000000000001' \
  https://<domain>/api/planner/plans
```

Expected: `401` for both. Open `https://<domain>/` in a browser, sign in
with the user from step 0, and confirm the planner loads over HTTPS.

Agent over TLS: follow [agent-connect.md](agent-connect.md) to mint a token
with `scripts/agent-token.mjs` and point the MCP server at
`https://<domain>/api`. Expected: without a token → `401`; with a valid
token → the plan list JSON; a tampered token → `401` without echoing it.

## 5. Updating without downtime (blue/green)

The stack is stateless apart from Postgres/Redis, so a second web+api pair can
serve while the old one is still answering. The database and Redis are shared
and are not restarted. Build first, start green, switch nginx, retire blue.
Only the api/web containers are replaced; postgres/redis stay up.

**Important:** this works for backward-compatible (additive) migrations.
Migrations run when the new api starts. Take a backup first; if an update has a
destructive migration or you are unsure, use the ordinary update/rollback
procedure in [self-host.md](self-host.md#update) during a maintenance window.

### 5.1 Build without touching the running stack

```bash
$COMPOSE config --quiet
scripts/backup.sh
git pull
$COMPOSE build api web
```

Expected: backup succeeds; `git pull` is clean; the build exits 0. The old
containers keep serving the whole time (this step does not restart them).

### 5.2 Start the green pair on alternate loopback ports

```bash
$COMPOSE run -d --no-deps --name rationo-api-green -p 127.0.0.1:3101:3001 api
$COMPOSE run -d --no-deps --name rationo-web-green -p 127.0.0.1:3100:3000 web
```

Expected: two container IDs printed. Wait until the new api can answer (up to
2 minutes; the first startup also runs pending migrations):

```bash
for i in $(seq 1 60); do
  curl -fsS http://127.0.0.1:3101/api/health && break
  sleep 2
done
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3100/
```

Expected: the health JSON (api) and `200` or `307` (web). If either fails,
remove the green containers and stop here — blue is still untouched:

```bash
docker rm -f rationo-api-green rationo-web-green
```

### 5.3 Switch nginx to green

```bash
sudo cp /etc/nginx/sites-available/rationo /etc/nginx/sites-available/rationo.blue.bak
sudo sed -i 's/server 127.0.0.1:3000;/server 127.0.0.1:3100;/; s/server 127.0.0.1:3001;/server 127.0.0.1:3101;/' \
  /etc/nginx/sites-available/rationo
sudo nginx -t && sudo systemctl reload nginx
curl -fsS https://<domain>/api/health
```

Expected: `nginx -t` ok, reload exits 0, health JSON. `reload` is graceful:
old nginx workers finish in-flight requests while new requests go to green.

### 5.4 Replace blue with the new compose pair and switch back

Old containers are now free to stop:

```bash
$COMPOSE stop api web
$COMPOSE up -d --no-deps --no-build api web
$COMPOSE ps
```

Expected: green keeps serving public traffic; `$COMPOSE ps` shows
`postgres` and `redis` still up and new `api`/`web` containers
`healthy`. Check them directly on the standard ports:

```bash
curl -fsS http://127.0.0.1:3001/api/health
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/
```

Expected: health JSON and `200`/`307`. Switch nginx back from green to the
standard compose ports:

```bash
sudo sed -i 's/server 127.0.0.1:3100;/server 127.0.0.1:3000;/; s/server 127.0.0.1:3101;/server 127.0.0.1:3001;/' \
  /etc/nginx/sites-available/rationo
sudo nginx -t && sudo systemctl reload nginx
curl -fsS https://<domain>/api/health
```

Expected: health JSON from the new blue pair. Retire green:

```bash
docker rm -f rationo-api-green rationo-web-green
```

Expected: the two names are printed; `docker ps --filter name=-green`
returns no rows.

### If something goes wrong during the switch

- Before 5.3 (green unhealthy): remove green; blue was never touched.
- After 5.3, before 5.4 recreates the old containers: point nginx back to
  `3000`/`3001`, `nginx -t && systemctl reload nginx`, then
  `$COMPOSE start api web` to bring the old pair back.
- After 5.4 recreated the containers: roll back the code with the procedure in
  [self-host.md](self-host.md#roll-back) (checkout the old commit, rebuild). Keep
  the dump from step 5.1; do not hand-edit the database.

## 6. Revoking an agent token

Rationo currently has **no per-token deny list**: every agent bearer token is
an HS256 JWT signed with `AUTH_SECRET`. Revocation therefore means rotating
that secret. It invalidates **all** agent tokens and logs browser sessions out
(both are signed with the same secret); you then issue new tokens and sign in
again. Tokens with a short `--ttl` also expire on their own.

Rotate safely:

```bash
# 1. Keep a restorable copy before editing the live env file.
scripts/backup.sh
cp docker/.env.selfhost docker/.env.selfhost.bak

# 2. Replace only AUTH_SECRET with a fresh 64-char hex value.
NEW_SECRET=$(openssl rand -hex 32)
sed -i "s/^AUTH_SECRET=.*/AUTH_SECRET=${NEW_SECRET}/" docker/.env.selfhost
unset NEW_SECRET

# 3. Recreate the API so it picks up the new secret.
$COMPOSE up -d --force-recreate api
$COMPOSE ps
```

Expected: `api` becomes `healthy`; postgres/redis/web stay up; the file
`docker/.env.selfhost` still has the new `AUTH_SECRET` line and is mode
`600`. Do **not** use `node scripts/selfhost-env.mjs --force`: it also
rotates `POSTGRES_PASSWORD` and breaks the existing database volume.

Now prove the old token is dead and issue a replacement:

```bash
# Old bearer (wherever $RATIONO_AGENT_TOKEN is still set) must be rejected.
curl -sS -o /dev/null -w '%{http_code}\n' \
  -H "Authorization: Bearer $RATIONO_AGENT_TOKEN" \
  https://<domain>/api/planner/plans
# Expected: 401
node scripts/agent-token.mjs --user <user-id> --ttl 30 --out /tmp/rationo-agent-token
```

Expected: the first command prints `401`; the script prints
`Agent token written to /tmp/rationo-agent-token (mode 600), valid 30 day(s)
for user <user-id>.`

Install the new token into the agent's environment/config
(`RATIONO_AGENT_TOKEN`), restart the agent, and verify a read returns 200; then
delete the temporary file:

```bash
shred -u /tmp/rationo-agent-token
```

Expected: a read call from the agent succeeds (HTTP 200 / plan list), and the
old token still returns 401. In the browser, reload: you should land on
`/login` and sign in again with the password from step 0.

Rotation policy: reissue a token whenever an agent is retired or its machine is
replaced. Use a short `--ttl` (for example `--ttl 7`) for temporary agents so a
forgotten token expires without a global rotation.

## 7. If a token or secret leaked

Treat a leaked agent token, a leaked `AUTH_SECRET`, a copied
`docker/.env.selfhost`, or a shared terminal log as compromised. Act in this
order:

1. **Revoke everything now.** Follow [section 6](#6-revoking-an-agent-token):
   rotate `AUTH_SECRET` and recreate `api`. Expected: every old agent token
   answers `401`, all browser sessions land on `/login`.
2. **Check what was touched.** Read the API log around the leak:
   ```bash
   $COMPOSE logs --since 24h api | tail -200
   ```
   Expected: request/error lines; look for unexpected status codes (200/201/
   204 on mutations) or unknown clients. Also ask the owner of the agent/host
   when and where the token was exposed. Do not paste the token itself into the
   investigation notes or chat.
3. **Issue a new token with a short TTL** to the same user (section 6):
   ```bash
   node scripts/agent-token.mjs --user <user-id> --ttl 7 --out /tmp/rationo-agent-token
   ```
   Expected: mode-600 file; install it into the agent only over a trusted
   channel, restart the agent, and verify 200 on a read and 401 for the old
   token.
4. **If the env file or the VPS itself leaked**, also rotate the database
   password (backup first; the password is hex so it needs no quoting):
   ```bash
   scripts/backup.sh
   NEW_DB_PASSWORD=$(openssl rand -hex 24)
   $COMPOSE exec -T postgres psql -U rationo -d rationo \
     -c "ALTER USER rationo WITH PASSWORD '${NEW_DB_PASSWORD}';"
   sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=${NEW_DB_PASSWORD}/" docker/.env.selfhost
   unset NEW_DB_PASSWORD
   $COMPOSE up -d --force-recreate api
   ```
   Expected: `ALTER ROLE`; `api` healthy; `curl -fsS
   http://127.0.0.1:3001/api/health` prints the JSON status and data stays
   intact. The `postgres` container keeps its own old environment value for
   initialisation only; the role password in the running database is the new
   one and `api` now connects with it.
5. **If the host was compromised** (unknown processes, modified nginx or
   Docker config), stop trusting it: disconnect it from the network (or close
   80/443 at the firewall), preserve logs for the provider, rebuild the VPS
   from a clean image, restore from a backup that predates the incident (see
   [backup-restore.md](backup-restore.md)), and only then expose the domain
   again. A password rotation on a compromised host alone is not enough.

Keep secrets in `docker/.env.selfhost` (mode 600, git-ignored), tokens in the
agent's private environment, and never in git, chat, URLs or shell history.
