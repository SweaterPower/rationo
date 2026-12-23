# Errors, conflicts and recovery — the playbook

Everything here was checked against the running API on 2026-12-04, not copied from
the spec. Tool failures always come back as `{ ok: false, error: { code, message,
status, details? } }` — branch on `code`, then read `details`. Never parse the
English sentence to make a decision when a field exists.

## 1. Confirming a destructive action

Four tools are gated: `delete_recipe`, `delete_meal_plan`, `remove_meal_plan_item`,
`regenerate_shopping_list`. There is no "confirm" argument and no separate approve
tool — the gate is a two-call loop:

1. Call the tool with **no** `previewId`. Nothing is written. You get
   `confirmation_required` whose `details` hold `previewId`, `preview` (`operation`,
   `affected_count`, `items` with id + title, an honest `warning`, and
   `recoverable_until` when the action can be undone), and a one-line `instruction`.
2. Show the human the count **and** the names, plus the warning as written. If the
   warning says the action is blocked or irreversible, say that — do not soften it.
3. Wait for an explicit "yes" / "да" / "подтверждаю" from the human.
4. Call the **same** tool, **same** arguments, plus `previewId`.

`previewId` rules: single-use, expires after 10 minutes, and bound to the tool and
the entity ids the preview showed. Everything that can go wrong here also arrives
as `confirmation_required`, with `details.reason`:

| `details.reason` | What happened | What you do |
|---|---|---|
| `missing_preview_id` | You called a gated tool without a preview | Call it once without `previewId`, show the preview |
| `stale_preview` | Unknown, already used, or older than 10 minutes | Get a fresh preview; ask again |
| `preview_mismatch` | The id was issued for a different gated tool | Fresh preview for the tool you actually want |
| `target_mismatch` | The id was issued for another entity or plan | Fresh preview for these arguments; the human confirmed only what they saw |

Never invent a "yes". Never reuse a `previewId` for a second action. If the human
said "delete it" several messages ago and you have done other work since, re-confirm
— a stale intention is not a confirmation.

## 2. 409 — one code, four different problems

Rationo answers four unrelated situations with HTTP 409, and all four reach you as
`code: "conflict"`. Branch on the machine-readable `details.reason` — it is stable;
the English message is for humans and may be reworded at any time. Every 409 carries
the tag:

| Cause | `details.reason` | Extra fields | What you do |
|---|---|---|---|
| **Version conflict** — someone changed the entity after you read it | `version_conflict` | `details.current`, `details.your_version` | Show both versions (what you had vs. what is there now). Ask which to keep. Never re-submit the same write hoping it lands |
| **Cell is occupied** — that (date, slot) already has a meal | `cell_occupied` | — | Read the plan, show what is already in that cell, ask: move it, remove it, or pick another cell |
| **Entity still in use** — deleting a recipe that a live plan uses | `entity_in_use` | — | List the plans that use it, offer to remove the item from those plans first, then retry the delete with a **fresh** preview |
| **Key still in flight** — an earlier attempt with the same `idempotencyKey` has not finished | `key_in_flight` | — | Wait ~30 seconds (that is how long the key stays claimed), then repeat the **same** call with the **same** key. Do not take a new key, do not rewrite the call, do not go read the entity instead |

The in-flight case is normal, not an error: you get it after a `network_error` (the tool
times out at 10 s) while the server is still working on your first attempt, or when you
genuinely send two writes at once. The work is not lost and nothing got written twice —
one only has to finish before the retry is let through.

Rules for the first three: read first (`get_recipe` / `get_meal_plan`), show the human the
current state, then act on their decision. Repeating the identical call is wrong for them
— nothing about a conflict of that kind gets better by repeating it. The in-flight case is
the one exception: repeating the identical call *with the same key* is exactly right, once
the short lock has expired.

After a version conflict, when you re-attempt: re-read the entity, take the fresh
`version`, and send that. The write you originally composed may no longer make sense
on top of the other change, so confirm the intent again rather than replaying it.

## 3. 429 — rate limited

`code: "rate_limited"`, and `details.retry_after_seconds` carries the server's
`Retry-After` value. The API also sends `X-RateLimit-Limit` and
`X-RateLimit-Remaining`; the tool result keeps only the retry delay.

The threshold is in the contract (§9), and it matters:

- `retry_after_seconds` **≤ 5** → wait that long, retry **once**.
- **> 5** (or missing) → do not retry. Tell the human the operation was rate-limited
  and how long to wait, then stop.

Limits are per user and per minute: planner writes and reads share 120/min, recipe
search 60/min, validation 30/min. A loop of tool calls is what triggers this — if you
were about to do N sequential calls, say so and do them one at a time instead.

Never turn a 429 into a wait-and-retry loop; one retry, then a human.

## 4. 412 — precondition failed (does not happen today)

Rationo does **not** answer `412 Precondition Failed`. A losing `If-Match` — i.e. a
`version` that is older than the stored one — comes back as `409 version_conflict`
with `details.current` / `details.your_version` (§2 above). That is the normal case
and needs no special handling.

Two things to know anyway:

- If you ever see `code: "invalid_params"` with `status: 412`, that is **not** a
  schema problem: some proxy or client rejected your `If-Match`. Treat it exactly
  like a version conflict — re-read, show both versions, ask, then re-attempt with
  the fresh `version`. Do not "fix the fields"; nothing is wrong with them.
- A malformed `If-Match` (text instead of a number) is **not** ignored: the API answers
  `400` and the write does not happen at all. Never send a guessed or templated value:
  always take the `version` from the entity you just read.
- `If-Match` only protects recipe and plan writes. Plan **items** have no `version`
  column, so `update_meal_plan_item` / `remove_meal_plan_item` are last-write-wins
  and cannot conflict this way. Read the plan immediately before moving or removing
  an item, and never batch several item changes from one stale read.

## 5. The rest, one line each

| `code` | What you do |
|---|---|
| `invalid_params` | Fix the field named in `details.fields` (`path` + `message`); do not resend unchanged. Valid `meal_slot` values are `breakfast`, `lunch`, `dinner`, `snack_1`, `snack_2` — there is no plain `snack` |
| `unauthorized` | Auth is broken or the token was revoked. Stop, tell the human, do not retry other tools |
| `forbidden` | The token is valid but the entity is not this user's. A logic bug — stop and report it |
| `not_found` | Re-read the list. The entity may have been deleted or never existed. Ask the human before recreating anything |
| `already_exists` | A duplicate. Offer: reuse the existing one, rename yours, or cancel. Note: no endpoint emits this tag today — duplicates are caught by comparing titles yourself |
| `internal_error` | One retry, then tell the human. Do not show the raw body |
| `network_error` | One retry, then tell the human the server was unreachable. Retry with the **same** `idempotencyKey`; if that lands on `409` "already in progress", the first attempt was still running — wait ~30 s and retry again (§2, §6) |

## 6. Retrying safely

- Retry a mutation only with the **same** `idempotencyKey` as the first attempt. A new
  key means "do it again", which is how you end up with two recipes.
- Your first attempt can still be running when you retry. The tool gives up after 10 s;
  the server keeps the key claimed for 30 s. A retry that lands inside that window gets
  the in-flight `409 conflict` ("…already in progress", §2) — that is the lock telling you
  to wait, not a real conflict. Wait for it to clear (~30 s), then retry the same key.
  Never answer it with a new key: that is what creates the duplicate.
- A retry with the same key is *safe*, but you cannot tell from the answer whether it
  was a replay or a fresh write — the replay marker lives in an HTTP header the tool
  does not return. So after any retried mutation, `get_recipe` / `get_meal_plan` and
  confirm the state before telling the human what happened. (The key store lives in
  Redis: if Redis is down the API skips idempotency entirely and a retry *does* write
  again. Re-reading the entity afterwards is what catches that.)
- Only `429` (within the threshold), the in-flight `409` (same key, after the wait) and
  the two transient codes at the bottom of §5 are retryable. Any other 4xx means the
  request is wrong; repeating it makes it worse.

## 7. External search, import and validation

These tools talk to third-party sources and to the nutrition services, so "unavailable" is a normal answer, not a bug you should work around.

| What you see | What it means | What you do |
|---|---|---|
| `search_recipes` returns `[]` | No matches, or the source failed and the API fell back to an empty list | Say no recipes were found/available; do not invent recipes or claim a source is down without evidence |
| `get_external_recipe` → `not_found` (404) | The id is stale or the meal does not exist | Run `search_recipes` again for a fresh id; do not guess another id |
| `extract_recipe_url` → `invalid_params` (400) with "Spoonacular API key not configured" | URL extraction needs a Spoonacular key the server does not have | Tell the user extraction is unavailable; offer search or manual entry |
| `validate_recipe` → `status: "failed"` and `warnings[].type: "no_api_key"` | No USDA/Edamam key is configured on the server | Report that nutrition validation is unavailable; never estimate numbers yourself |
| `validate_recipe` → `status: "partial"` / warnings | Some ingredients could not be matched | Show which warnings came back; treat unmatched items as unknown, not zero |

Limits: recipe search 60/min, validation 30/min, planner 120/min (§3). `search_my_recipes` is a local filter over `list_recipes` — it can miss nothing that `list_recipes` contains, but it does not search external sources. Imported recipes keep `sourceType`/`sourceId`/`sourceUrl`; always show that source to the human.

## 8. When something has already gone wrong

- **Deleted a plan by mistake** → soft delete, restorable in the web UI for 30 days.
  Say so, and say the restore happens in the web UI, not in this conversation (there is
  no restore tool).
- **Deleted a recipe or removed a plan item** → not restorable. Say it plainly, do not
  promise recovery. Offer to re-create the recipe from what is still in the
  conversation, or to put the item back into the cell.
- **Wrote the wrong value** → read, show the current value next to what was intended,
  propose the corrected write with the current `version`, and say what was changed.
- In every case: name what changed, which entity, and what is and is not recoverable.
  An honest "that cannot be undone" costs less than a wrong promise.
