# Agent Skills for Rationo

This directory holds **skill content for AI agents** that interact with the Rationo backend. It exists for two reasons:

1. **Authoritative source for the agent playbook.** When the OpenClaw agent (or any other MCP-aware agent) needs to know "how do I create a recipe in Rationo", this is where the canonical answer lives — not in some session memory.
2. **Versioned with the codebase.** Skills change when the API changes. Keeping them in the same repo as the code means PRs that change the API also update the skill.

## Layout

```
agent-skills/
├── INSTALL.md            — how to connect the server to OpenClaw, Claude Desktop, Cursor
└── rationo/
    ├── SKILL.md          — entry point, always read first (tool table + core rules)
    ├── principles.md     — LLM/code boundary, no-guess rules, conflict handling
    ├── auth.md           — how the agent is authenticated, and the error codes it will see
    └── errors.md         — what to do on 409 / 429 / 412, confirmations, safe retries
```

Four files, and only these four. Anything an agent needs must fit here or be pointed at from `SKILL.md`.

## How an agent uses these files

The agent loads `SKILL.md` whenever a user query matches the "rationo" topic (via skill search). The root file tells the agent which sub-file to read for the current task. Sub-files are loaded on demand to keep context small.

This is the same pattern OpenClaw uses for its built-in skills (`~/.openclaw/skills/<name>/SKILL.md`). It is **not** OpenClaw-specific — any agent that understands "load this markdown on topic match" can use these files.

## Installing

Full instructions, including how to mint the agent token, live in **[`INSTALL.md`](./INSTALL.md)**. The short version:

1. Build the MCP server once: `npm install && npm run build -w @rationo/mcp` → `packages/mcp/dist/index.js`.
2. Point your MCP client at that file and give it `RATIONO_AGENT_TOKEN` (or `RATIONO_USER_ID` in dev).
3. Install this folder as a skill: `openclaw skills install /path/to/rationo/agent-skills/rationo`.
   `SKILL.md` starts with YAML frontmatter (`name` + `description`) because OpenClaw requires it;
   keep it when you edit the file.

## Versioning

Skills are versioned with the API they describe: an API change and the matching skill edit land in
the same PR. `SKILL.md` carries the `API version` / `Last reviewed` header for humans.

The MCP server does **not** check the skill version at startup — there is no such handshake in the
code, and an agent that assumes one exists will misread a plain tool error. If a skill looks stale,
compare its `Last reviewed` date with `git log` on this directory.

## Contributing

When you change an API endpoint:

1. Update the OpenAPI in `apps/api/src/openapi.ts` (or wherever it lives).
2. Update the matching section in `agent-skills/rationo/SKILL.md` — the tool table is the single
   place that lists what exists, so new tools and removed tools both change there.
3. Update `principles.md` / `errors.md` when a domain rule changes (confirmation flow, error codes).
4. Bump the `Last reviewed` date in `SKILL.md`.

The skill is documentation, but documentation that the agent trusts. Treat it like code: review it, test it, version it.
