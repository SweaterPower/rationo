# Accessibility audit — web app

Scope: `/planner`, `/planner/plans/[id]`, `/planner/recipes`, `/planner/deleted`,
`/profile`, plus the shared shell, the auth placeholder pages and the feedback
components. Reviewed against WCAG 2.2 AA. Everything under **Fixed** is in this
commit; **Left as is** records what was checked and deliberately not changed.

Checked by: reading the markup, computing every text/background pair instead of
eyeballing it, and then driving the real app in headless Chrome — tab order,
keyboard operation of the grid, dialogs and tabs, and the accessibility tree
(19 live checks).

## What was wrong

The screens were usable with a mouse and hostile to everything else. The worst
offenders were controls that only existed on hover (`opacity-0 group-hover:…`):
a keyboard user could tab to them and see nothing, and a touch user could not
reach them at all. On the plan grid the per-meal buttons lived inside a
mouse-only `group`, so servings, "move" and "remove" were effectively invisible
unless a pointer was over the cell.

## Fixed

### Names for icon-only controls

| Where | Before | Now |
|-------|--------|-----|
| Plan grid, servings `−` / `+` | `aria-label="Fewer servings"` on every cell — 35 identical names | `Fewer servings of <recipe> (Breakfast on Dec 8)` |
| Plan grid, remove meal `✕` | "Remove meal", no context | `Remove <recipe> from <slot> on <date>` |
| Plan grid, "move…" | none, and hidden behind hover | real button, `Move…`, focusable |
| Shopping list, remove `✕` | label without category context | `Remove <item> from the shopping list` |
| Planner cards, Delete | no name on the action itself | `Delete <plan title> (moves it to Recently deleted)` |
| Recipes cards, Edit/Delete | same name on every card | `Edit <recipe>` / `Delete <recipe>` |
| Recently deleted, Restore | "Restore" ×17 | `Restore <plan title>` |
| Sidebar / profile emoji, `+`/`−`/`✕`/`×` glyphs | announced as text | `aria-hidden="true"`, the label carries the meaning |

### Keyboard reachability

- Hover-only controls now also appear on `:focus-visible` (planner Delete,
  shopping remove, meal remove). The plan grid no longer hides "Move…" and
  "✕" behind the `group` hover — they are always there, so Tab finds them.
- Icon hit areas on the grid went from 20×20 to 28×28 px (WCAG 2.2 target size),
  and the grid buttons have a 2 px focus ring with a tighter offset so the
  focused cell is easy to follow across 35 cells.
- A **skip link** is the first tab stop on every planner screen; it jumps to
  `<main id="main-content">`. The sidebar is two labelled `<nav>` landmarks
  ("Main", "Account") and the active item is marked `aria-current="page"`.
- Visible focus everywhere: one global `:focus-visible` rule (2 px primary
  outline, 2 px offset) instead of relying on the browser default, which was
  invisible on the bordered inputs and white-on-white sidebar.
- `prefers-reduced-motion` now turns off the pulse/transition animations.

### Dialogs (recipe picker, "move meal")

Both were clickable `<div>`s: no role, no name, Escape did nothing, focus stayed
on the page behind, and Tab walked out of them. New `components/ui/Modal.tsx`:

- `role="dialog"`, `aria-modal="true"`, `aria-labelledby` pointing at the real
  heading; the picker heading is now `<h2 id="picker-title">`, so the page has a
  sane heading order.
- Focus moves inside on open, Tab/Shift+Tab are trapped, Escape and the backdrop
  close it.
- The panel is capped at 85vh and its body always scrolls inside that cap
  (`min-h-0 overflow-y-auto`; there is no opt-in flag any more). Capping the
  panel while only long lists opted into scrolling pushed the tail of the list
  and the footer bar past the panel edge, where nothing could scroll them back:
  the page behind the dialog does not scroll, so those buttons could be tabbed
  to but never seen. Checked at 720 / 660 / 600 px window height — the panel
  stays inside the window, the Cancel button is inside the panel, and the last
  of 16 recipes is reachable by scrolling the list.
- Focus comes back to a *live* control. The trigger (a recipe row, a Move…
  button) is part of the markup the dialog replaces, so it can be detached by
  the time the dialog closes; focusing a detached node silently drops focus to
  `<body>`. `Modal` now skips detached triggers (`isConnected`), and the plan
  screen — which knows what replaced the trigger — moves focus to the grid cell
  that now holds the meal (`data-cell`, then the meal's own controls). Checked
  by keyboard: pick a recipe with Enter, move a meal, remove a meal — focus
  lands in that cell each time; Escape still returns to the "+" that opened the
  picker.
- This also uncovered a separate bug in the move dialog, now fixed: "Move here"
  compared the target slot with the copy of the meal the dialog had already
  edited, so the check "did anything change" was comparing the target with
  itself and every move was a silent no-op. It now compares against the meal's
  saved position.

### Plan detail structure

- The week grid is now a real `<table>` with a `<caption class="sr-only">` and
  `scope="col"` / `scope="row"` headers, so a screen reader announces
  "Breakfast, Dec 8" instead of a flat run of buttons.
- The Plan / Shopping switch was two buttons with no semantics. It is now
  `role="tablist"` + `role="tab"` + `role="tabpanel"`, with `aria-selected`,
  `aria-controls`, roving tabindex and Left/Right arrow keys.
- The help text promised "hover a planned meal" — it now says the controls are
  buttons reachable with Tab.

### Profile form

- Section titles were `<label>`s with no `for`, floating over groups of buttons;
  they are now `<fieldset>` + `<legend>` (dietary, cuisines, macros) or `<h2>`
  with `aria-labelledby` (allergies, dislikes).
- Toggle chips expose `aria-pressed` — colour alone no longer carries "selected".
- Text inputs and selects got `id` + `htmlFor`; the two "add a chip" inputs got
  `sr-only` labels instead of relying on placeholder text.
- Save result is announced through `aria-live="polite"` (success) and
  `role="alert"` (failure), and the save error is cleared when retrying.

### Contrast

Measured, not guessed (relative luminance, WCAG formula):

| Pair | Ratio | AA |
|------|-------|----|
| foreground `#171717` on white | 17.9 | pass |
| muted `#6b7280` on white / on `#f9fafb` | 4.83 / 4.63 | pass |
| white on primary `#2563eb` | 5.17 | pass |
| white on primary-hover `#1d4ed8` | 6.70 | pass |
| primary `#2563eb` on muted sidebar | 4.95 | pass |
| **error `#dc2626` on red-50 `#fef2f2`** | **4.41** | **fail** → fixed |

The brand red is fine as a border and on white, but 4.41 is below 4.5 for text
on the tinted error panel. Added `--error-text: #b91c1c` (5.91 on `#fef2f2`,
6.47 on white) and switched every place that used the red for *text* — inline
error titles, card Delete links, the destructive buttons — while keeping
`--error` for borders and the remove glyph. The auth placeholder's
`text-red-600` (3.9 on white) became `text-red-700`.

### Auth placeholder pages

Labels were visually adjacent but not associated. Email/name/password now have
`id` + `htmlFor` and `autocomplete`, and the sign-in error is `role="alert"`.

## Left as is (checked, no change)

- **Table layout, no focus trap on page level.** Nothing else needed it.
- **Yellow dislike chips** (`#ca8a04`-ish on `#fefce8`): `yellow-700` measures
  4.76, passes for the small text used.
- **SR-only skeleton loaders** already announce once via `role="status"` +
  `aria-busy` from R-5.3; untouched.
- **Brand red on white** stays as an icon/border colour (4.83); only body text
  needed the darker token.
- **Density of the grid.** 35 focus stops is a lot, but the alternative
  (a roving-tabindex grid with arrow keys) changes how the screen is operated;
  out of scope for an audit pass and worth its own task if it turns out to be
  painful in real use.

## How this is kept from regressing

Since R-5.9 the checks that can be made on a real render **are** made on a real
render: the pages and the feedback components are mounted in jsdom with the API
mocked at the client boundary, and the assertions are about what the screen
exposes (roles, names, focus, state), not about how the source spells it. A
rename or a re-layout no longer turns a test red; removing a name, a retry or a
real dialog still does.

### Covered by tests

| What | Where | Checks |
|------|-------|--------|
| Loading | `ui-states.dom.test.tsx` | each of the four skeletons is one `role="status"` region with `aria-busy`, exactly one `sr-only` sentence, and no readable filler boxes |
| Failed load | `ui-states.dom.test.tsx`, `planner-page.test.tsx` | human headline, raw client wording never on screen, a failed load is not also "empty", **Try again** repeats the request and recovers |
| Failed action | `ui-states.dom.test.tsx` | inline alert with a separate **Dismiss** that clears the banner but not the data |
| Empty states | `ui-states.dom.test.tsx` | title + action on planner, recipes and recently deleted; the planner action really focuses the title field, the recipes action really opens the form |
| Names of icon-only controls | `ui-states.dom.test.tsx` | every button/link on the mounted lists and grid has a non-empty accessible name; Delete/Restore/Edit carry the item name; grid serving/remove/add buttons carry the meal and the cell (`Breakfast on Dec 14`); glyphs are `aria-hidden` |
| Dialog | `plan-detail-dialogs.dom.test.tsx`, `ui-states.dom.test.tsx` | `role="dialog"` + `aria-modal` + named by its heading, focus starts inside, Tab trapped, Escape closes, height fits at 600/660 px, focus returns to the grid cell after pick/move/remove |
| Tabs and table | `ui-states.dom.test.tsx` | one selected tab, roving tabindex, `aria-controls`/`aria-labelledby`, ArrowRight switches panel; the week grid is a `table` with column/row headers and a name |
| Profile form | `profile-form.dom.test.tsx` | every number field and the meals dropdown are found **by their label**, chip groups are named `group`s, add-a-chip inputs have names, chips toggle `aria-pressed`, save is announced (polite on success, alert on failure) |
| Skip link | `shell-nav.dom.test.tsx` | the skip link is the first focusable element on the rendered shell, is hidden until focused (`sr-only` + `focus:not-sr-only`), and `#main-content` is the real `<main>` |
| Current page | `shell-nav.dom.test.tsx` | `aria-current="page"` is on exactly the matching sidebar link for `/planner`, `/planner/plans/…` and `/planner/recipes`; on `/profile` the account link is the current one — but only where the shell is mounted, which today it is not (see the gap below) |
| Hover-revealed controls | `shell-nav.dom.test.tsx` | a control hidden until hover on the planner cards keeps its `focus-visible:opacity-*` twin, so Tab reaches it and it becomes visible |
| Contrast | `a11y.test.ts` | the table above recomputed from `globals.css` |
| Global CSS | `a11y.test.ts` | `:focus-visible` outline, `prefers-reduced-motion` |

The old source-text guards are gone, each replaced by a mounted check or
dropped only where a DOM cannot show the thing: `a11y.test.ts`'s name, dialog,
tab, form and hover/skip-link/`aria-current` checks now live in
`ui-states.dom.test.tsx`, `shell-nav.dom.test.tsx`,
`profile-form.dom.test.tsx` and `plan-detail-dialogs.dom.test.tsx`; the string
checks on the loading/error/empty states in `ui-states.test.ts` are covered by
`ui-states.dom.test.tsx`, and what remains there is only the Next.js route
boundary (`app/loading.tsx`, `app/error.tsx`), which has no React tree to mount.
What remains in `a11y.test.ts` is only what a DOM cannot show in jsdom: the
colour tokens and the two global CSS rules. `planner-page.test.tsx` and
`plan-detail-dialogs.dom.test.tsx` keep their R-5.7 / R-5.8 checks.

Verified that the new tests go red on a real regression, not just green on the
current code: without `aria-busy` 4 checks fail, leaking the raw error string 2,
an unnamed Delete 2, `onRetry` dropped 1, an unlinked profile label 3; removing
the skip link target 1, the sidebar or account `aria-current` 2 and 1, the
planner-card `focus-visible` twin 1. Checked
live too, not only in jsdom: in headless Chrome at 1280×800 and 660×600 the
planner cards' Delete is named `Delete <plan> (moves it to Recently deleted)`
with no unnamed controls on the page, the profile fields answer to their labels
and "Profile saved" lands in the live region, the picker is a named modal
dialog 510 px tall in a 600 px window with Cancel inside and focus inside, Esc
closes it, and the tab strip moves with a real ArrowLeft (selected tab, focus
and panel all follow).

### Still needs a person

These cannot fail a gate honestly (a layout number, a screen reader, a
browser's own behaviour), so they stay a checklist for a manual pass — re-run
after any change to the shell, the grid or the dialogs:

- **Visual focus ring on page load.** The planner card's Delete is invisible
  until hovered or focused, by design; on a fresh load Chrome can already have
  it focused while it still measures `opacity: 0` — real keyboard events then
  make it appear (checked live). Whether that first frame is confusing is a
  judgement, not a number.
- **Visual focus ring through the grid.** 35+ tab stops; whether the ring is
  easy to follow across cells is a judgement, not a number.
- **Real screen reader pass.** VoiceOver/NVDA on the plan grid, the picker and
the profile form — phrase order and verbosity; jsdom only proves the names exist.
- **200 % zoom and 320 px width.** Table and sidebar reflow; no test renders
  with real layout.
- **Touch targets and hover-only affordances.** The planner-card Delete pair
  is pinned by a test; the plan grid's `✕`, the recipe and the shopping rows
  were fixed and are still checked by a manual tab-through, because the grid
  only renders those controls once a meal is planned and the empty-state render
  proves nothing.
- **Colour vision.** The `aria-pressed`/`aria-selected` states no longer rely on
  colour alone, but the contrast between muted and error text is still a visual
  call.
- **Native date pickers.** Their focus ring is the browser's, not ours.
- **Motion.** `prefers-reduced-motion` is in the CSS; that the animation is
  actually pleasant without it is a look-and-feel check.

Earlier live checks (headless Chrome, 720 / 660 / 600 px, 19 + 14 assertions)
are recorded above and stay valid as a one-off, not as a gate.

### Known gaps (not regressions, worth a task)

- **`/profile` has no shell.** There is no `app/profile/layout.tsx`, and the
  profile page renders its own `<div>` wrapper, so the sidebar, the **skip
  link** and the account `aria-current` are simply absent on that page — found
  while checking this task live in the browser (`nav[aria-label]` count 0,
  no `a[href="#main-content"]`). The planner shell itself is correct; mounting
  it on `/profile` (or giving the profile its own) changes how the page is
  laid out, so it is a small separate task, recorded in the backlog, not a
  side effect of an audit-test cleanup.
- The dialog focus trap is a manual `querySelectorAll`, so a control rendered
  through a portal would fall out of it; the trap also listens on `document`,
  so two open dialogs would both close on one Escape.
- The week grid is still 35+ sequential tab stops; roving tabindex with arrow
  keys would be kinder but changes how the screen is operated.
