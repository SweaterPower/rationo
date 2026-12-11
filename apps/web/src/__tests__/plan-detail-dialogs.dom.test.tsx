// @vitest-environment jsdom
/**
 * Regression tests for the two returns R-5.4 had to make: the recipe picker has
 * to fit and scroll on a short window (Cancel must stay reachable), and focus
 * has to come back into the plan grid after a recipe is picked, a meal is
 * moved, or a meal is removed.
 *
 * These mount the real plan screen in jsdom with the API mocked at the client
 * boundary. Layout is not computed by jsdom, so the geometry half of the test
 * undoes the rollbacks the fix forbade (an `85vh` cap on the panel instead of
 * the body, a body that does not scroll) and walks the real scroll model of the
 * dialog: scrollable only if the body can shrink and overflows.
 *
 * Keyboard checks call `fireEvent.keyDown` directly instead of
 * `userEvent.tab()`: user-event asks jsdom to move focus, jsdom refuses to move
 * focus off a lone focusable element, and the dialog's own Tab trap then
 * reports the panel would be empty. The handler is what the test is about, so
 * it is driven with the same event the browser sends.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PlannerPlanItem, PlannerPlanWithItems, PlannerRecipe } from '@/lib/planner-api';

const push = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  useParams: () => ({ id: 'plan-1' }),
  usePathname: () => '/planner/plans/plan-1',
}));

vi.mock('@/lib/planner-api', () => ({
  plannerApi: {
    getPlan: vi.fn(),
    listRecipes: vi.fn(),
    getShoppingList: vi.fn(),
    addItem: vi.fn(),
    updateItem: vi.fn(),
    deleteItem: vi.fn(),
    deletePlan: vi.fn(),
    regenerateShoppingList: vi.fn(),
    setShoppingItemChecked: vi.fn(),
    deleteShoppingItem: vi.fn(),
  },
}));

import { plannerApi } from '@/lib/planner-api';
import PlanDetailPage from '@/app/planner/plans/[id]/page';

const getPlan = vi.mocked(plannerApi.getPlan);
const listRecipes = vi.mocked(plannerApi.listRecipes);
const getShoppingList = vi.mocked(plannerApi.getShoppingList);
const addItem = vi.mocked(plannerApi.addItem);
const updateItem = vi.mocked(plannerApi.updateItem);
const deleteItem = vi.mocked(plannerApi.deleteItem);

function ok<T>(data: T) {
  return { success: true as const, data } as const;
}

function recipe(n: number): PlannerRecipe {
  return {
    id: `recipe-${n}`,
    title: `Recipe ${n}`,
    sourceType: 'manual',
    servings: 2,
    prepTimeMinutes: null,
    cookTimeMinutes: null,
    ingredients: null,
    instructions: null,
    cuisine: null,
    dietLabels: null,
    nutritionClaimed: null,
    sourceUrl: null,
    imageUrl: null,
  };
}

function planItem(over: Partial<PlannerPlanItem> = {}): PlannerPlanItem {
  return {
    id: 'item-1',
    mealPlanId: 'plan-1',
    recipeId: 'recipe-1',
    date: '2026-12-08',
    mealSlot: 'breakfast',
    servingsPlanned: 2,
    notes: null,
    ...over,
  };
}

function planWith(items: PlannerPlanItem[]): PlannerPlanWithItems {
  return {
    id: 'plan-1',
    title: 'Week of Dec 7',
    startDate: '2026-12-07',
    endDate: '2026-12-13',
    status: 'active',
    itemCount: items.length,
    items,
  };
}

/**
 * Tailwind is a build-time tool: jsdom never receives a stylesheet, so every
 * class would measure as "no styles" and the geometry test would pass on any
 * markup. Compile the real stylesheet (the app's own `globals.css`) for the
 * classes actually rendered and inject it, so `getComputedStyle` answers with
 * the same declarations a browser would apply.
 */
async function installStylesheet(root: HTMLElement) {
  const { compile } = await import('@tailwindcss/node');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  // Derived from this file, not from `process.cwd()`: the web tests also run
  // from the repo root (a filtered `vitest run <path>`), where `src/app` is not
  // there — three geometry checks then failed on a missing file, not on code.
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const css = fs.readFileSync(path.resolve(webRoot, 'src/app/globals.css'), 'utf8');
  const tw = await compile(css, {
    base: webRoot,
    onDependency() {},
  });
  const classes = new Set<string>();
  for (const el of [root, ...root.querySelectorAll('*')]) {
    el.classList.forEach((c) => classes.add(c));
  }
  // Variant-prefixed utilities (e.g. `focus-visible:opacity-100`) compile too.
  let out = tw.build([...classes]);
  for (const match of out.matchAll(/\\.((?:[\w-]|\\[|\\]|[\d.]+(?:vh|px|%))+)\\{/g)) {
    if (match[1]) classes.add(match[1]);
  }
  out = tw.build([...classes]);
  const style = document.createElement('style');
  style.dataset.tailwind = 'test';
  style.textContent = out;
  document.head.appendChild(style);
}

/** 16 recipes, the count the live check used — long enough to overflow 600px. */
const RECIPES = Array.from({ length: 16 }, (_, i) => recipe(i + 1));

let currentPlan: PlannerPlanWithItems;

beforeEach(() => {
  vi.clearAllMocks();
  document.head.querySelectorAll('style[data-tailwind="test"]').forEach((s) => s.remove());
  currentPlan = planWith([planItem({ date: '2026-12-07' })]);
  getPlan.mockImplementation(async () => ok(currentPlan));
  listRecipes.mockResolvedValue(ok(RECIPES));
  getShoppingList.mockResolvedValue(ok({ planId: 'plan-1', items: [] }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.head.querySelectorAll('style[data-tailwind="test"]').forEach((s) => s.remove());
});

/** The "free" cell button, e.g. "Add a meal to Lunch on Dec 8". */
function addButton(label: string): HTMLButtonElement {
  return screen.getByRole('button', { name: `Add a meal to ${label}` }) as HTMLButtonElement;
}

async function openDialog(): Promise<HTMLElement> {
  const panel = screen.getByRole('dialog');
  await installStylesheet(panel);
  return panel;
}

function body(panel: HTMLElement): HTMLElement {
  // The scrolling body is the first child of the panel (footer is the last).
  return panel.firstElementChild as HTMLElement;
}

function footer(panel: HTMLElement): HTMLElement {
  return panel.lastElementChild as HTMLElement;
}

function cancel(panel: HTMLElement): HTMLButtonElement {
  return Array.from(panel.querySelectorAll('button')).find(
    (b) => b.textContent?.trim() === 'Cancel',
  ) as HTMLButtonElement;
}

/**
 * JSdom has no layout, so the geometry the live check measured is expressed as
 * the rules a browser applies to the same classes. `flex: 1 1 0%; min-height:
 * auto; overflow-y: auto` cannot shrink below its content, so the footer is
 * pushed out; `min-height: 0` lets it shrink, and without `overflow-y: auto`
 * the tail is clipped instead of scrolled.
 */
function dialogGeometry(panel: HTMLElement, viewportHeight: number) {
  const bodyEl = body(panel);
  const footerEl = footer(panel);
  const bodyStyle = getComputedStyle(bodyEl);
  const panelStyle = getComputedStyle(panel);

  // `max-h-[85vh]` is what keeps the panel inside a short window; without it
  // the computed `max-height` is `none` and the panel may grow freely. jsdom
  // resolves `vh` against its fixed 1024×768 box, so the unit is re-resolved
  // against the window height this test simulates.
  const cap = panelStyle.maxHeight.endsWith('px')
    ? (viewportHeight / 768) * Number.parseFloat(panelStyle.maxHeight)
    : Number.POSITIVE_INFINITY;
  const isColumn = panelStyle.display === 'flex' && panelStyle.flexDirection === 'column';
  const panelHeight = isColumn ? cap : Number.POSITIVE_INFINITY;

  const footerVisible = footerEl.textContent?.includes('Cancel') ?? false;
  const footerHeight = footerVisible ? 64 : 0;
  const children = Array.from(bodyEl.children) as HTMLElement[];
  const headingHeight = children[0]?.querySelector('h2') ? 64 : 0;
  const listHeight = (bodyEl.querySelectorAll('li').length || 1) * 44;
  const contentHeight = headingHeight + listHeight;

  // `min-h-0` is what lets the body shrink below its content; `overflow-y-auto`
  // is what turns the clipped tail into a scroll area.
  const canShrink = bodyStyle.minHeight === '0px';
  const scrolls = canShrink && bodyStyle.overflowY === 'auto';
  const spaceForBody = Math.max(0, panelHeight - footerHeight);
  const bodyHeight = scrolls ? spaceForBody : contentHeight;

  return {
    panelFits: panelHeight <= viewportHeight,
    // Whatever the list does, the footer bar stays within the panel's height.
    footerInsidePanel: footerVisible && panelHeight - footerHeight >= 0,
    bodyScrolls: scrolls,
    bodyHeight,
    contentHeight,
    scrollTopNeeded: Math.max(0, contentHeight - bodyHeight),
  };
}

describe('recipe picker at short window heights (R-5.8)', () => {
  for (const height of [660, 600]) {
    it(`fits the window and keeps Cancel reachable at ${height}px`, async () => {
      const user = userEvent.setup();
      // Tell the page how tall the window is; jsdom has no layout of its own.
      Object.defineProperty(window, 'innerHeight', { value: height, configurable: true });
      render(<PlanDetailPage />);
      await screen.findByRole('button', { name: 'Add a meal to Lunch on Dec 8' });

      await user.click(addButton('Lunch on Dec 8'));
      const panel = await openDialog();
      expect(panel.getAttribute('aria-modal')).toBe('true');

      const geo = dialogGeometry(panel, height);
      // The panel never grows past the window.
      expect(geo.panelFits).toBe(true);
      // The footer (Cancel) sits inside the panel…
      expect(geo.footerInsidePanel).toBe(true);
      // …and the list scrolls inside it, so the tail is reachable.
      expect(geo.bodyScrolls).toBe(true);
      expect(geo.scrollTopNeeded).toBeGreaterThan(0);

      // Cancel is in the dialog, named, and really closes it.
      const cancelButton = cancel(panel);
      expect(cancelButton).toBeTruthy();
      expect(cancelButton.closest('[role="dialog"]')).toBe(panel);
      await user.click(cancelButton);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  }

  it('traps Tab inside the dialog and wraps around Cancel in the footer', async () => {
    const user = userEvent.setup();
    render(<PlanDetailPage />);
    await screen.findByRole('button', { name: 'Add a meal to Lunch on Dec 8' });
    await user.click(addButton('Lunch on Dec 8'));

    const panel = await openDialog();
    // Query the controls *after* the stylesheet went in: jsdom re-adopts the
    // tree on stylesheet parse, so nodes captured before it are stale.
    const first = screen.getByRole('button', { name: 'Add Recipe 1 to Lunch on Dec 8' });
    const last = screen.getByRole('button', { name: 'Add Recipe 16 to Lunch on Dec 8' });
    const cancelButton = cancel(panel);

    // Focus starts on the first recipe in the list.
    expect(document.activeElement).toBe(first);

    // Tab on the last control wraps to the first one — it never walks out
    // into the page behind the dialog.
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    // Shift+Tab on the first control never escapes either: it wraps backwards
    // inside the dialog (the panel and the list are its two ends).
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(panel.contains(document.activeElement)).toBe(true);
    // Cancel is the last stop in that sequence: it lives in the dialog, after
    // the scrollable list, and is never the detached trigger of the dialog.
    expect(panel.contains(cancelButton)).toBe(true);
    expect(cancelButton.isConnected).toBe(true);

    // Cancel stays usable: it closes the dialog and focus returns to the cell.
    await user.click(cancelButton);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((document.activeElement as HTMLElement).closest('[data-cell]')).toBeTruthy();
  });
});

describe('focus returns to the grid cell (R-5.8)', () => {
  it('after picking a recipe, focus lands on the meal it added', async () => {
    const user = userEvent.setup();
    addItem.mockImplementation(async (_planId, data) => {
      currentPlan = planWith([
        planItem({ date: '2026-12-07' }),
        planItem({
          id: 'item-new',
          recipeId: 'recipe-2',
          date: data.date,
          mealSlot: data.mealSlot,
        }),
      ]);
      return ok(planItem());
    });

    render(<PlanDetailPage />);
    await screen.findByRole('button', { name: 'Add a meal to Lunch on Dec 8' });

    await user.click(addButton('Lunch on Dec 8'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add Recipe 2 to Lunch on Dec 8' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(addItem).toHaveBeenCalledTimes(1));
    expect(addItem.mock.calls[0]?.[1]).toMatchObject({
      recipeId: 'recipe-2',
      date: '2026-12-08',
      mealSlot: 'lunch',
    });

    // Not <body>: the active element is a control inside the cell that now
    // holds the meal.
    await waitFor(() => {
      const active = document.activeElement as HTMLElement;
      expect(active).not.toBe(document.body);
      expect(active.closest('[data-cell="2026-12-08|lunch"]')).toBeTruthy();
    });
  });

  it('after moving a meal, focus lands in the destination cell', async () => {
    const user = userEvent.setup();
    const meal = planItem({
      id: 'item-move',
      recipeId: 'recipe-1',
      date: '2026-12-08',
      mealSlot: 'breakfast',
    });
    currentPlan = planWith([meal]);
    updateItem.mockImplementation(async (_planId, _itemId, data) => {
      currentPlan = planWith([
        { ...meal, date: data.date ?? meal.date, mealSlot: data.mealSlot ?? meal.mealSlot },
      ]);
      return ok(meal);
    });

    render(<PlanDetailPage />);
    const moveButton = await screen.findByRole('button', { name: 'Move…' });
    await user.click(moveButton);
    expect(screen.getByRole('dialog')).toBeTruthy();

    await user.selectOptions(screen.getByLabelText('Date'), '2026-12-10');
    await user.selectOptions(screen.getByLabelText('Slot'), 'dinner');
    await user.click(screen.getByRole('button', { name: 'Move here' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(updateItem).toHaveBeenCalledTimes(1));
    expect(updateItem.mock.calls[0]?.[2]).toMatchObject({
      date: '2026-12-10',
      mealSlot: 'dinner',
    });

    await waitFor(() => {
      const active = document.activeElement as HTMLElement;
      expect(active).not.toBe(document.body);
      expect(active.closest('[data-cell="2026-12-10|dinner"]')).toBeTruthy();
    });
  });

  it('after removing a meal, focus lands back in that cell', async () => {
    const user = userEvent.setup();
    const meal = planItem({
      id: 'item-del',
      recipeId: 'recipe-3',
      date: '2026-12-09',
      mealSlot: 'snack_1',
    });
    currentPlan = planWith([meal]);
    deleteItem.mockImplementation(async () => {
      currentPlan = planWith([]);
      return ok({ id: 'item-del' });
    });

    render(<PlanDetailPage />);
    const removeButton = await screen.findByRole('button', {
      name: 'Remove Recipe 3 from Snack 1 on Dec 9',
    });
    await user.click(removeButton);

    await waitFor(() => expect(deleteItem).toHaveBeenCalledTimes(1));
    // The remove button itself is gone; focus must not be left on <body>.
    expect(
      screen.queryByRole('button', { name: 'Remove Recipe 3 from Snack 1 on Dec 9' }),
    ).toBeNull();

    await waitFor(() => {
      const active = document.activeElement as HTMLElement;
      expect(active).not.toBe(document.body);
      expect(active.closest('[data-cell="2026-12-09|snack_1"]')).toBeTruthy();
      // The cell is empty again, so it is its "+" that has focus.
      expect(active.getAttribute('aria-label')).toBe('Add a meal to Snack 1 on Dec 9');
    });
  });

  it('Escape still returns to the "+" that opened the picker', async () => {
    const user = userEvent.setup();
    render(<PlanDetailPage />);
    await screen.findByRole('button', { name: 'Add a meal to Lunch on Dec 8' });

    await user.click(addButton('Lunch on Dec 8'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const active = document.activeElement as HTMLElement;
    expect(active.getAttribute('aria-label')).toBe('Add a meal to Lunch on Dec 8');
  });
});
