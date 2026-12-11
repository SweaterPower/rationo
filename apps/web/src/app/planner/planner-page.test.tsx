// @vitest-environment jsdom
/**
 * Real render test of the planner screen with the API mocked at the client
 * boundary. These tests mount the page in jsdom (via @testing-library/react)
 * and assert on what a person would actually see — not on source text.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const push = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => '/planner',
}));

vi.mock('@/lib/planner-api', () => ({
  plannerApi: {
    listPlans: vi.fn(),
    createPlan: vi.fn(),
    deletePlan: vi.fn(),
  },
}));

import { plannerApi } from '@/lib/planner-api';
import PlannerPage from './page';

const listPlans = vi.mocked(plannerApi.listPlans);
const createPlan = vi.mocked(plannerApi.createPlan);
const deletePlan = vi.mocked(plannerApi.deletePlan);

function ok<T>(data: T) {
  return { success: true as const, data };
}

beforeEach(() => {
  vi.clearAllMocks();
  listPlans.mockResolvedValue(
    ok([
      {
        id: 'plan-1',
        title: 'Week of Dec 14',
        startDate: '2026-12-14',
        endDate: '2026-12-20',
        status: 'active',
        itemCount: 3,
      },
      {
        id: 'plan-2',
        title: null,
        startDate: '2026-12-21',
        endDate: '2026-12-27',
        status: 'draft',
        itemCount: 0,
      },
    ]),
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('planner screen (rendered)', () => {
  it('renders each plan from the API with its dates and meal count', async () => {
    render(<PlannerPage />);

    // Instead of the skeleton, the plans list shows up once the API answers.
    const list = await screen.findByRole('heading', { name: 'Week of Dec 14' });
    expect(list).toBeTruthy();
    expect(screen.getByText('2026-12-14 → 2026-12-20')).toBeTruthy();
    expect(screen.getByText('3 planned meals')).toBeTruthy();

    // An untitled plan falls back to the generic label.
    expect(screen.getByRole('heading', { name: 'Meal Plan' })).toBeTruthy();
    expect(screen.getByText('0 planned meals')).toBeTruthy();
    expect(listPlans).toHaveBeenCalledTimes(1);
  });

  it('shows the human error state with a working "Try again" when the API fails', async () => {
    listPlans.mockResolvedValueOnce({
      success: false,
      error: 'Network error: Failed to fetch',
    } as never);
    listPlans.mockResolvedValueOnce(ok([]));

    render(<PlannerPage />);

    expect(await screen.findByText("We couldn't load your meal plans")).toBeTruthy();
    // Raw client wording never reaches the screen.
    expect(screen.queryByText(/Network error/)).toBeNull();

    const retry = screen.getByRole('button', { name: /try again/i });
    await userEvent.click(retry);

    expect(await screen.findByText('No meal plans yet')).toBeTruthy();
    expect(listPlans).toHaveBeenCalledTimes(2);
  });

  it('creates a plan from the form and navigates to it', async () => {
    createPlan.mockResolvedValue(ok({ id: 'new-plan' }) as never);
    const user = userEvent.setup();

    render(<PlannerPage />);
    await screen.findByRole('heading', { name: 'Week of Dec 14' });

    await user.type(screen.getByPlaceholderText('Week of…'), 'Birthday week');
    await user.click(screen.getByRole('button', { name: 'Create plan' }));

    await waitFor(() => expect(createPlan).toHaveBeenCalledTimes(1));
    expect(createPlan.mock.calls[0]?.[0]).toMatchObject({ title: 'Birthday week' });
    await waitFor(() => expect(push).toHaveBeenCalledWith('/planner/plans/new-plan'));
  });

  it('removes a plan from the list after the user confirms, and keeps it when they cancel', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm');

    render(<PlannerPage />);
    await screen.findByRole('heading', { name: 'Week of Dec 14' });

    const card = screen.getByRole('heading', { name: 'Week of Dec 14' }).closest('div')
      ?.parentElement as HTMLElement;
    const deleteButton = within(card.closest('div') as HTMLElement).getByRole('button', {
      name: /Delete Week of Dec 14/,
    });

    // Cancel keeps the plan on screen and never calls the API.
    confirmSpy.mockReturnValueOnce(false);
    await user.click(deleteButton);
    expect(deletePlan).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Week of Dec 14' })).toBeTruthy();

    // Confirming deletes it and drops the card.
    deletePlan.mockResolvedValue(ok({ id: 'plan-1' }) as never);
    confirmSpy.mockReturnValueOnce(true);
    await user.click(deleteButton);

    await waitFor(() => expect(deletePlan).toHaveBeenCalledWith('plan-1'));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Week of Dec 14' })).toBeNull(),
    );
    // The other plan is untouched.
    expect(screen.getByRole('heading', { name: 'Meal Plan' })).toBeTruthy();
  });
});
