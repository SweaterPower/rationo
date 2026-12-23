import { createMiddleware } from 'hono/factory';
import { and, eq, isNull } from 'drizzle-orm';
import {
  getDb,
  entityChanges,
  recipes,
  mealPlans,
  mealPlanItems,
  shoppingListItems,
} from '@rationo/database';
import { requestLogger } from './request-context.js';

/**
 * Audit trail — one `entity_changes` row per planner mutation
 * (`docs/llm-agent-contract.md` §8, `docs/architecture.md` §9.4).
 *
 * The middleware runs around the mutating planner routes: it snapshots the
 * entity before the handler (so `before` is honest even for deletes), lets the
 * handler do its work, and on a 2xx response writes the row with the state the
 * client received as `after`. Failed mutations (400/404/409) change nothing and
 * are therefore not recorded.
 *
 * The write is best-effort: a broken audit insert must not turn a successful
 * mutation into a 500 — the mutation already happened. Failures are logged as
 * warnings so they are visible instead of silent.
 *
 * Registered after `idempotency()` in the middleware chain: an idempotent
 * replay short-circuits before this middleware runs, so a replayed request is
 * not audited twice — it mutated nothing the second time.
 */

/** What happened to the entity (column `action`). */
export type AuditAction = 'create' | 'update' | 'delete' | 'restore';

/** Entities the planner mutates (column `entity_type`). */
export type AuditEntityType =
  'recipe' | 'meal_plan' | 'meal_plan_item' | 'shopping_list' | 'shopping_list_item';

interface MutationRoute {
  entityType: AuditEntityType;
  action: AuditAction;
  /** Entity id taken from the path; empty for creates (id comes from the response). */
  entityId?: string;
  planId?: string;
}

const UUID = '([0-9a-f-]{36})';
const PATH_PREFIX = '/api/planner';

const MUTATIONS: Array<{ pattern: RegExp; route: (m: RegExpMatchArray) => MutationRoute }> = [
  {
    pattern: new RegExp(`^${PATH_PREFIX}/recipes$`),
    route: () => ({ entityType: 'recipe', action: 'create' }),
  },
  {
    pattern: new RegExp(`^${PATH_PREFIX}/recipes/${UUID}$`),
    route: (m) => ({ entityType: 'recipe', action: 'update', entityId: m[1] }),
  },
  {
    // DELETE on the same path — matched by method below.
    pattern: new RegExp(`^${PATH_PREFIX}/recipes/${UUID}$`),
    route: (m) => ({ entityType: 'recipe', action: 'delete', entityId: m[1] }),
  },
  {
    pattern: new RegExp(`^${PATH_PREFIX}/plans$`),
    route: () => ({ entityType: 'meal_plan', action: 'create' }),
  },
  {
    pattern: new RegExp(`^${PATH_PREFIX}/plans/${UUID}$`),
    route: (m) => ({ entityType: 'meal_plan', action: 'update', entityId: m[1] }),
  },
  {
    pattern: new RegExp(`^${PATH_PREFIX}/plans/${UUID}$`),
    route: (m) => ({ entityType: 'meal_plan', action: 'delete', entityId: m[1] }),
  },
  {
    pattern: new RegExp(`^${PATH_PREFIX}/plans/${UUID}/restore$`),
    route: (m) => ({ entityType: 'meal_plan', action: 'restore', entityId: m[1] }),
  },
  {
    pattern: new RegExp(`^${PATH_PREFIX}/plans/${UUID}/items$`),
    route: (m) => ({ entityType: 'meal_plan_item', action: 'create', planId: m[1] }),
  },
  {
    pattern: new RegExp(`^${PATH_PREFIX}/plans/${UUID}/items/${UUID}$`),
    route: (m) => ({
      entityType: 'meal_plan_item',
      action: 'update',
      planId: m[1],
      entityId: m[2],
    }),
  },
  {
    pattern: new RegExp(`^${PATH_PREFIX}/plans/${UUID}/items/${UUID}$`),
    route: (m) => ({
      entityType: 'meal_plan_item',
      action: 'delete',
      planId: m[1],
      entityId: m[2],
    }),
  },
  {
    // Regeneration rewrites the whole list: one row for the list itself.
    pattern: new RegExp(`^${PATH_PREFIX}/plans/${UUID}/shopping-list/regenerate$`),
    route: (m) => ({ entityType: 'shopping_list', action: 'update', planId: m[1], entityId: m[1] }),
  },
  {
    pattern: new RegExp(`^${PATH_PREFIX}/plans/${UUID}/shopping-list/items$`),
    route: (m) => ({ entityType: 'shopping_list_item', action: 'create', planId: m[1] }),
  },
  {
    pattern: new RegExp(`^${PATH_PREFIX}/plans/${UUID}/shopping-list/items/${UUID}$`),
    route: (m) => ({
      entityType: 'shopping_list_item',
      action: 'update',
      planId: m[1],
      entityId: m[2],
    }),
  },
  {
    pattern: new RegExp(`^${PATH_PREFIX}/plans/${UUID}/shopping-list/items/${UUID}$`),
    route: (m) => ({
      entityType: 'shopping_list_item',
      action: 'delete',
      planId: m[1],
      entityId: m[2],
    }),
  },
];

/**
 * Map a request onto its mutation route. `update`/`delete` share a path, so the
 * method decides the action: PATCH → update, DELETE → delete.
 */
export function matchMutation(method: string, path: string): MutationRoute | null {
  if (method !== 'POST' && method !== 'PATCH' && method !== 'DELETE') return null;
  for (const { pattern, route } of MUTATIONS) {
    const m = path.match(pattern);
    if (!m) continue;
    const resolved = route(m);
    if (method === 'DELETE' && resolved.action === 'update')
      return { ...resolved, action: 'delete' };
    if (method !== 'DELETE' && resolved.action === 'delete') continue;
    return resolved;
  }
  return null;
}

/** Read the entity as it is right now, owner-scoped (soft-deleted rows included:
 *  a `restore` needs the state it restores *from*). */
async function loadSnapshot(
  route: MutationRoute,
  userId: string,
  entityId: string,
): Promise<unknown> {
  const db = getDb();
  switch (route.entityType) {
    case 'recipe': {
      const rows = await db
        .select()
        .from(recipes)
        .where(and(eq(recipes.id, entityId), eq(recipes.userId, userId)))
        .limit(1);
      return rows[0] ?? null;
    }
    case 'meal_plan': {
      const rows = await db
        .select()
        .from(mealPlans)
        .where(and(eq(mealPlans.id, entityId), eq(mealPlans.userId, userId)))
        .limit(1);
      return rows[0] ?? null;
    }
    case 'meal_plan_item': {
      const rows = await db
        .select()
        .from(mealPlanItems)
        .where(and(eq(mealPlanItems.id, entityId), eq(mealPlanItems.mealPlanId, route.planId!)))
        .limit(1);
      return rows[0] ?? null;
    }
    case 'shopping_list_item': {
      const rows = await db
        .select()
        .from(shoppingListItems)
        .where(
          and(eq(shoppingListItems.id, entityId), eq(shoppingListItems.mealPlanId, route.planId!)),
        )
        .limit(1);
      return rows[0] ?? null;
    }
    case 'shopping_list': {
      const rows = await db
        .select()
        .from(shoppingListItems)
        .where(
          and(eq(shoppingListItems.mealPlanId, route.planId!), isNull(shoppingListItems.deletedAt)),
        );
      return { planId: route.planId, items: rows };
    }
  }
}

/** The row the client received (`{ success, data }`), or null when unreadable. */
async function responseData(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const body = (await res.clone().json()) as { data?: Record<string, unknown> };
    return body?.data ?? null;
  } catch {
    return null;
  }
}

export interface AuditRecord {
  userId: string | null;
  entityType: AuditEntityType;
  entityId: string;
  action: AuditAction;
  actor: string;
  before: unknown;
  after: unknown;
}

export async function writeAudit(record: AuditRecord): Promise<void> {
  const db = getDb();
  await db.insert(entityChanges).values({
    userId: record.userId,
    entityType: record.entityType,
    entityId: record.entityId,
    action: record.action,
    actor: record.actor,
    before: record.before ?? null,
    after: record.after ?? null,
  });
}

/**
 * Middleware factory. `actor` is set by the auth middleware (`agent:<id>` for
 * bearer callers, `user` for the dev header); `user_id` is the owner.
 */
export function auditTrail() {
  return createMiddleware<{ Variables: { userId: string; actor?: string } }>(async (c, next) => {
    const log = requestLogger(c);
    const route = matchMutation(c.req.method, c.req.path);
    if (!route) {
      await next();
      return;
    }

    const userId = c.get('userId');
    const actor = c.get('actor') ?? 'user';
    const pathEntityId = route.entityId;

    let before: unknown = null;
    if (route.action !== 'create' && pathEntityId) {
      try {
        before = await loadSnapshot(route, userId, pathEntityId);
      } catch (err) {
        log.warn({ err, path: c.req.path }, 'Audit trail: before-snapshot failed');
      }
    }

    await next();

    if (c.res.status < 200 || c.res.status >= 300) return;

    try {
      const data = route.action === 'delete' ? null : await responseData(c.res);
      const entityId = pathEntityId ?? (data?.id as string | undefined);
      if (!entityId) {
        log.warn({ path: c.req.path }, 'Audit trail: no entity id, row skipped');
        return;
      }
      await writeAudit({
        userId: userId ?? null,
        entityType: route.entityType,
        entityId,
        action: route.action,
        actor,
        before,
        after: data,
      });
    } catch (err) {
      // Best-effort: the mutation already succeeded and must not fail because
      // the audit insert did.
      log.warn({ err, path: c.req.path }, 'Audit trail write failed');
    }
  });
}
