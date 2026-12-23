# Connecting an agent from another machine (R-7.4)

Rationo can be used by an agent that does **not** live on the server: the MCP
server runs in the agent's own environment and calls the public API over
`https://<domain>/api`. Nothing about the API changes for that — the bearer
token is the same HS256 JWT the local MCP server already sends — so this page
covers only what is different when the agent is on another host:

1. the API's TLS address and the CORS allow-list,
2. minting/rotating a bearer token with `scripts/agent-token.mjs`,
3. configuring the MCP server on the agent's machine and proving it works,
4. checking that the token does not leak.

Prerequisites: the public server from [self-host.md](self-host.md) is up
(nginx with a certificate, the stack on loopback) and the login user exists.

## 1. The address the agent uses

On the server the API is on `127.0.0.1:3001`; from another machine the only
supported address is the domain behind nginx:

```
RATIONO_API_URL=https://<domain>
```

- **No `/api` suffix:** the MCP server appends `/api/...` to every path itself
  (`/api/planner/*`, `/api/recipes/*`, `/api/validation/*`). Setting
  `https://<domain>/api` makes it call `/api/api/...` and the API answers 404.
- **https only.** The MCP server refuses to send `RATIONO_AGENT_TOKEN` over
  plain http to a non-local host (it would be sniffable on the network path);
  plain http is allowed only to `localhost`/`127.0.0.1` — the dev stack.
- The API's health check, no token needed:
  ```bash
  curl -s https://<domain>/api/health
  # expected: {"status":"ok","timestamp":"..."}
  ```
  If this fails, it is nginx/DNS/certificate (self-host.md step 5), not the token.

**CORS allow-list.** An MCP server is a local process, not a browser, so it is
not subject to CORS. If your agent uses a browser console served from another
origin and calls the API directly, list that origin in `CORS_ORIGINS`
(comma-separated, exact scheme+host+port) in `docker/.env.selfhost`:

```
CORS_ORIGINS=https://console.example
```

Only listed origins receive CORS headers; unset means no cross-origin grant
(the web UI is same-origin behind nginx and needs none). Changing it needs
nothing but a restart of the api container. The API always checks the bearer
or the cookie itself — CORS only decides whether a browser may read the answer.

## 2. Mint or rotate a bearer token

Run this **on the server**, in the repo checkout, where the deployment's
`AUTH_SECRET` is (the script reads `.env` or `docker/.env.selfhost`, or pass
`--env`). It needs no `tsx` and no running container:

```bash
# the user id the agent acts for — the 'id' of the Rationo user
node scripts/agent-token.mjs --user <user-id>
# 30 days by default; --ttl 7 for a week; --out token.txt writes a 0600 file
```

The token is printed to **stdout** (diagnostics go to stderr), so it can be
captured without ending up in a shell history file:

```bash
node scripts/agent-token.mjs --user <user-id> --ttl 30 > /tmp/rationo-agent-token
chmod 600 /tmp/rationo-agent-token
```

Where to find `<user-id>`: the login user created with `scripts/create-user.mjs`
(the command prints `user <uuid>`), or the `userId` field of any plan.

**Rotation** is the same command: issue a new token, put it where the agent reads
it, restart the agent. The old one keeps working until it expires unless you
revoke everything — changing `AUTH_SECRET` invalidates every token (and logs
the browser out; see self-host.md «Changing AUTH_SECRET»). There is no per-token
revocation list yet.

Treat the token like a password: it is valid for the whole account for its
lifetime. Never commit it, never paste it into a chat, never put it in a URL
(the API only reads `Authorization: Bearer`, not a query parameter).

## 3. Set up the MCP server on the agent's machine

The agent's machine needs the built MCP server (see
[INSTALL.md](../agent-skills/INSTALL.md)) — either a checkout built with
`npm install && npm run build -w @rationo/mcp`, or the `dist/` folder copied
over. Then point it at the domain and give it the token from the environment:

```bash
export RATIONO_AGENT_TOKEN="$(cat /tmp/rationo-agent-token)"   # or paste once, carefully
```

**OpenClaw** (token in the shell env, not in the config file):

```bash
openclaw mcp add rationo \
  --command node \
  --arg /path/to/rationo/packages/mcp/dist/index.js \
  --env RATIONO_API_URL=https://<domain> \
  --env 'RATIONO_AGENT_TOKEN=${RATIONO_AGENT_TOKEN}'
openclaw mcp probe rationo     # expected: "rationo: 20 tools"
```

**Claude Desktop / Cursor** — same shape as in INSTALL.md, with the remote
address:

```json
{
  "mcpServers": {
    "rationo": {
      "command": "node",
      "args": ["/path/to/rationo/packages/mcp/dist/index.js"],
      "env": {
        "RATIONO_API_URL": "https://<domain>",
        "RATIONO_AGENT_TOKEN": "<token from step 2>"
      }
    }
  }
}
```

Keep that file out of git (for Cursor: `.cursor/mcp.json`, already ignored).

## 4. Prove it works from the other machine

1. No credentials, over TLS:
   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' https://<domain>/api/planner/plans
   # expected: 401 (the API is reachable and asks for a token)
   ```
2. With the token:
   ```bash
   curl -s https://<domain>/api/planner/plans -H "Authorization: Bearer $RATIONO_AGENT_TOKEN"
   # expected: {"success":true,"data":[...]} — a list, possibly empty
   ```
3. With a tampered token — must be 401 and the body must not echo the token:
   ```bash
   curl -s https://<domain>/api/planner/plans -H "Authorization: Bearer ${RATIONO_AGENT_TOKEN}x"
   # expected: 401, body is a generic error without the token
   ```
4. In the agent, ask for a read first: «list my meal plans». A list means the
   whole chain — TLS, bearer, MCP — works. Then a gated call («delete my plan
   …») must return a preview and wait for a «yes».
5. Optional, one command, checks all of the above including "the token is not
   in any answer": from the repo on the agent's machine (or the server)
   ```bash
   RATIONO_LIVE_API_URL=https://<domain> \
   RATIONO_LIVE_AGENT_TOKEN="$(cat /tmp/rationo-agent-token)" \
   npm run test:live -w @rationo/mcp
   ```
   Expected: the catalogue cases and the «external agent over TLS» cases pass;
   the suite fails loudly if the URL is missing instead of skipping.

| What you see | What it means |
|---|---|
| 401 with no `Authorization` | normal — the API is reachable |
| 401 with the token | wrong/expired token, or the token was minted with another `AUTH_SECRET` than the running API uses |
| `refusing to send RATIONO_AGENT_TOKEN over plain http` | `RATIONO_API_URL` is `http://<domain>`; use `https://` |
| 404 on every tool call | `RATIONO_API_URL` probably ends in `/api`; pass `https://<domain>` without it |
| `network_error` / timeout | DNS, nginx or certificate — check `/api/health` with curl |
| CORS error in a browser console | add the console's origin to `CORS_ORIGINS` and restart api |
| `unauthorized` in a tool result | the token is missing in the client's env, or it was rotated |

## 5. Where the token can leak — and what guards it

- The MCP server reads `RATIONO_AGENT_TOKEN` from its own environment and
  attaches it per call; it never appears in tool arguments or tool results,
  and error messages are generic (401 `unauthorized`), never echoing the
  header (checked by the external-agent live test).
- The API's error handler and logger do not write request headers.
- On the wire the token is protected by TLS. Never use `http://<domain>`.
- In config files the token is a secret: `${RATIONO_AGENT_TOKEN}` template
  for OpenClaw, `0600` file for `--out`, `.cursor/` is git-ignored.
