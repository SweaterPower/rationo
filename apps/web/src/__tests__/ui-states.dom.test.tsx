// @vitest-environment jsdom
/**
 * R-5.9. Real-render replacements for the source-text guards that used to live
 * in `ui-states.test.ts` and `a11y.test.ts`. Same promises, now checked on
 * mounted screens instead of on strings: a rename or a reflow no longer breaks
 * them, a removed attribute or a dropped retry still does.
 *
 *  - skeletons are decorative and announced once, not once per box
 *  - a failed load shows a human sentence and "Try again" repeats the request
 *  - an empty list explains itself and its button does something
 *  - every control has a name in the accessibility tree
 *  - the dialog / tab strip / week table behave as the ARIA patterns say
 *
 * Deliberately not here: contrast (computed from `globals.css`) and the global
 * `:focus-visible` / `prefers-reduced-motion` rules. Those are CSS, not DOM, and
 * stay in `a11y.test.ts` — see `docs/a11y-audit.md`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PlannerPlan, PlannerRecipe } from '@/lib/planner-api';

const push = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  useParams: () => ({ id: 'plan-1' }),
  usePathname: () => '/planner',
}));

vi.mock('@/lib/planner-api', () => ({
  plannerApi: {
    listPlans: vi.fn(),
    createPlan: vi.fn(),
    deletePlan: vi.fn(),
    listDeletedPlans: vi.fn(),
    restorePlan: vi.fn(),
    listRecipes: vi.fn(),
    createRecipe: vi.fn(),
    updateRecipe: vi.fn(),
    deleteRecipe: vi.fn(),
    getPlan: vi.fn(),
    getShoppingList: vi.fn(),
    addItem: vi.fn(),
    updateItem: vi.fn(),
    deleteItem: vi.fn(),
    regenerateShoppingList: vi.fn(),
    setShoppingItemChecked: vi.fn(),
    deleteShoppingItem: vi.fn(),
  },
}));

import { plannerApi } from '@/lib/planner-api';
import { ErrorState } from '@/components/feedback/ErrorState';
import { EmptyState } from '@/components/feedback/EmptyState';
import {
  PlansSkeleton,
  RecipesSkeleton,
  DeletedPlansSkeleton,
  PlanDetailSkeleton,
} from '@/components/feedback/Skeleton';
import PlannerPage from '@/app/planner/page';
import DeletedPlansPage from '@/app/planner/deleted/page';
import RecipesPage from '@/app/planner/recipes/page';
import PlanDetailPage from '@/app/planner/plans/[id]/page';

const listPlans = vi.mocked(plannerApi.listPlans);
const deletePlan = vi.mocked(plannerApi.deletePlan);
const listDeletedPlans = vi.mocked(plannerApi.listDeletedPlans);
const listRecipes = vi.mocked(plannerApi.listRecipes);
const getPlan = vi.mocked(plannerApi.getPlan);
const getShoppingList = vi.mocked(plannerApi.getShoppingList);

function ok<T>(data: T) {
  return { success: true as const, data } as const;
}

function plan(over: Partial<PlannerPlan> = {}): PlannerPlan {
  return {
    id: 'plan-1',
    title: 'Week of Dec 14',
    startDate: '2026-12-14',
    endDate: '2026-12-20',
    status: 'active',
    itemCount: 3,
    ...over,
  } as PlannerPlan;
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

beforeEach(() => {
  vi.clearAllMocks();
  listPlans.mockResolvedValue(ok([plan()]) as never);
  listDeletedPlans.mockResolvedValue(ok([]) as never);
  listRecipes.mockResolvedValue(ok([recipe(1)]) as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Skeletons
// ---------------------------------------------------------------------------

describe('R-5.9 — skeletons announce once and stay out of the way', () => {
  const SKELETONS = [
    ['plans', PlansSkeleton, 'Loading your meal plans'],
    ['recipes', RecipesSkeleton, 'Loading your recipes'],
    ['deleted plans', DeletedPlansSkeleton, 'Loading recently deleted plans'],
    ['plan detail', PlanDetailSkeleton, 'Loading this meal plan'],
  ] as const;

  it.each(SKELETONS)('%s: one status region, no leaked boxes', (_name, Skeleton, label) => {
    render(<Skeleton />);

    // A single polite, busy announcement…
    const region = screen.getByRole('status');
    expect(region).toHaveAttribute('aria-busy', 'true');
    expect(region).toHaveAttribute('aria-live', 'polite');
    // …whose only text is the loading sentence, hidden visually.
    const sentence = within(region).getByText(label, { exact: false });
    expect(sentence).toHaveClass('sr-only');
    // …and the pulse boxes themselves are not described.
    for (const box of region.querySelectorAll('[aria-hidden="true"]')) {
      expect(box.textContent).toBe('');
    }
    expect(region.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    expect(region.textContent).toBe(sentence.textContent);
  });
});

// ---------------------------------------------------------------------------
// Error + retry
// ---------------------------------------------------------------------------

describe('R-5.9 — ErrorState retries and dismisses', () => {
  it('shows the human sentence, calls onRetry, and never leaks raw client wording', async () => {
    const onRetry = vi.fn();
    render(
      <ErrorState
        title="We couldn't load your plans"
        error="Network error: Failed to fetch"
        onRetry={onRetry}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(within(alert).getByText("We couldn't load your plans")).toBeTruthy();
    expect(alert).not.toHaveTextContent(/Network error|Failed to fetch/i);

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('Dismiss is a separate control, and Try again disappears when nothing can be retried', async () => {
    const onDismiss = vi.fn();
    render(
      <ErrorState variant="inline" title="That didn't work" error="boom" onDismiss={onDismiss} />,
    );

    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('R-5.9 — a failed load is its own state and recovers on retry', () => {
  it('planner: error first, retry loads the real list', async () => {
    listPlans.mockResolvedValueOnce({ success: false, error: 'API returned HTTP 502' } as never);
    listPlans.mockResolvedValueOnce(ok([plan()]) as never);

    render(<PlannerPage />);

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText("We couldn't load your meal plans")).toBeTruthy();
    expect(alert).not.toHaveTextContent(/HTTP 502/);
    // A failed load must not also look like an empty account.
    expect(screen.queryByText('No meal plans yet')).toBeNull();

    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Week of Dec 14' })).toBeTruthy();
    expect(listPlans).toHaveBeenCalledTimes(2);
  });

  it('a failed action shows an inline banner with Dismiss; the list stays', async () => {
    deletePlan.mockResolvedValueOnce({ success: false, error: 'Failed to delete plan' } as never);
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<PlannerPage />);
    await screen.findByRole('heading', { name: 'Week of Dec 14' });

    await userEvent.click(screen.getByRole('button', { name: /Delete Week of Dec 14/ }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText("That didn't work")).toBeTruthy();
    await userEvent.click(within(alert).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getByRole('heading', { name: 'Week of Dec 14' })).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Empty states
// ---------------------------------------------------------------------------

describe('R-5.9 — empty states explain and act', () => {
  it('planner: title, action, and the action focuses the field it asks for', async () => {
    listPlans.mockResolvedValue(ok([]) as never);
    render(<PlannerPage />);

    expect(await screen.findByText('No meal plans yet')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Create your first plan' }));
    expect(screen.getByPlaceholderText('Week of…')).toHaveFocus();
  });

  it('recipes: title, action, and the action opens the new-recipe form', async () => {
    listRecipes.mockResolvedValue(ok([]) as never);
    render(<RecipesPage />);

    expect(await screen.findByText('Your recipe library is empty')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '+ Add your first recipe' }));
    expect(screen.getByRole('heading', { name: 'New recipe' })).toBeTruthy();
  });

  it('recently deleted: title and a link back to the plans', async () => {
    listDeletedPlans.mockResolvedValue(ok([]) as never);
    render(<DeletedPlansPage />);

    expect(await screen.findByText('Nothing deleted')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to my plans' })).toHaveAttribute(
      'href',
      '/planner',
    );
  });
});

describe('R-5.9 — EmptyState itself', () => {
  it('renders a button action, a link action, and a hidden icon', async () => {
    const onClick = vi.fn();
    const { unmount } = render(
      <EmptyState
        icon="🍽"
        title="Nothing here"
        description="Add something"
        action={{ label: 'Do it', onClick }}
      />,
    );
    expect(screen.getByText('🍽').closest('[aria-hidden="true"]')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Do it' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    unmount();

    render(<EmptyState title="Gone" action={{ label: 'Go back', href: '/planner' }} />);
    expect(screen.getByRole('link', { name: 'Go back' })).toHaveAttribute('href', '/planner');
  });
});

// ---------------------------------------------------------------------------
// Names of icon-only controls
// ---------------------------------------------------------------------------

/** Controls that would be announced as an empty name. */
function unnamedControls(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('button, a[href], [role="button"]'))
    .filter((el) => el.closest('[aria-hidden="true"]') === null)
    .filter((el) => {
      const label = el.getAttribute('aria-label') ?? el.textContent ?? '';
      return label.trim().length === 0;
    })
    .map((el) => el.outerHTML.slice(0, 80));
}

describe('R-5.9 — every control has a name in the accessibility tree', () => {
  it('planner cards: Delete carries the plan name', async () => {
    render(<PlannerPage />);
    await screen.findByRole('heading', { name: 'Week of Dec 14' });
    const del = screen.getByRole('button', {
      name: 'Delete Week of Dec 14 (moves it to Recently deleted)',
    });
    // The visible word is just "Delete"; the name comes from aria-label.
    expect(del).toHaveTextContent('Delete');
    expect(unnamedControls()).toEqual([]);
  });

  it('recipes cards: each Edit/Delete is named with its own recipe', async () => {
    listRecipes.mockResolvedValue(ok([recipe(1), recipe(2)]) as never);
    render(<RecipesPage />);
    await screen.findByText('Recipe 1');
    expect(screen.getByRole('button', { name: 'Edit Recipe 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete Recipe 2' })).toBeTruthy();
    expect(unnamedControls()).toEqual([]);
  });

  it('recently deleted: Restore is named with the plan', async () => {
    listDeletedPlans.mockResolvedValue(
      ok([plan({ id: 'p2', title: 'Old week', deletedAt: new Date().toISOString() })]) as never,
    );
    render(<DeletedPlansPage />);
    expect(await screen.findByRole('button', { name: 'Restore Old week' })).toBeTruthy();
    expect(unnamedControls()).toEqual([]);
  });

  it('plan grid: serving and meal buttons name the meal and the cell', async () => {
    getPlan.mockResolvedValue(
      ok({
        id: 'plan-1',
        title: 'Week',
        startDate: '2026-12-14',
        endDate: '2026-12-18',
        status: 'active',
        version: 1,
        items: [
          {
            id: 'item-1',
            planId: 'plan-1',
            recipeId: 'recipe-1',
            date: '2026-12-14',
            mealSlot: 'breakfast',
            servingsPlanned: 2,
            notes: null,
          },
        ],
      }) as never,
    );
    getShoppingList.mockResolvedValue(ok({ planId: 'plan-1', items: [] }) as never);

    render(<PlanDetailPage />);

    const fewer = await screen.findByRole('button', {
      name: 'Fewer servings of Recipe 1 (Breakfast on Dec 14)',
    });
    // The glyph is decoration: hidden from the tree.
    expect(fewer.querySelector('[aria-hidden="true"]')?.textContent).toBe('−');
    expect(
      screen.getByRole('button', { name: 'More servings of Recipe 1 (Breakfast on Dec 14)' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Remove Recipe 1 from Breakfast on Dec 14' }),
    ).toBeTruthy();
    // Empty cells are reachable and named too.
    expect(screen.getByRole('button', { name: 'Add a meal to Dinner on Dec 16' })).toBeTruthy();
    expect(unnamedControls()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// ARIA patterns on the mounted page
// ---------------------------------------------------------------------------

describe('R-5.9 — dialog, tabs and the week table on the rendered screen', () => {
  beforeEach(() => {
    getPlan.mockResolvedValue(
      ok({
        id: 'plan-1',
        title: 'Week',
        startDate: '2026-12-14',
        endDate: '2026-12-18',
        status: 'active',
        version: 1,
        items: [],
      }) as never,
    );
    getShoppingList.mockResolvedValue(ok({ planId: 'plan-1', items: [] }) as never);
  });

  it('the picker opens as an announced, modal dialog named by its heading', async () => {
    render(<PlanDetailPage />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add a meal to Lunch on Dec 15' }),
    );

    const dialog = screen.getByRole('dialog', { name: /Add to Lunch · 2026-12-15/ });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    // Tab focus starts inside the panel, not on the page behind it.
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    // Escape closes and the page behind is usable again.
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('the tab strip is a tablist with one selected tab and roving tabindex', async () => {
    render(<PlanDetailPage />);
    const tablist = await screen.findByRole('tablist', { name: 'Plan sections' });
    const planTab = within(tablist).getByRole('tab', { name: 'Plan' });
    const shoppingTab = within(tablist).getByRole('tab', { name: /Shopping list/ });

    expect(planTab).toHaveAttribute('aria-selected', 'true');
    expect(planTab).toHaveAttribute('tabindex', '0');
    expect(shoppingTab).toHaveAttribute('aria-selected', 'false');
    expect(shoppingTab).toHaveAttribute('tabindex', '-1');
    expect(planTab).toHaveAttribute('aria-controls', 'panel-plan');
    expect(document.getElementById('panel-plan')).toHaveAttribute('aria-labelledby', 'tab-plan');

    // ArrowRight moves the selection; the hidden panel goes away.
    fireEvent.keyDown(planTab, { key: 'ArrowRight' });
    await waitFor(() => expect(shoppingTab).toHaveAttribute('aria-selected', 'true'));
    expect(document.getElementById('panel-shopping')).not.toHaveAttribute('hidden');
    expect(document.getElementById('panel-plan')).toHaveAttribute('hidden');
  });

  it('the week grid is a table whose headers name the cells below them', async () => {
    render(<PlanDetailPage />);
    const table = await screen.findByRole('table', { name: /.+/ });
    expect(within(table).getAllByRole('columnheader').length).toBeGreaterThan(0);
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((r) => r.textContent),
    ).toEqual(expect.arrayContaining(['Breakfast', 'Dinner']));
  });

  it('the no-meals state offers the recipe library when the library is empty', async () => {
    listRecipes.mockResolvedValue(ok([]) as never);
    render(<PlanDetailPage />);

    expect(await screen.findByText('This plan has no meals yet')).toBeTruthy();
    expect(screen.getByText(/don't have any recipes/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add a recipe first' })).toHaveAttribute(
      'href',
      '/planner/recipes',
    );
  });

  it('the no-meals state points at the grid when recipes exist', async () => {
    listRecipes.mockResolvedValue(ok([recipe(1)]) as never);
    render(<PlanDetailPage />);

    expect(await screen.findByText('This plan has no meals yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: /add a meal to breakfast on dec 14/i })).toBeTruthy();
  });
});
