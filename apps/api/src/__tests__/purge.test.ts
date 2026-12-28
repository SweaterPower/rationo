import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../middleware/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('drizzle-orm', () => ({
  and: vi.fn((...args: unknown[]) => ({ op: 'and', args })),
  lt: vi.fn((col: unknown, cutoff: unknown) => ({ op: 'lt', col, cutoff })),
  sql: vi.fn(() => ({ op: 'sql' })),
}));

const transaction = vi.fn();
vi.mock('@rationo/database', () => ({
  getDb: () => ({ transaction }),
  shoppingListItems: { __table: 'shopping' },
  mealPlanItems: { __table: 'items' },
  mealPlans: { __table: 'plans' },
  recipes: { __table: 'recipes' },
}));

import { purgeSoftDeleted, startPurgeScheduler, PURGE_WINDOW_DAYS } from '../services/purge';

function mockTx(results: Record<string, unknown[]>) {
  const conditions: any[] = [];
  const tx = {
    delete: (t: any) => ({
      where: (cond: any) => {
        conditions.push(cond);
        return { returning: async () => results[t.__table] ?? [] };
      },
    }),
  };
  return { tx, conditions };
}

describe('soft-delete purge (R-9.3)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('hard-deletes only rows older than the 30-day cutoff', async () => {
    const { tx, conditions } = mockTx({
      shopping: [{ id: 's1' }, { id: 's2' }],
      items: [{ id: 'i1' }],
      plans: [{ id: 'p1' }],
      recipes: [{ id: 'r1' }],
    });
    transaction.mockImplementationOnce(async (cb: any) => cb(tx));

    const now = new Date('2026-12-28T00:00:00.000Z');
    const result = await purgeSoftDeleted(now);

    expect(result).toEqual({ shoppingListItems: 2, mealPlanItems: 1, mealPlans: 1, recipes: 1 });
    const cutoff = new Date(now.getTime() - PURGE_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    expect(conditions).toHaveLength(4);
    expect(conditions[0]).toMatchObject({ op: 'lt', cutoff });
    expect(conditions[3].op).toBe('and');
    expect(conditions[3].args[0]).toMatchObject({ op: 'lt', cutoff });
  });

  it('is a no-op when nothing is expired', async () => {
    const { tx } = mockTx({});
    transaction.mockImplementationOnce(async (cb: any) => cb(tx));
    await expect(purgeSoftDeleted()).resolves.toEqual({
      shoppingListItems: 0,
      mealPlanItems: 0,
      mealPlans: 0,
      recipes: 0,
    });
  });

  it('runs at startup and on the interval, and stops cleanly', async () => {
    vi.useFakeTimers();
    const { tx } = mockTx({});
    transaction.mockImplementation(async (cb: any) => cb(tx));

    const stop = startPurgeScheduler({ intervalMs: 1000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(transaction).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2000);
    expect(transaction).toHaveBeenCalledTimes(3);

    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(transaction).toHaveBeenCalledTimes(3);
  });
});
