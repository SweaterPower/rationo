import { describe, it, expect } from 'vitest';
import { recentlyDeleted, daysLeftToRestore, RECOVERY_WINDOW_DAYS } from '@/lib/recently-deleted';
import type { PlannerPlan } from '@/lib/planner-api';

/**
 * R-C4: the "Recently deleted" view promises a 30-day recovery window
 * (contract §7). The API lists every soft-deleted row, so the window has to be
 * applied where the user sees it — otherwise the view offers a Restore button
 * for plans the contract says are gone.
 */

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T12:00:00.000Z').getTime();

function plan(id: string, deletedAt: string | null): PlannerPlan {
  return {
    id,
    title: id,
    startDate: '2026-05-01',
    endDate: '2026-05-07',
    status: 'active',
    deletedAt,
  };
}

const daysAgo = (n: number) => new Date(NOW - n * DAY).toISOString();

describe('recentlyDeleted', () => {
  it('keeps deleted plans, drops live ones, newest deletion first', () => {
    const rows = [plan('live', null), plan('old', daysAgo(10)), plan('new', daysAgo(1))];

    expect(recentlyDeleted(rows, NOW).map((p) => p.id)).toEqual(['new', 'old']);
  });

  it('hides a plan deleted more than 30 days ago', () => {
    const rows = [plan('fresh', daysAgo(29)), plan('stale', daysAgo(31))];

    expect(recentlyDeleted(rows, NOW).map((p) => p.id)).toEqual(['fresh']);
  });

  it('keeps a plan on the last day of the window', () => {
    const rows = [plan('edge', daysAgo(RECOVERY_WINDOW_DAYS - 1))];

    expect(recentlyDeleted(rows, NOW).map((p) => p.id)).toEqual(['edge']);
  });

  it('drops rows with an unreadable deletedAt instead of crashing', () => {
    const rows = [plan('broken', 'not-a-date'), plan('ok', daysAgo(2))];

    expect(recentlyDeleted(rows, NOW).map((p) => p.id)).toEqual(['ok']);
  });

  it('an empty list stays empty', () => {
    expect(recentlyDeleted([], NOW)).toEqual([]);
  });
});

describe('daysLeftToRestore', () => {
  it('counts down from 30', () => {
    expect(daysLeftToRestore(daysAgo(0), NOW)).toBe(30);
    expect(daysLeftToRestore(daysAgo(10), NOW)).toBe(20);
  });

  it('never goes below zero', () => {
    expect(daysLeftToRestore(daysAgo(100), NOW)).toBe(0);
  });

  it('has no answer for a plan that is not deleted', () => {
    expect(daysLeftToRestore(null, NOW)).toBeNull();
    expect(daysLeftToRestore(undefined, NOW)).toBeNull();
  });
});
