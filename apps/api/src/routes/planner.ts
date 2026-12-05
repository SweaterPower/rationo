import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { HTTPException } from 'hono/http-exception';
import { PlannerService, PlannerError, VersionConflictError } from '../planner/service.js';
import { parseIfMatch, IfMatchError } from '../utils/version.js';
import {
  addPlanItemSchema,
  addShoppingItemSchema,
  createPlanSchema,
  createRecipeSchema,
  setCheckedSchema,
  updatePlanItemSchema,
  updatePlanSchema,
  updateRecipeSchema,
} from '../planner/validation.js';

/**
 * Planner API — the non-AI path to recipes, meal plans and shopping lists.
 *
 * The whole surface is self-contained: no chat session and no external model.
 * An agent can later be layered on top over MCP and write through these same
 * tables.
 */
const router = new Hono<{ Variables: { userId: string } }>();
const planner = new PlannerService();

/** Map domain errors onto HTTP without leaking internals. */
async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof VersionConflictError) {
      throw new HTTPException(409, {
        res: Response.json(
          {
            success: false,
            error: 'version_conflict',
            message: err.message,
            current: err.current,
            your_version: err.yourVersion,
            // Machine-readable tag: clients branch on this, never on the message.
            details: { reason: 'version_conflict' },
          },
          { status: 409 },
        ),
      });
    }
    if (err instanceof PlannerError) {
      if (err.details) {
        // Keep the legacy `error: <message>` shape and add `details` beside it.
        throw new HTTPException(err.status as 400 | 404 | 409, {
          res: Response.json(
            { success: false, error: err.message, details: err.details },
            { status: err.status },
          ),
        });
      }
      throw new HTTPException(err.status as 400 | 404 | 409, { message: err.message });
    }
    throw err;
  }
}

const userId = (c: any) => c.get('userId') as string;

/**
 * Resolve the concurrency token from `If-Match: <n>` (preferred) or the body's
 * `version` field. Returns undefined when the client sent neither, which keeps
 * the write unconditional (last-write-wins).
 *
 * A header that is present but unreadable is a client bug, not an absent guard:
 * answering 400 is the only way the caller finds out its concurrency check never
 * ran. Silently falling back to the body — or to last-write-wins — hides a lost
 * update behind a 200.
 */
function expectedVersion(c: any, bodyVersion?: number): number | undefined {
  try {
    const fromHeader = parseIfMatch(c.req.header('If-Match'));
    return fromHeader ?? bodyVersion;
  } catch (err) {
    if (err instanceof IfMatchError) throw new HTTPException(400, { message: err.message });
    throw err;
  }
}

// ── Recipes ────────────────────────────────────────────────────────────────

router.get('/recipes', async (c) => {
  const rows = await planner.listRecipes(userId(c));
  return c.json({ success: true, data: rows });
});

router.post('/recipes', zValidator('json', createRecipeSchema), async (c) => {
  const row = await run(() => planner.createRecipe(userId(c), c.req.valid('json')));
  return c.json({ success: true, data: row }, 201);
});

router.get('/recipes/:recipeId', async (c) => {
  const row = await planner.getRecipe(userId(c), c.req.param('recipeId'));
  if (!row) throw new HTTPException(404, { message: 'Recipe not found' });
  return c.json({ success: true, data: row });
});

router.patch('/recipes/:recipeId', zValidator('json', updateRecipeSchema), async (c) => {
  const body = c.req.valid('json');
  const row = await run(() =>
    planner.updateRecipe(
      userId(c),
      c.req.param('recipeId'),
      body,
      expectedVersion(c, body.version),
    ),
  );
  return c.json({ success: true, data: row });
});

router.delete('/recipes/:recipeId', async (c) => {
  const row = await run(() => planner.deleteRecipe(userId(c), c.req.param('recipeId')));
  return c.json({ success: true, data: row });
});

// ── Meal plans ─────────────────────────────────────────────────────────────

// `?includeDeleted=1` (or `true`) widens the list to soft-deleted plans, which
// is what the "Recently deleted" view needs. Anything else — including a missing
// parameter — keeps the default scope, so old clients are unaffected.
router.get('/plans', async (c) => {
  const flag = (c.req.query('includeDeleted') ?? '').trim().toLowerCase();
  const includeDeleted = flag === '1' || flag === 'true';
  const rows = await planner.listPlans(userId(c), { includeDeleted });
  return c.json({ success: true, data: rows });
});

router.post('/plans', zValidator('json', createPlanSchema), async (c) => {
  const row = await run(() => planner.createPlan(userId(c), c.req.valid('json')));
  return c.json({ success: true, data: row }, 201);
});

router.get('/plans/:planId', async (c) => {
  const plan = await planner.getPlan(userId(c), c.req.param('planId'));
  if (!plan) throw new HTTPException(404, { message: 'Meal plan not found' });
  return c.json({ success: true, data: plan });
});

router.patch('/plans/:planId', zValidator('json', updatePlanSchema), async (c) => {
  const body = c.req.valid('json');
  const row = await run(() =>
    planner.updatePlan(userId(c), c.req.param('planId'), body, expectedVersion(c, body.version)),
  );
  return c.json({ success: true, data: row });
});

router.delete('/plans/:planId', async (c) => {
  const row = await run(() => planner.deletePlan(userId(c), c.req.param('planId')));
  return c.json({ success: true, data: row });
});

// Restore a soft-deleted plan (within the recovery window).
router.post('/plans/:planId/restore', async (c) => {
  const row = await run(() => planner.restorePlan(userId(c), c.req.param('planId')));
  return c.json({ success: true, data: row });
});

// ── Plan items ─────────────────────────────────────────────────────────────

router.post('/plans/:planId/items', zValidator('json', addPlanItemSchema), async (c) => {
  const row = await run(() =>
    planner.addItem(userId(c), c.req.param('planId'), c.req.valid('json')),
  );
  return c.json({ success: true, data: row }, 201);
});

router.patch(
  '/plans/:planId/items/:itemId',
  zValidator('json', updatePlanItemSchema),
  async (c) => {
    const row = await run(() =>
      planner.updateItem(
        userId(c),
        c.req.param('planId'),
        c.req.param('itemId'),
        c.req.valid('json'),
      ),
    );
    return c.json({ success: true, data: row });
  },
);

router.delete('/plans/:planId/items/:itemId', async (c) => {
  const row = await run(() =>
    planner.deleteItem(userId(c), c.req.param('planId'), c.req.param('itemId')),
  );
  return c.json({ success: true, data: row });
});

// ── Shopping list ──────────────────────────────────────────────────────────

router.get('/plans/:planId/shopping-list', async (c) => {
  const row = await run(() => planner.getShoppingList(userId(c), c.req.param('planId')));
  return c.json({ success: true, data: row });
});

router.post('/plans/:planId/shopping-list/regenerate', async (c) => {
  const row = await run(() => planner.regenerateShoppingList(userId(c), c.req.param('planId')));
  return c.json({ success: true, data: row });
});

router.post(
  '/plans/:planId/shopping-list/items',
  zValidator('json', addShoppingItemSchema),
  async (c) => {
    const row = await run(() =>
      planner.addShoppingItem(userId(c), c.req.param('planId'), c.req.valid('json')),
    );
    return c.json({ success: true, data: row }, 201);
  },
);

router.patch(
  '/plans/:planId/shopping-list/items/:itemId',
  zValidator('json', setCheckedSchema),
  async (c) => {
    const row = await run(() =>
      planner.setShoppingItemChecked(
        userId(c),
        c.req.param('planId'),
        c.req.param('itemId'),
        c.req.valid('json').checked,
      ),
    );
    return c.json({ success: true, data: row });
  },
);

router.delete('/plans/:planId/shopping-list/items/:itemId', async (c) => {
  const row = await run(() =>
    planner.deleteShoppingItem(userId(c), c.req.param('planId'), c.req.param('itemId')),
  );
  return c.json({ success: true, data: row });
});

export default router;
