// @vitest-environment jsdom
/**
 * R-5.9. The shell checks that were dropped from `a11y.test.ts` when the
 * source-text guards went away, rebuilt on a mounted layout:
 *
 *  - the skip link is the first thing a keyboard user meets and it points at
 *    the real `<main>`
 *  - the current page is marked with `aria-current="page"` in the navigation
 *  - a control that only appears on hover ("Delete" on a planner card) also
 *    appears on keyboard focus — otherwise it is reachable by Tab and invisible
 *
 * The hover half is checked the way a browser decides it: the rendered element
 * must keep its `focus-visible:opacity-*` twin next to `group-hover:opacity-*`.
 * jsdom does not run Tailwind, so a computed style would be blank for every
 * element; the pairing is the thing that regresses.
 *
 * The plan grid's `✕` is not here on purpose: its cells only render with a
 * planned meal, and `plan-detail-dialogs.dom.test.tsx` already mounts that
 * state — a check on an empty grid would prove nothing. `docs/a11y-audit.md`
 * lists the grid pair as a manual check instead.
 *
 * The profile link is not here either, and that is a finding, not an omission:
 * `/profile` has no `app/profile/layout.tsx`, so the sidebar with the skip
 * link and the account `aria-current` does not exist on that page at all —
 * going from the planner to the profile loses every landmark. The audit says
 * so; giving the profile the shared shell is its own task, not a test change.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { PlannerPlan } from '@/lib/planner-api';

const pathname = vi.fn(() => '/planner');

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  useParams: () => ({ id: 'plan-1' }),
  usePathname: () => pathname(),
}));

vi.mock('@/lib/planner-api', () => ({
  plannerApi: {
    listPlans: vi.fn(),
    createPlan: vi.fn(),
    deletePlan: vi.fn(),
  },
}));

import { plannerApi } from '@/lib/planner-api';
import PlannerLayout from '@/app/planner/layout';
import PlannerPage from '@/app/planner/page';

const listPlans = vi.mocked(plannerApi.listPlans);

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

beforeEach(() => {
  vi.clearAllMocks();
  pathname.mockReturnValue('/planner');
  listPlans.mockResolvedValue(ok([plan()]) as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('R-5.9 — the shell offers a skip link before the sidebar', () => {
  it('the skip link is the first focusable element and targets the real main', () => {
    render(
      <PlannerLayout>
        <p>content</p>
      </PlannerLayout>,
    );

    const main = document.getElementById('main-content');
    expect(main?.tagName).toBe('MAIN');

    const skip = screen.getByRole('link', { name: 'Skip to main content' });
    expect(skip).toHaveAttribute('href', '#main-content');
    // First in tab order: nothing focusable comes before it in the document.
    const first = document.querySelector<HTMLElement>('a[href], button');
    expect(first).toBe(skip);
    // Hidden until focused, not removed: `sr-only` + `focus:not-sr-only`.
    expect(skip.className).toContain('sr-only');
    expect(skip.className).toContain('focus:not-sr-only');
  });
});

describe('R-5.9 — the current page is marked with aria-current', () => {
  const currentIn = (name: string) => {
    const nav = screen.getByRole('navigation', { name });
    return within(nav)
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page')
      .map((link) => link.textContent?.trim());
  };

  it('planner is current on /planner and its sub-pages', () => {
    for (const path of ['/planner', '/planner/plans/plan-1']) {
      pathname.mockReturnValue(path);
      const { unmount } = render(
        <PlannerLayout>
          <p>content</p>
        </PlannerLayout>,
      );
      expect(currentIn('Main')).toEqual(['📋Meal Plans']);
      expect(currentIn('Account')).toEqual([]);
      unmount();
    }
  });

  it('recipes is current on /planner/recipes, and only one link at a time', () => {
    pathname.mockReturnValue('/planner/recipes');
    render(
      <PlannerLayout>
        <p>content</p>
      </PlannerLayout>,
    );
    expect(currentIn('Main')).toEqual(['🍲Recipes']);
  });

  it('the account nav marks the profile when the shell is used on /profile', () => {
    // The layout itself is correct; `/profile` simply does not mount it (see
    // the header). This pins the branch so it cannot rot unnoticed.
    pathname.mockReturnValue('/profile');
    render(
      <PlannerLayout>
        <p>content</p>
      </PlannerLayout>,
    );
    expect(currentIn('Account')).toEqual(['⚙Profile']);
  });
});

describe('R-5.9 — nothing is revealed on hover alone', () => {
  it('planner cards: Delete appears on focus, not just under the pointer', async () => {
    render(<PlannerPage />);
    const del = await screen.findByRole('button', { name: /Delete Week of Dec 14/ });
    const classes = del.className;
    expect(classes).toContain('group-hover:opacity-100');
    expect(classes).toContain('focus-visible:opacity-100');
    // Still a real button in the tab order, not a hidden duplicate.
    expect(del).not.toHaveAttribute('tabindex', '-1');
  });
});
