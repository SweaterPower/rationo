import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';

/**
 * Audit trail (`entity_changes`) on planner mutations — contract §8.
 *
 * The behaviour pinned here: every successful mutation of a planner entity
 * writes exactly one row with `before` (the state before the handler ran) and
 * `after` (the state the client received). Creates have `before = NULL`,
 * deletes have `after = NULL`. Failed mutations change nothing, so they are
 * not recorded, and a failed audit insert never breaks the mutation itself.
 */

vi.mock('../middleware/logger', () => ({
  pinoLogger: vi.fn().mockImplementation(async (_c: any, next: any) => next()),
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

// ── Fake database: enough chain for loadSnapshot/writeAudit ─────────────────
interface InsertCapture {
  table: string;
  values: Record<string, unknown>;
}

const tables = {
  entityChanges: { _name: 'entity_changes' },
  users: { _name: 'users' },
  recipes: { _name: 'recipes' },
  mealPlans: { _name: 'meal_plans' },
  mealPlanItems: { _name: 'meal_plan_items' },
  shoppingListItems: { _name: 'shopping_list_items' },
};

let snapshotRow: Record<string, unknown> | null = null;
let inserts: InsertCapture[] = [];

const fakeDb = {
  insert(table: { _name: string }) {
    return {
      values(values: Record<string, unknown>) {
        inserts.push({ table: table._name, values });
        return Promise.resolve([values]);
      },
    };
  },
  select() {
    return {
      from(_table: { _name: string }) {
        return {
          where() {
            const rows = snapshotRow ? [snapshotRow] : [];
            return {
              limit: () => Promise.resolve(rows),
              then: (res: any, rej: any) => Promise.resolve(rows).then(res, rej),
            };
          },
        };
      },
    };
  },
};

vi.mock('@rationo/database', () => ({
  getDb: () => fakeDb,
  entityChanges: tables.entityChanges,
  users: tables.users,
  recipes: tables.recipes,
  mealPlans: tables.mealPlans,
  mealPlanItems: tables.mealPlanItems,
  shoppingListItems: tables.shoppingListItems,
}));

vi.mock('drizzle-orm', () => ({
  eq: (a: any, b: any) => ({ op: 'eq', a, b }),
  and: (...args: any[]) => ({ op: 'and', args }),
  isNull: (a: any) => ({ op: 'isNull', a }),
  asc: (a: any) => ({ op: 'asc', a }),
  inArray: (a: any, b: any) => ({ op: 'inArray', a, b }),
  sql: (strings: any, ...values: any[]) => ({ op: 'sql', strings, values }),
}));

// ── Planner service stub: the handler that "does" the mutation ─────────────
const mockUpdateRecipe = vi.fn();
const mockCreateRecipe = vi.fn();
const mockDeleteRecipe = vi.fn();

vi.mock('../planner/service.js', () => ({
  PlannerService: vi.fn().mockImplementation(() => ({
    updateRecipe: mockUpdateRecipe,
    createRecipe: mockCreateRecipe,
    deleteRecipe: mockDeleteRecipe,
  })),
  PlannerError: class PlannerError extends Error {
    constructor(
      message: string,
      readonly status: number = 400,
    ) {
      super(message);
    }
  },
  VersionConflictError: class VersionConflictError extends Error {},
}));

const RECIPE_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '00000000-0000-4000-a000-000000000001';

async function buildApp() {
  const { auditTrail } = await import('../middleware/audit.js');
  const { default: plannerRoutes } = await import('../routes/planner.js');
  const { errorHandler } = await import('../middleware/error.js');
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('userId' as never, USER_ID as never);
    c.set('actor' as never, 'user' as never);
    await next();
  });
  app.use('/api/planner/*', auditTrail());
  app.route('/api/planner', plannerRoutes);
  app.onError(errorHandler);
  return app;
}

const auditRows = () => inserts.filter((i) => i.table === 'entity_changes');

describe('audit trail on planner mutations (mocked db)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    inserts = [];
    snapshotRow = null;
  });

  it('update recipe → one row with before and after', async () => {
    snapshotRow = { id: RECIPE_ID, userId: USER_ID, title: 'Old title', version: 1 };
    mockUpdateRecipe.mockResolvedValueOnce({ id: RECIPE_ID, title: 'New title', version: 2 });

    const app = await buildApp();
    const res = await app.request(`/api/planner/recipes/${RECIPE_ID}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'New title' }),
    });

    expect(res.status).toBe(200);
    expect(auditRows()).toHaveLength(1);
    const { values } = auditRows()[0]!;
    expect(values).toMatchObject({
      userId: USER_ID,
      entityType: 'recipe',
      entityId: RECIPE_ID,
      action: 'update',
      actor: 'user',
    });
    expect((values.before as any).title).toBe('Old title');
    expect((values.after as any).title).toBe('New title');
  });

  it('create recipe → row with before = NULL and after = the created entity', async () => {
    mockCreateRecipe.mockResolvedValueOnce({
      id: RECIPE_ID,
      userId: USER_ID,
      title: 'Brand new',
      version: 1,
    });

    const app = await buildApp();
    const res = await app.request('/api/planner/recipes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Brand new' }),
    });

    expect(res.status).toBe(201);
    expect(auditRows()).toHaveLength(1);
    const { values } = auditRows()[0]!;
    expect(values.action).toBe('create');
    expect(values.entityId).toBe(RECIPE_ID); // id comes from the response
    expect(values.before).toBeNull();
    expect((values.after as any).title).toBe('Brand new');
  });

  it('delete recipe → row with before = the entity and after = NULL', async () => {
    snapshotRow = { id: RECIPE_ID, userId: USER_ID, title: 'Doomed', version: 1 };
    mockDeleteRecipe.mockResolvedValueOnce({ id: RECIPE_ID });

    const app = await buildApp();
    const res = await app.request(`/api/planner/recipes/${RECIPE_ID}`, { method: 'DELETE' });

    expect(res.status).toBe(200);
    expect(auditRows()).toHaveLength(1);
    const { values } = auditRows()[0]!;
    expect(values.action).toBe('delete');
    expect((values.before as any).title).toBe('Doomed');
    expect(values.after).toBeNull();
  });

  it('failed mutation (404) writes no audit row', async () => {
    mockUpdateRecipe.mockRejectedValueOnce(
      new (await import('../planner/service.js')).PlannerError('Recipe not found', 404),
    );

    const app = await buildApp();
    const res = await app.request(`/api/planner/recipes/${RECIPE_ID}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Nope' }),
    });

    expect(res.status).toBe(404);
    expect(auditRows()).toHaveLength(0);
  });

  it('reads (GET) write no audit row', async () => {
    const app = await buildApp();
    await app.request('/api/planner/recipes');
    expect(auditRows()).toHaveLength(0);
  });

  it('a failing audit insert does not break the mutation', async () => {
    snapshotRow = { id: RECIPE_ID, userId: USER_ID, title: 'Old', version: 1 };
    mockUpdateRecipe.mockResolvedValueOnce({ id: RECIPE_ID, title: 'New', version: 2 });
    fakeDb.insert = () =>
      ({
        values: () => Promise.reject(new Error('audit table down')),
      }) as any;

    const app = await buildApp();
    const res = await app.request(`/api/planner/recipes/${RECIPE_ID}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'New' }),
    });

    expect(res.status).toBe(200); // mutation succeeded despite the audit failure
    expect(((await res.json()) as any).data.title).toBe('New');
  });
});

describe('mutation route mapping', () => {
  it('maps every mutating planner path to entity, action and id', async () => {
    const { matchMutation } = await import('../middleware/audit.js');
    const PLAN = '22222222-2222-4222-8222-222222222222';
    const ITEM = '33333333-3333-4333-8333-333333333333';

    expect(matchMutation('POST', '/api/planner/recipes')).toMatchObject({
      entityType: 'recipe',
      action: 'create',
    });
    expect(matchMutation('PATCH', `/api/planner/recipes/${RECIPE_ID}`)).toMatchObject({
      entityType: 'recipe',
      action: 'update',
      entityId: RECIPE_ID,
    });
    expect(matchMutation('DELETE', `/api/planner/recipes/${RECIPE_ID}`)).toMatchObject({
      entityType: 'recipe',
      action: 'delete',
    });
    expect(matchMutation('PATCH', `/api/planner/plans/${PLAN}`)).toMatchObject({
      entityType: 'meal_plan',
      action: 'update',
    });
    expect(matchMutation('DELETE', `/api/planner/plans/${PLAN}`)).toMatchObject({
      entityType: 'meal_plan',
      action: 'delete',
    });
    expect(matchMutation('POST', `/api/planner/plans/${PLAN}/restore`)).toMatchObject({
      entityType: 'meal_plan',
      action: 'restore',
    });
    expect(matchMutation('POST', `/api/planner/plans/${PLAN}/items`)).toMatchObject({
      entityType: 'meal_plan_item',
      action: 'create',
    });
    expect(matchMutation('PATCH', `/api/planner/plans/${PLAN}/items/${ITEM}`)).toMatchObject({
      entityType: 'meal_plan_item',
      action: 'update',
      entityId: ITEM,
    });
    expect(matchMutation('DELETE', `/api/planner/plans/${PLAN}/items/${ITEM}`)).toMatchObject({
      entityType: 'meal_plan_item',
      action: 'delete',
    });
    expect(
      matchMutation('POST', `/api/planner/plans/${PLAN}/shopping-list/regenerate`),
    ).toMatchObject({ entityType: 'shopping_list', action: 'update' });
    expect(matchMutation('POST', `/api/planner/plans/${PLAN}/shopping-list/items`)).toMatchObject({
      entityType: 'shopping_list_item',
      action: 'create',
    });
    expect(
      matchMutation('PATCH', `/api/planner/plans/${PLAN}/shopping-list/items/${ITEM}`),
    ).toMatchObject({ entityType: 'shopping_list_item', action: 'update' });
    expect(
      matchMutation('DELETE', `/api/planner/plans/${PLAN}/shopping-list/items/${ITEM}`),
    ).toMatchObject({ entityType: 'shopping_list_item', action: 'delete' });

    // Reads and everything else are not mutations.
    expect(matchMutation('GET', `/api/planner/recipes/${RECIPE_ID}`)).toBeNull();
    expect(matchMutation('GET', `/api/planner/plans/${PLAN}/shopping-list`)).toBeNull();
    expect(matchMutation('POST', '/api/recipes/search')).toBeNull();
  });
});
