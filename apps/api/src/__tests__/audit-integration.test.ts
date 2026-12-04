import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';

/**
 * Audit trail integration — real Postgres, full middleware stack.
 *
 * This is the accept case for R-5.2: "update recipe → row with before/after".
 * It runs against a REAL database and is skipped automatically when no
 * database URL is available (same convention as planner-cells.test.ts).
 */
const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const describeIf = TEST_DB_URL ? describe : describe.skip;

describeIf('audit trail (integration, real Postgres)', () => {
  const TEST_USER_ID = '00000000-0000-4000-a000-0000000000cc';
  let schema: any;
  let db: any;
  let createdRecipeId: string | undefined;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB_URL;
    const database = await import('@rationo/database');
    schema = database;
    try {
      await database.runMigration();
    } catch {
      // schema already present locally
    }
    db = database.getDb();
    const { UserService } = await import('../services/index.js');
    await new UserService().ensureUser(TEST_USER_ID, 'audit@rationo.test');
  });

  afterAll(async () => {
    if (db) {
      await db.delete(schema.entityChanges).where(eq(schema.entityChanges.userId, TEST_USER_ID));
      if (createdRecipeId) {
        await db.delete(schema.recipes).where(eq(schema.recipes.id, createdRecipeId));
      }
      await db.delete(schema.users).where(eq(schema.users.id, TEST_USER_ID));
    }
    if (schema?.closeDb) schema.closeDb();
  });

  it('update recipe → entity_changes row with before/after', async () => {
    const { auditTrail } = await import('../middleware/audit.js');
    const { default: plannerRoutes } = await import('../routes/planner.js');
    const { errorHandler } = await import('../middleware/error.js');

    const app = new Hono();
    app.use('*', async (c, next) => {
      c.set('userId' as never, TEST_USER_ID as never);
      c.set('actor' as never, 'user' as never);
      await next();
    });
    app.use('/api/planner/*', auditTrail());
    app.route('/api/planner', plannerRoutes);
    app.onError(errorHandler);

    // Create a recipe through the API (also audited, as `create`).
    const createRes = await app.request('/api/planner/recipes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Audit Recipe', servings: 2 }),
    });
    expect(createRes.status).toBe(201);
    const created = ((await createRes.json()) as any).data;
    createdRecipeId = created.id;

    // Update it — this is the accept case.
    const updateRes = await app.request(`/api/planner/recipes/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Audit Recipe Renamed' }),
    });
    expect(updateRes.status).toBe(200);

    const rows = await db
      .select()
      .from(schema.entityChanges)
      .where(eq(schema.entityChanges.entityId, created.id));

    expect(rows).toHaveLength(2); // create + update
    const [createRow, updateRow] = rows;
    expect(createRow.action).toBe('create');
    expect(createRow.before).toBeNull();
    expect((createRow.after as any).title).toBe('Audit Recipe');

    expect(updateRow.action).toBe('update');
    expect(updateRow.entityType).toBe('recipe');
    expect(updateRow.userId).toBe(TEST_USER_ID);
    expect(updateRow.actor).toBe('user');
    expect((updateRow.before as any).title).toBe('Audit Recipe');
    expect((updateRow.after as any).title).toBe('Audit Recipe Renamed');
    expect((updateRow.after as any).version).toBeGreaterThan((updateRow.before as any).version);
    expect(updateRow.createdAt).toBeTruthy();
    expect(updateRow.id).toBeTruthy();
  });
});
