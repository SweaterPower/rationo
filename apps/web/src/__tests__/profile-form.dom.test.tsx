// @vitest-environment jsdom
/**
 * R-5.9. Real-render replacement for the source-text guard that used to read
 * the page files looking for \`<EmptyState>\` / \`htmlFor\` / \`fieldset\` strings.
 * What matters is what the form exposes, not how it is spelled.
 *
 * Checked on the mounted profile screen: every input is reachable by its
 * visible label, the three chip groups are named groups, the toggle chips say
 * their state, the add-a-chip inputs have names, and the result of a save is
 * announced instead of only changing colour.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => '/profile',
}));

vi.mock('@/lib/profile-api', () => ({
  profileApi: { getProfile: vi.fn(), updateProfile: vi.fn() },
}));

import { profileApi } from '@/lib/profile-api';
import ProfilePage from '@/app/profile/page';

const getProfile = vi.mocked(profileApi.getProfile);
const updateProfile = vi.mocked(profileApi.updateProfile);

beforeEach(() => {
  getProfile.mockResolvedValue({
    success: true,
    data: {
      dietaryRestrictions: [],
      allergies: [],
      dislikedIngredients: [],
      preferredCuisines: [],
      dailyCalorieTarget: 2000,
      proteinPct: 30,
      fatPct: 30,
      carbPct: 40,
      mealsPerDay: 3,
    },
  } as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('R-5.9 — profile form is labelled', () => {
  it('each number field is announced by its label', async () => {
    render(<ProfilePage />);
    // getByRole with a name only finds the input if <label htmlFor> / aria-label
    // ties them together — a floating <label> without \`for\` is not enough.
    for (const name of [/calorie target/i, /protein/i, /fat/i, /carb/i]) {
      expect(await screen.findByRole('spinbutton', { name })).toBeTruthy();
    }
    // Meals per day is a dropdown of 1–6, not a free number.
    expect(await screen.findByRole('combobox', { name: /meals per day/i })).toBeTruthy();
  });

  it('the three chip groups are named groups, not bare label text', async () => {
    render(<ProfilePage />);
    const groups = await screen.findAllByRole('group');
    expect(groups.length).toBeGreaterThanOrEqual(3);
    for (const group of groups) {
      expect(group).toHaveAccessibleName(/\w+/);
    }
  });

  it('the add-a-chip inputs have real names instead of placeholder text', async () => {
    render(<ProfilePage />);
    expect(await screen.findByRole('textbox', { name: /allerg/i })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /dislik/i })).toBeTruthy();
  });

  it('toggle chips expose their state as aria-pressed and flip on click', async () => {
    render(<ProfilePage />);
    const chip = await screen.findByRole('button', { name: 'Vegetarian' });
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    // Colour alone is no longer the only signal.
    expect(chip).toHaveTextContent('Vegetarian');
  });
});

describe('R-5.9 — saving is announced', () => {
  it('a successful save shows a polite status message', async () => {
    updateProfile.mockResolvedValue({ success: true, data: {} } as never);
    render(<ProfilePage />);
    await screen.findByRole('spinbutton', { name: /calorie target/i });

    await userEvent.click(screen.getByRole('button', { name: 'Save Profile' }));

    await waitFor(() => expect(updateProfile).toHaveBeenCalledTimes(1));
    // The success text sits inside aria-live="polite", so it is announced.
    const saved = await screen.findByText('Profile saved');
    expect(saved.closest('[aria-live="polite"]')).toBeTruthy();
  });

  it('a failed save shows an alert with a human message', async () => {
    updateProfile.mockResolvedValue({
      success: false,
      error: 'Network error: Failed to fetch',
    } as never);
    render(<ProfilePage />);
    await screen.findByRole('spinbutton', { name: /calorie target/i });

    await userEvent.click(screen.getByRole('button', { name: 'Save Profile' }));

    // role="alert" inside aria-live="polite": announced even when the error
    // is one this form knows better than the client does.
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('Profile saved')).toBeNull();
  });
});
