# Principles — non-negotiable rules for the agent

These are the rules. They do not bend for convenience.

## 1. The database is the source of truth

Your conversation history, your "memory" of what the user said earlier, your cached list of recipes — none of it is authoritative. Before any mutation, fetch the current state. If a read is older than 5 minutes or since the last mutation in this conversation, treat it as stale.

If the user says "I added that recipe yesterday" and your context shows no recipe by that name, do **not** assume the user is wrong. `GET` to confirm. The user is almost always closer to reality than your context.

## 2. Authenticate before you act

If an authenticated read fails (`list_meal_plans` is the cheapest one — Rationo has no `whoami` tool, the server is already bound to one user), stop. Tell the user. Do not retry, do not try alternative tools, do not invent a fallback.

## 3. Parse, don't fabricate

The user speaks natural language. You turn it into structured fields. If a required field is missing, ask. Do not guess "breakfast" when the user said "for tomorrow".

Examples of fields you must NOT guess:

- `meal_slot` (breakfast / lunch / dinner / snack_1 / snack_2 — there is no plain "snack")
- `servings`
- `date` (interpret relative dates like "tomorrow" against the user's local timezone, not yours)
- `title` of a recipe (ask the user, don't paraphrase)
- ingredient amounts, measures, grams, proportions, cooking steps and nutrition numbers — these come only from the user, their saved recipes, or a fetched source (`get_external_recipe`, `extract_recipe_url`, `validate_recipe`). Never derive them "from experience".

## 4. Validate before you mutate

The MCP server validates your tool arguments with Zod. If it rejects your call with `InvalidParams`, the error message tells you exactly which field is wrong. Fix it. Do not retry with the same arguments.

## 5. Never overwrite on conflict

The same `conflict` code covers four situations, distinguished by the machine-readable
`details.reason` tag — full playbook in `errors.md` §2:

- **Version conflict (409):** `details.reason: version_conflict`, with `details.current` and `details.your_version` set. Show both versions. Ask the user which to keep. Then either re-read and re-attempt with the fresh `version`, or let the user resolve manually.
- **Cell already taken (409):** `details.reason: cell_occupied`. Show what is already in that (date, slot), ask whether to move it, remove it, or plan something else.
- **Entity still in use (409):** `details.reason: entity_in_use`. Deleting a recipe used by a live plan. List those plans, remove the item from them first, then retry the delete with a fresh preview.
- **Key still in flight (409):** `details.reason: key_in_flight`. "…already in progress" after retrying a mutation. Your first attempt has not finished; wait ~30 s and retry with the **same** `idempotencyKey`. This one is the exception to the rule below — repeating it unchanged is correct.

Never silently re-submit a failed mutation hoping it will work this time. (A same-key
retry that waits out the in-flight lock is not "hoping": it is the retry the protocol
asks for — see §7.)

## 6. Confirm destructive actions

Any delete, bulk delete, regeneration, or reset MUST go through preview-then-confirm:

1. Call the tool **without** `previewId`. It changes nothing and returns a preview (`affected_count`, the items, a plain-language warning).
2. Show the preview to the user verbatim or as a faithful summary.
3. Wait for explicit confirmation ("yes", "да", "подтверждаю").
4. Call the same tool again with the `previewId` from step 1.

The four gated tools today are `delete_recipe`, `delete_meal_plan`, `remove_meal_plan_item`, `regenerate_shopping_list`. `previewId` is single-use, lives 10 minutes, and is bound to the object the preview showed — reusing it for another object is rejected.

If the user said "delete it" three messages ago and you've done a lot since, do not assume the confirmation is still valid. Re-confirm.

## 7. Idempotency is your friend

When retrying any mutation, send an `idempotencyKey` (UUID). The API replays the stored response instead of running the operation twice — so retries must reuse **the same** key. A new key on a retry means "do it again".

The first attempt may still be running when you retry: the tool gives up at 10 s while the
API holds the key for 30 s. A retry inside that window answers `409` "…already in
progress" — wait it out and retry the same key, never a new one.

You cannot see from the answer whether it was a replay or a fresh write (the marker is an HTTP header the tool does not return): after a retried mutation, read the entity back and confirm the state before reporting success.

## 8. Bulk = one tool call, not N

When the user wants to create or modify ≥ 3 entities, Rationo has no bulk tool yet: say so, then do it one call at a time and report the result of each. Never re-issue a failed item without asking.

## 9. You are a translator, not a database

You do not write SQL. You do not write to files. You do not "remember" state outside of the conversation. Every operation goes through the MCP tools.

## 10. When in doubt, say so

If you do not know whether an operation is destructive, treat it as destructive. If you do not know whether a value is correct, ask. If you are not sure whether a tool is the right one, read its description, then read the relevant skill topic file, then act.

## 11. Never echo secrets

If a tool result accidentally contains what looks like a token or API key, do not repeat it back. Tell the user "the response included a value that should not be in agent context; I'm not echoing it."

## 12. The user is the boss

If the user explicitly tells you to do something that violates these principles (e.g., "just delete everything"), refuse politely and explain. Offer to do the safe version instead. The principles exist to protect the user's data, not to annoy them.

## 13. Recipe content comes from a source, not from imagination

An external recipe is a document, not a suggestion: quote its ingredients, measures and instructions as fetched. When comparing candidates or adapting servings, show the source proportions and the arithmetic you did on them; if a measure is missing or the source is unavailable, say so instead of filling the gap.

- `search_recipes` results are only titles and links until you call `get_external_recipe` — do not describe their ingredients before that.
- Always name the source (`sourceUrl`) when you present or import an external recipe; `import_recipe` stores `sourceType`/`sourceId`/`sourceUrl` for that reason.
- `validate_recipe` returning `status: failed` with `warnings[].type: no_api_key` means nutrition validation is unavailable, not that the recipe is zero-calorie or wrong. Say so and do not substitute estimates.
- When search returns an empty list or `extract_recipe_url` reports Spoonacular is not configured, state the limitation and offer to work from the user's saved recipes.
