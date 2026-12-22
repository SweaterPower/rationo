import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';

/**
 * R-C4: `GET /api/planner/plans?includeDeleted=1` returns soft-deleted plans so
 * the "Recently deleted" view can offer a restore (contract §7).
 *
 * The flag is additive: without it the route must behave exactly as before, so
 * an old client that never sends the parameter keeps seeing only live plans.
 * These tests run the real router over a mocked DB and assert the SQL scope the
 * service actually asks for, plus the shape of the response.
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
const LIVE_PLAN = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Live',
  startDate: '2026-02-01',
  endDate: '2026-02-07',
  status: 'active',
  deletedAt: null,
};
const DELETED_PLAN = {
  id: '22222222-2222-4222-8222-222222222222',
  title: 'Gone',
  startDate: '2026-01-01',
  endDate: '2026-01-07',
  status: 'active',
  deletedAt: '2026-01-10T00:00:00.000Z',
};

/** A Drizzle query chain that resolves to `result` wherever it is awaited. */
function chain(result: unknown) {
  const c: Record<string, unknown> = {};
  for (const m of ['from', 'where', 'orderBy', 'groupBy', 'values', 'set', 'returning', 'limit']) {
    c[m] = vi.fn(() => c);
  }
  c.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return c;
}

let mockDb: ReturnType<typeof makeMockDb>;

function makeMockDb() {
  const db: any = { select: vi.fn(), insert: vi.fn(), update: vi.fn(), delete: vi.fn() };
  db.transaction = vi.fn((cb: any) => cb(db));
  return db;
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

/**
 * Walk a recorded drizzle `where()` argument and collect the operator tags used,
 * so a test can prove which scope the service asked the database for without
 * depending on drizzle's internal SQL rendering.
 */
function opsIn(node: any, acc: string[] = []): string[] {
  if (!node || typeof node !== 'object') return acc;
  if (typeof node.op === 'string') acc.push(node.op);
  if (Array.isArray(node.args)) for (const a of node.args) opsIn(a, acc);
  return acc;
}

beforeEach(async () => {
  vi.clearAllMocks();
  mockDb = makeMockDb();
  const { getDb } = await import('@rationo/database');
  (getDb as any).mockReturnValue(mockDb);
});

describe('GET /api/planner/plans — deleted plans are opt-in', () => {
  it('without the flag keeps the old scope: live rows only', async () => {
    const app = await buildApp();
    // listPlans: plans query, then the item-count query
    mockDb.select.mockReturnValueOnce(chain([LIVE_PLAN])).mockReturnValueOnce(chain([]));

    const res = await app.request('/api/planner/plans');

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].id).toBe(LIVE_PLAN.id);

    // The default scope must still be `user_id = ? AND deleted_at IS NULL`.
    const where = mockDb.select.mock.results[0]!.value.where.mock.calls[0]![0];
    const ops = opsIn(where);
    expect(ops).toContain('and');
    expect(ops).toContain('isNull');
  });

  it('?includeDeleted=1 returns deleted plans too, carrying deletedAt', async () => {
    const app = await buildApp();
    mockDb.select
      .mockReturnValueOnce(chain([LIVE_PLAN, DELETED_PLAN]))
      .mockReturnValueOnce(chain([]));

    const res = await app.request('/api/planner/plans?includeDeleted=1');

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.data.map((p: any) => p.id)).toEqual([LIVE_PLAN.id, DELETED_PLAN.id]);
    expect(body.data[1].deletedAt).toBe(DELETED_PLAN.deletedAt);
    expect(body.data[0].deletedAt).toBeNull();

    // Widened scope: no `deleted_at IS NULL` filter is applied.
    const where = mockDb.select.mock.results[0]!.value.where.mock.calls[0]![0];
    expect(opsIn(where)).not.toContain('isNull');
  });

  it('a deleted plan reports the meals Restore brings back, not 0', async () => {
    // Review 2026-12-05 01:10: `deletePlan` soft-deletes the plan's items, so a
    // counter filtered on `deleted_at IS NULL` showed "0 planned meals" under a
    // deleted plan that Restore does hand back with its meals.
    const app = await buildApp();
    mockDb.select.mockReturnValueOnce(chain([LIVE_PLAN, DELETED_PLAN])).mockReturnValueOnce(
      chain([
        { mealPlanId: LIVE_PLAN.id, liveCount: 2, totalCount: 2 },
        // Both meals were soft-deleted with the plan: restorable, 2 of 2.
        { mealPlanId: DELETED_PLAN.id, liveCount: 0, totalCount: 2 },
      ]),
    );

    const res = await app.request('/api/planner/plans?includeDeleted=1');

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.data.find((p: any) => p.id === DELETED_PLAN.id).itemCount).toBe(2);
    expect(body.data.find((p: any) => p.id === LIVE_PLAN.id).itemCount).toBe(2);
  });

  it('live plans keep counting live meals only', async () => {
    // A live plan that once had meals removed must not inherit their ghost count.
    const app = await buildApp();
    mockDb.select
      .mockReturnValueOnce(chain([LIVE_PLAN]))
      .mockReturnValueOnce(chain([{ mealPlanId: LIVE_PLAN.id, liveCount: 1, totalCount: 3 }]));

    const res = await app.request('/api/planner/plans');

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.data[0].itemCount).toBe(1);
  });

  it('?includeDeleted=true is accepted as well', async () => {
    const app = await buildApp();
    mockDb.select.mockReturnValueOnce(chain([DELETED_PLAN])).mockReturnValueOnce(chain([]));

    const res = await app.request('/api/planner/plans?includeDeleted=true');

    expect(res.status).toBe(200);
    expect(opsIn(mockDb.select.mock.results[0]!.value.where.mock.calls[0]![0])).not.toContain(
      'isNull',
    );
  });

  it('a junk value falls back to the default scope instead of widening it', async () => {
    const app = await buildApp();
    mockDb.select.mockReturnValueOnce(chain([LIVE_PLAN])).mockReturnValueOnce(chain([]));

    const res = await app.request('/api/planner/plans?includeDeleted=yes-please');

    expect(res.status).toBe(200);
    expect(opsIn(mockDb.select.mock.results[0]!.value.where.mock.calls[0]![0])).toContain('isNull');
  });

  it('restore is still reachable for a plan returned by the widened list', async () => {
    const app = await buildApp();
    // restorePlan: select the deleted plan, then update … returning [{ id }]
    mockDb.select
      .mockReturnValueOnce(chain([{ ...DELETED_PLAN, deletedAt: new Date().toISOString() }]))
      .mockReturnValue(chain([]));
    mockDb.update.mockReturnValueOnce(chain([{ id: DELETED_PLAN.id }]));
    // then the item and shopping-list un-deletes
    mockDb.update.mockReturnValue(chain([]));

    const res = await app.request(`/api/planner/plans/${DELETED_PLAN.id}/restore`, {
      method: 'POST',
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body).toEqual({ success: true, data: { id: DELETED_PLAN.id } });
  });
});
