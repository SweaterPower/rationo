# Authentication

The Rationo MCP server holds the agent bearer token. You never see it.

## Quick check

Call the `whoami` tool. If it returns a user, you're authenticated. If it returns `Unauthorized`:

1. Tell the user: "I lost my Rationo auth. Please run `rationo-mcp login` in your terminal."
2. Stop. Do not retry other tools. They will all fail the same way.

## What the user does

The user runs `rationo-mcp login` (or sets `RATIONO_AGENT_TOKEN` env var). The MCP server stores the token in its secret store. From then on, every tool call you make is authenticated automatically.

## Token lifecycle

- Tokens do not expire automatically. They are revoked manually by the user (via the Rationo web UI) or by an admin.
- If a tool call returns `401 Unauthorized`, the token was revoked or corrupted. Stop and ask the user to re-login.
- If a tool call returns `403 Forbidden`, the token is valid but does not own the entity. This is a logic error — stop, do not retry.

## Production vs development

- Production: agent bearer is the only acceptable auth. The MCP server refuses to start if it sees `X-User-Id` header in production builds.
- Development: the user may run with `X-User-Id: <uuid>` header for fast iteration. This is your responsibility to set up correctly — the MCP server does it for you based on config.

You do not need to worry about this distinction; the MCP server handles it. Just call the tools.
