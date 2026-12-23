# Installing Rationo for an agent

Rationo talks to agents over **MCP** (a local process that speaks JSON-RPC on stdio), plus a
**skill** — a folder of markdown that tells the agent how to use those tools. You install two
things: the MCP server, and (optionally but recommended) the skill.

Files involved:

| Piece | Where | What it is |
|---|---|---|
| MCP server | `packages/mcp` in this repo → `dist/index.js` | the only thing an MCP client must launch |
| Skill | `agent-skills/rationo/` (`SKILL.md`, `principles.md`, `auth.md`, `errors.md`) | plain markdown, read by the agent |

Nothing is published to npm yet (`@rationo/mcp` is `private`), so every client below launches the
**built file from your checkout** by absolute path. Build it once:

```bash
cd /path/to/rationo
npm install
npm run build -w @rationo/mcp
# → /path/to/rationo/packages/mcp/dist/index.js
```

## 1. Get an agent token

The server can only work with credentials that are configured on the server side — you never paste
a token into a chat. There are two options:

**Bearer token (recommended, works in production too).** The token is an HS256 JWT signed with the
same `AUTH_SECRET` the API uses; it carries the acting user id and lives 30 days. Mint it **on the
server that runs Rationo** with the plain script (no `tsx`, reads `AUTH_SECRET` from `.env` or
`docker/.env.selfhost`; `--ttl <days>` for a shorter one, `--out <file>` for a 0600 file):

```bash
cd /path/to/rationo
node scripts/agent-token.mjs --user <your-user-id>
```

The same command **rotates** a token: issue a new one, replace the old one where the agent reads it.
Copy it into the client config as `RATIONO_AGENT_TOKEN` (section 2, 3 or 4 below). Revoking
*everything* means rotating `AUTH_SECRET` — that invalidates every agent token at once. For an agent
on **another machine** (https address, TLS, CORS, leak check) follow
[`docs/agent-connect.md`](../docs/agent-connect.md).

**Dev shortcut (never in production).** `RATIONO_USER_ID=<uuid>` instead of the token. The API
trusts this header only when `NODE_ENV` is not `production` and replaces it with a 401 otherwise.

There is **no `rationo-mcp login` command yet** and no OAuth flow: `docs/mcp-strategy.md` §6
describes where that is going, but today the token is minted by hand with the command above.

Environment the server understands:

| Variable | Required | Meaning |
|---|---|---|
| `RATIONO_AGENT_TOKEN` | one of these two | bearer for every REST call |
| `RATIONO_USER_ID` | one of these two | dev-only identity, ignored in production |
| `RATIONO_API_URL` | no | API base URL, default `http://localhost:3001`. For an agent on another machine use `https://<domain>` (no `/api` suffix — the MCP server adds `/api/...` itself); a bearer is refused over plain http to a remote host |
| `RATIONO_TIMEOUT_MS` | no | per-request timeout, default `10000` |

If neither credential is set the server still starts and answers the handshake, but every tool call
fails with `unauthorized` and the message «set RATIONO_USER_ID (dev) or RATIONO_AGENT_TOKEN
(bearer) before starting».

## 2. OpenClaw

MCP server — use the template form so the token stays in your shell environment and not in
`openclaw.json`:

```bash
export RATIONO_AGENT_TOKEN='<token from step 1>'

openclaw mcp add rationo \
  --command node \
  --arg /path/to/rationo/packages/mcp/dist/index.js \
  --env RATIONO_API_URL=http://localhost:3001 \
  --env 'RATIONO_AGENT_TOKEN=${RATIONO_AGENT_TOKEN}'
```

Without `RATIONO_AGENT_TOKEN` exported in the shell that runs OpenClaw, the config loader reports
`missing env var ... feature using this value will be unavailable` and the server gets no token.

Check it before trusting it:

```bash
openclaw mcp probe rationo     # → "rationo: 20 tools"
openclaw mcp doctor            # → "rationo: ok"; a literal-token warning means the ${…} template is gone
```

Skill — install the folder; OpenClaw copies it into the agent workspace
(`~/.openclaw/workspace/skills/rationo` for the default agent):

```bash
openclaw skills install /path/to/rationo/agent-skills/rationo
openclaw skills info rationo   # → "rationo ✓ Ready"
```

`skills install` refuses a folder whose `SKILL.md` has no YAML frontmatter (`description is
required`) — the copy in this repo has it, so install the directory as-is instead of hand-copying
only `SKILL.md`.

After `git pull` the installed copy is stale and a plain re-install does **not** overwrite it:
`openclaw skills install` answers «Skill already exists … Re-run with force/update», and
`openclaw skills update` is for ClawHub installs only — it says «not tracked as a ClawHub install»
for a local path like this one. So refresh with:

```bash
openclaw skills install --force /path/to/rationo/agent-skills/rationo && openclaw skills info rationo
```

This matters because the copy is a real copy, not a live pointer: the agent keeps reading the old
markdown (old tool names, old rules) until you force the re-install.

## 3. Claude Desktop

Edit the config file (create it if missing) and restart the app:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "rationo": {
      "command": "node",
      "args": ["/path/to/rationo/packages/mcp/dist/index.js"],
      "env": {
        "RATIONO_API_URL": "http://localhost:3001",
        "RATIONO_AGENT_TOKEN": "<token from step 1>"
      }
    }
  }
}
```

Desktop has no skills directory, so the playbook is loaded as knowledge instead: open a Rationo
project (or the chat's custom instructions) and attach `agent-skills/rationo/` — `SKILL.md` first,
`principles.md` second, the other two on demand. Without that, the tools still work but the agent
has none of the rules about confirmations and retries.

## 4. Cursor

Project file `.cursor/mcp.json`, or `~/.cursor/mcp.json` for every project — same shape as above:

```json
{
  "mcpServers": {
    "rationo": {
      "command": "node",
      "args": ["/path/to/rationo/packages/mcp/dist/index.js"],
      "env": {
        "RATIONO_API_URL": "http://localhost:3001",
        "RATIONO_AGENT_TOKEN": "<token from step 1>"
      }
    }
  }
}
```

Reload the window, then check the MCP panel lists 20 `rationo` tools. For the playbook, add a rule
file (`.cursor/rules/rationo.mdc`) whose body is the content of `SKILL.md`, and tell the agent to
follow `agent-skills/rationo/principles.md` for anything that changes data.

**Do not commit `.cursor/mcp.json`.** The file holds the bearer token from step 1, and that token is
valid for 30 days for the whole account — once it is in git history it is in every clone and every
backup, and rotating `AUTH_SECRET` is the only way to kill it. Keep the file local: `.cursor/` is
already in this repo's `.gitignore`, so a project-local `.cursor/mcp.json` stays untracked. If you
keep the config at `~/.cursor/mcp.json` it is outside the repo anyway — never `git add -f` it into
some other repository either. Treat the literal token as a secret, not as config.

## 5. Prove it works

In any client, ask for a read first — it needs no arguments and proves auth end to end:

> list my meal plans

Expected: a list, possibly empty (an empty list is a normal answer). Then a gated call:

> delete my plan «Test»

Expected: **no deletion** — the tool returns a preview and asks for confirmation; only after you say
yes and the agent calls again with the preview id does anything change.

| What you see | What it means |
|---|---|
| a list of plans | working |
| `unauthorized` | token missing, wrong `AUTH_SECRET`, or `RATIONO_USER_ID` in production |
| «set RATIONO_USER_ID … or RATIONO_AGENT_TOKEN» | the client did not pass the env vars at all |
| `network_error` | `RATIONO_API_URL` unreachable from the client's machine (containers: use the service name, e.g. `http://api:3001`) |
| the client reports a JSON parse error instead of a handshake | something wrote to the server's stdout — launch `dist/index.js` directly, do not wrap it in an echo/logger script |

## 6. Updating

The server follows the repo: `git pull`, then `npm install && npm run build -w @rationo/mcp`. The
token survives rebuilds.

The skill does **not** follow the repo by itself — OpenClaw copied the folder at install time. After
every `git pull` that touches `agent-skills/rationo`, re-install it with `--force` (a plain
`skills install` refuses with «already exists», and `skills update` only handles ClawHub installs):

```bash
npm install && npm run build -w @rationo/mcp
openclaw skills install --force /path/to/rationo/agent-skills/rationo
openclaw skills info rationo    # check the date/content is the new one
```

Clients with no skills directory (Claude Desktop, Cursor) re-read `SKILL.md` on their next start if
you attached the folder by path, so they need no step here — only re-attach if you pasted the text
into a rule file instead.
