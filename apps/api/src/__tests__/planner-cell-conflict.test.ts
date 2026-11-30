import { describe, it, expect } from 'vitest';
import {
  mapCellConstraintError,
  PlannerError,
  CELL_UNIQUE_CONSTRAINT,
} from '../planner/service.js';

/**
 * Unit tests for the DB-level half of the cell-uniqueness rule: when two
 * requests race past the friendly pre-check, the partial unique index fires and
 * the driver surfaces Postgres error `23505`. Only that one constraint may be
 * translated into a 409 — any other unique violation must stay a 500-class bug.
 */
describe('mapCellConstraintError', () => {
  it('turns a bare Postgres unique violation on the cell index into a 409', () => {
    const err = Object.assign(new Error('duplicate key value'), {
      name: 'PostgresError',
      code: '23505',
      constraint_name: CELL_UNIQUE_CONSTRAINT,
    });

    const mapped = mapCellConstraintError(err);

    expect(mapped).toBeInstanceOf(PlannerError);
    expect((mapped as PlannerError).status).toBe(409);
    expect((mapped as PlannerError).message).toMatch(/slot already has a meal/i);
  });

  it('reads the driver error when Drizzle wraps it in a cause', () => {
    const err = new Error('Failed query: insert into "meal_plan_items"');
    (err as any).cause = { code: '23505', constraint_name: CELL_UNIQUE_CONSTRAINT };

    const mapped = mapCellConstraintError(err);

    expect(mapped).toBeInstanceOf(PlannerError);
    expect((mapped as PlannerError).status).toBe(409);
  });

  it('treats a 23505 with no constraint name as a cell conflict', () => {
    // Older drivers omit the constraint; the only unique index we write through
    // on plan items is the cell one, so staying lenient here avoids a 500.
    const mapped = mapCellConstraintError({ code: '23505' });
    expect(mapped).toBeInstanceOf(PlannerError);
    expect((mapped as PlannerError).status).toBe(409);
  });

  it('leaves a different unique violation alone', () => {
    const err = { code: '23505', constraint_name: 'users_email_unique' };
    expect(mapCellConstraintError(err)).toBe(err);
  });

  it('leaves non-unique-violation errors alone', () => {
    const err = { code: '23503', constraint_name: 'meal_plan_items_recipe_id_fk' };
    expect(mapCellConstraintError(err)).toBe(err);
    const plain = new Error('boom');
    expect(mapCellConstraintError(plain)).toBe(plain);
    expect(mapCellConstraintError(null)).toBe(null);
  });
});
