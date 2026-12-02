import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';

/**
 * `If-Match` handling on planner writes (contract §4).
 *
 * Three behaviours are pinned here, because they are easy to confuse:
 *   - absent header → unconditional write (last-write-wins), still supported;
 *   - unreadable header → 400 and no write at all (was: silent overwrite);
 *   - readable header → real optimistic concurrency: stale version → 409.
 */

vi.mock('../middleware/logger', () => ({
  pinoLogger: vi.fn().mockImplementation(async (_c: any, next: any) => next()),
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const mockUpdateRecipe = vi.fn();
const mockGetRecipe = vi.fn();
const mockUpdatePlan = vi.fn();
const mockGetPlan = vi.fn();

vi.mock('../planner/service.js', async () => {
  const actual = await vi.importActual<any>('../planner/service.js');
  return {
    ...actual,
    PlannerService: vi.fn().mockImplementation(() => ({
      updateRecipe: mockUpdateRecipe,
      getRecipe: mockGetRecipe,
      updatePlan: mockUpdatePlan,
      getPlan: mockGetPlan,
    })),
  };
});

const RECIPE_ID = '11111111-1111-4111-8111-111111111111';
const PLAN_ID = '22222222-2222-4222-8222-222222222222';

async function buildApp() {
  const { default: plannerRoutes } = await import('../routes/planner.js');
  const { errorHandler } = await import('../middleware/error.js');
  const app = new Hono();
  // The real app sets userId in auth middleware; mirror that here.
  app.use('*', async (c, next) => {
    c.set('userId' as never, '00000000-0000-4000-a000-000000000001' as never);
    await next();
  });
  app.route('/api/planner', plannerRoutes);
  app.onError(errorHandler);
  return app;
}

function patchRecipe(app: Hono, headers: Record<string, string>, body: any = { title: 'Renamed' }) {
  return app.request(`/api/planner/recipes/${RECIPE_ID}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function patchPlan(app: Hono, headers: Record<string, string>, body: any = { title: 'Renamed' }) {
  return app.request(`/api/planner/plans/${PLAN_ID}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

describe('If-Match on planner writes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdateRecipe.mockResolvedValue({ id: RECIPE_ID, title: 'Renamed', version: 5 });
    mockUpdatePlan.mockResolvedValue({ id: PLAN_ID, title: 'Renamed', version: 3 });
    mockGetRecipe.mockResolvedValue({ id: RECIPE_ID, version: 7 });
    mockGetPlan.mockResolvedValue({ id: PLAN_ID, version: 4 });
  });

  it('rejects an unreadable If-Match with 400 and does not touch the service', async () => {
    const app = await buildApp();
    const res = await patchRecipe(app, { 'If-Match': 'garbage' });

    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.success).toBe(false);
    expect(body.error).toMatch(/If-Match/);
    expect(body.error).toMatch(/version number/i);
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
  });

  it('names the offending header value so the caller can fix the call', async () => {
    const app = await buildApp();
    const res = await patchRecipe(app, { 'If-Match': 'W/"abc"' });

    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.error).toContain('W/"abc"');
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
  });

  it('does not fall back to the body version when the header is unreadable', async () => {
    // `version: 4` in the body would otherwise be a valid guard; a broken header
    // must still be an error rather than a silent downgrade.
    const app = await buildApp();
    const res = await patchRecipe(app, { 'If-Match': 'not-a-number' }, { title: 'X', version: 4 });

    expect(res.status).toBe(400);
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
  });

  it('keeps last-write-wins when If-Match is absent', async () => {
    const app = await buildApp();
    const res = await patchRecipe(app, {});

    expect(res.status).toBe(200);
    expect(mockUpdateRecipe).toHaveBeenCalledTimes(1);
    // No guard is passed as the version argument.
    expect(mockUpdateRecipe.mock.calls[0]?.[3]).toBeUndefined();
  });

  it('still answers the normal version conflict with 409', async () => {
    const { VersionConflictError } = await import('../planner/service.js');
    mockUpdateRecipe.mockRejectedValueOnce(
      new VersionConflictError({ id: RECIPE_ID, version: 7 }, 5),
    );

    const app = await buildApp();
    const res = await patchRecipe(app, { 'If-Match': '5' });

    expect(res.status).toBe(409);
    const body = (await res.json()) as any;
    expect(body.error).toBe('version_conflict');
    expect(body.current.version).toBe(7);
    expect(body.your_version).toBe(5);
  });

  it('passes a quoted entity tag through to the service as a number', async () => {
    const app = await buildApp();
    const res = await patchRecipe(app, { 'If-Match': '"5"' });

    expect(res.status).toBe(200);
    expect(mockUpdateRecipe.mock.calls[0]?.[3]).toBe(5);
  });

  it('applies the same rule to meal plan writes', async () => {
    const app = await buildApp();

    const bad = await patchPlan(app, { 'If-Match': 'version-3' });
    expect(bad.status).toBe(400);
    expect(mockUpdatePlan).not.toHaveBeenCalled();

    const ok = await patchPlan(app, {});
    expect(ok.status).toBe(200);
    expect(mockUpdatePlan.mock.calls[0]?.[3]).toBeUndefined();
  });

  it('reports a plan version conflict as 409 as well', async () => {
    const { VersionConflictError } = await import('../planner/service.js');
    mockUpdatePlan.mockRejectedValueOnce(new VersionConflictError({ id: PLAN_ID, version: 4 }, 2));

    const app = await buildApp();
    const res = await patchPlan(app, { 'If-Match': '2' });

    expect(res.status).toBe(409);
    const body = (await res.json()) as any;
    expect(body.error).toBe('version_conflict');
    expect(body.your_version).toBe(2);
  });
});
