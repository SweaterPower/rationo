# Authentication

The Rationo MCP server holds the agent bearer token. You never see it.

## Quick check

Rationo has no `whoami` tool and no `rationo://self` resource. The MCP server is already bound to a single user, so any successful read is your identity check — use the cheapest one:

Call `list_meal_plans` with no arguments.

- It returns a list (possibly empty): you are authenticated. An empty list is a normal answer, not a failure.
- It returns `unauthorized`: tell the user the Rationo auth is broken and stop. Do not retry other tools; they will all fail the same way.
- It returns `forbidden`: the token is valid but the entity is not the user's — a logic bug, stop and report it, do not retry.

## What the user does

The user sets `RATIONO_AGENT_TOKEN` in the MCP server's environment (or the equivalent secret store of their MCP client). The server injects it on every REST call. From then on, every tool call you make is authenticated automatically.

In development the server may instead run with `RATIONO_USER_ID`, which is a dev-only shortcut. Either way it is configured on the server side — you configure nothing.

## Token lifecycle

- Tokens do not expire automatically. They are revoked manually by the user (via the Rationo web UI) or by an admin.
- If a tool call returns `unauthorized` (REST 401), the token was revoked or missing. Stop and ask the user to re-configure it. Do not retry.
- If a tool call returns `forbidden` (REST 403), the token is valid but does not own the entity. This is a logic error — stop, do not retry.

## Error codes you will actually see

Tool failures come back with a machine-readable `code`, not an HTTP status:

| `code` | Meaning | What you do |
|---|---|---|
| `invalid_params` | Arguments failed validation | Fix the field named in `details.fields`; do not retry unchanged |
| `unauthorized` | Bearer missing or rejected | Stop, tell the user |
| `forbidden` | Not the owner | Stop, report a bug |
| `not_found` | Entity does not exist / not yours | Re-read the list, ask the user |
| `conflict` | Version conflict (`details.current` / `your_version`), an occupied plan cell, an entity still used by a plan, or a same-key retry whose first attempt is still in flight ("…already in progress") | `errors.md` §2 — the last one is not a real conflict: wait ~30 s, retry the same call with the same key |
| `already_exists` | Duplicate entity | Ask: reuse, rename, cancel |
| `rate_limited` | Too many calls; `details.retry_after_seconds` says when | Retry once only if that value is 5 or less; otherwise tell the user and stop — `errors.md` §3 |
| `confirmation_required` | Destructive tool called without `previewId` | Show the preview, get a "yes", repeat with `previewId` |
| `internal_error` | Backend error | One retry, then tell the user |
| `network_error` | The server could not reach Rationo | One retry, then tell the user |

## Production vs development

- Production: the agent bearer is the only acceptable auth.
- Development: `RATIONO_USER_ID` may be used instead for fast iteration.

You do not need to worry about this distinction; the MCP server handles it. Just call the tools.
