# Agent Skills for Rationo

This directory holds **skill content for AI agents** that interact with the Rationo backend. It exists for two reasons:

1. **Authoritative source for the agent playbook.** When the OpenClaw agent (or any other MCP-aware agent) needs to know "how do I create a recipe in Rationo", this is where the canonical answer lives — not in some session memory.
2. **Versioned with the codebase.** Skills change when the API changes. Keeping them in the same repo as the code means PRs that change the API also update the skill.

## Layout

```
agent-skills/
└── rationo/
    ├── SKILL.md              — entry point, always read first
    ├── principles.md         — LLM/code boundary, error handling
    ├── auth.md               — how to authenticate via MCP
    ├── recipes.md            — recipe CRUD workflow
    ├── meal-plans.md         — meal plan CRUD + generation workflow
    ├── shopping-list.md      — shopping list operations
    ├── consumption-log.md    — diet tracking (weight, meals consumed)
    ├── inventory.md          — what's at home
    ├── synthesis.md          — "what to cook" / recipe pairing
    ├── reporting.md          — "how did I eat this week"
    └── examples/             — annotated conversation transcripts
```

## How an agent uses these files

The agent loads `SKILL.md` whenever a user query matches the "rationo" topic (via skill search). The root file tells the agent which sub-file to read for the current task. Sub-files are loaded on demand to keep context small.

This is the same pattern OpenClaw uses for its built-in skills (`~/.openclaw/skills/<name>/SKILL.md`). It is **not** OpenClaw-specific — any agent that understands "load this markdown on topic match" can use these files.

## How an OpenClaw user installs the skill

```bash
# one-time setup
mkdir -p ~/.openclaw/skills/rationo
ln -s /root/projects/rationo/agent-skills/rationo ~/.openclaw/skills/rationo
```

(or copy if symlinks aren't your thing).

For other agents (Claude Desktop, Cursor), point them at this directory in their skill configuration. The files are pure markdown — no runtime dependency on OpenClaw.

## Versioning

Skills are versioned with the API they describe. The MCP server (`packages/mcp/`) checks at startup that its version matches the skill's stated API version. If they diverge, the MCP server refuses to start and prints a clear error.

## Contributing

When you change an API endpoint:

1. Update the OpenAPI in `apps/api/src/openapi.ts` (or wherever it lives).
2. Update the matching section in `agent-skills/rationo/<topic>.md`.
3. Update `agent-skills/rationo/SKILL.md` if the workflow changes.
4. Bump the API version comment at the top of each skill file.

When you change a domain rule (e.g., confirmation flow changes), update `principles.md`.

The skill is documentation, but documentation that the agent trusts. Treat it like code: review it, test it, version it.
