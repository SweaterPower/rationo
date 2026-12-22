import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';

/**
 * R-C2: every 409 carries a machine-readable `details.reason` so agents branch
 * on the tag instead of the English message (contract §12). The field is
 * additive — the legacy body shape (`success`, `error`, `message`, `current`,
 * `your_version`) must survive untouched so existing clients keep working.
 *
 * These tests run the real router + real PlannerService over a mocked DB: the
 * service emit sites and the route mapping are exercised in one pass.
 */

vi.mock('@rationo/database', () => ({
  getDb: vi.fn(),
  recipes: {},
  mealPlans: {},
  mealPlanItems: {},
  shoppingListItems: {},
  users: {},
  userProfiles: {},
}));

vi.mock('drizzle-orm', () => {
  const stub =
    (op: string) =>
    (...args: unknown[]) => ({ op, args });
  return {
    eq: stub('eq'),
    and: stub('and'),
    asc: stub('asc'),
    inArray: stub('inArray'),
    isNotNull: stub('isNotNull'),
    isNull: stub('isNull'),
    sql: Object.assign((...args: unknown[]) => ({ op: 'sql', args }), {}),
  };
});

vi.mock('../middleware/logger', () => ({
  pinoLogger: vi.fn().mockImplementation(async (_c: any, next: any) => next()),
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const USER_ID = '00000000-0000-4000-a000-000000000001';
const RECIPE_ID = '11111111-1111-4111-8111-111111111111';
const PLAN_ID = '22222222-2222-4222-8222-222222222222';

/** A Drizzle query chain that resolves to `result` wherever it is awaited. */
function chain(result: unknown) {
  const c: Record<string, unknown> = {};
  for (const m of [
    'from',
    'where',
    'innerJoin',
    'orderBy',
    'groupBy',
    'values',
    'set',
    'returning',
    'insert',
    'update',
    'delete',
    'select',
    'limit',
    '$dynamic',
  ]) {
    c[m] = vi.fn(() => c);
  }
  c.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return c;
}

/** A query chain whose await rejects with `err` (e.g. a driver error). */
function failingChain(err: unknown) {
  const c = chain(undefined);
  c.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.reject(err).then(resolve, reject);
  return c;
}

let mockDb: ReturnType<typeof makeMockDb>;

function makeMockDb() {
  return {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };
}

/** Queue the result of the next `db.select()` query, in call order. */
function queueSelect(...results: unknown[]) {
  for (const r of results) mockDb.select.mockReturnValueOnce(chain(r));
}

async function buildApp() {
  const { default: plannerRoutes } = await import('../routes/planner.js');
  const { errorHandler } = await import('../middleware/error.js');
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('userId' as never, USER_ID as never);
    await next();
  });
  app.route('/api/planner', plannerRoutes);
  app.onError(errorHandler);
  return app;
}

beforeEach(async () => {
  vi.clearAllMocks();
  mockDb = makeMockDb();
  const { getDb } = await import('@rationo/database');
  (getDb as any).mockReturnValue(mockDb);
});

describe('409 bodies carry a machine-readable details.reason', () => {
  it('version_conflict: stale If-Match keeps the legacy body and adds details.reason', async () => {
    const app = await buildApp();
    const existing = { id: RECIPE_ID, version: 1, title: 'Old' };
    const current = { id: RECIPE_ID, version: 2, title: 'New' };
    // updateRecipe: getRecipe → update → getRecipe (for the fresh row)
    queueSelect([existing], [current]);
    mockDb.update.mockReturnValueOnce(chain([]));

    const res = await app.request(`/api/planner/recipes/${RECIPE_ID}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
      body: JSON.stringify({ title: 'Mine' }),
    });

    expect(res.status).toBe(409);
    const body = (await res.json()) as any;
    // Additive: the legacy shape is untouched…
    expect(body.success).toBe(false);
    expect(body.error).toBe('version_conflict');
    expect(body.current).toEqual(current);
    expect(body.your_version).toBe(1);
    // …and the tag is new.
    expect(body.details).toEqual({ reason: 'version_conflict' });
  });

  it('cell_occupied: the pre-check conflict is tagged', async () => {
    const app = await buildApp();
    const plan = { id: PLAN_ID, startDate: '2026-02-01', endDate: '2026-02-07' };
    // addItem: getPlan (plan + items) → getRecipe → assertCellFree
    queueSelect([plan], [], [{ id: RECIPE_ID }], [{ id: 'taken-item' }]);

    const res = await app.request(`/api/planner/plans/${PLAN_ID}/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipeId: RECIPE_ID, date: '2026-02-01', mealSlot: 'dinner' }),
    });

    expect(res.status).toBe(409);
    const body = (await res.json()) as any;
    expect(body.success).toBe(false);
    expect(body.error).toBe('That slot already has a meal. Remove it first, or move it.');
    expect(body.details).toEqual({ reason: 'cell_occupied' });
  });

  it('cell_occupied: the 23505 race behind the pre-check is tagged the same way', async () => {
    const app = await buildApp();
    const plan = { id: PLAN_ID, startDate: '2026-02-01', endDate: '2026-02-07' };
    queueSelect([plan], [], [{ id: RECIPE_ID }], []); // assertCellFree passed
    const pgError = Object.assign(new Error('duplicate key value'), {
      name: 'PostgresError',
      code: '23505',
      constraint_name: 'uq_meal_plan_items_cell',
    });
    mockDb.insert.mockReturnValueOnce(failingChain(pgError));

    const res = await app.request(`/api/planner/plans/${PLAN_ID}/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipeId: RECIPE_ID, date: '2026-02-01', mealSlot: 'dinner' }),
    });

    expect(res.status).toBe(409);
    const body = (await res.json()) as any;
    expect(body.error).toBe('That slot already has a meal. Remove it first, or move it.');
    expect(body.details).toEqual({ reason: 'cell_occupied' });
  });

  it('entity_in_use: deleting a recipe used by a live plan is tagged', async () => {
    const app = await buildApp();
    // deleteRecipe: the "still used" lookup finds a live plan item
    queueSelect([{ id: 'item-1' }]);

    const res = await app.request(`/api/planner/recipes/${RECIPE_ID}`, { method: 'DELETE' });

    expect(res.status).toBe(409);
    const body = (await res.json()) as any;
    expect(body.success).toBe(false);
    expect(body.error).toBe('Recipe is used in a meal plan. Remove it from plans first.');
    expect(body.details).toEqual({ reason: 'entity_in_use' });
  });

  it('keeps the legacy body free of details for non-tagged errors', async () => {
    const app = await buildApp();
    queueSelect([]); // getRecipe → nothing

    const res = await app.request(`/api/planner/recipes/${RECIPE_ID}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Mine' }),
    });

    expect(res.status).toBe(404);
    const body = (await res.json()) as any;
    expect(body).toEqual({ success: false, error: 'Recipe not found' });
  });
});
