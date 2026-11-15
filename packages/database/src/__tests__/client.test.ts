import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('postgres', () => {
  const mockSql = vi.fn();
  (mockSql as any).end = vi.fn().mockResolvedValue(undefined);
  return { default: vi.fn(() => mockSql) };
});

vi.mock('drizzle-orm/postgres-js', () => ({
  drizzle: vi.fn(() => ({})),
}));

vi.mock('drizzle-orm/postgres-js/migrator', () => ({
  migrate: vi.fn().mockResolvedValue(undefined),
}));

describe('database client', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    const { closeDb } = await import('../client');
    closeDb();
  });

  it('getDb requires DATABASE_URL', async () => {
    delete process.env.DATABASE_URL;
    const { getDb } = await import('../client');
    expect(() => getDb()).toThrow('DATABASE_URL');
  });

  it('getDb creates connection with env URL', async () => {
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/testdb';
    const { getDb, closeDb } = await import('../client');
    closeDb();
    const { default: postgres } = await import('postgres');
    const { drizzle } = await import('drizzle-orm/postgres-js');

    const db = getDb();
    expect(postgres).toHaveBeenCalledWith('postgres://user:pass@localhost:5432/testdb', {
      max: 10,
      prepare: false,
    });
    expect(drizzle).toHaveBeenCalled();
    expect(db).toBeDefined();
  });

  it('getDb uses custom URL parameter', async () => {
    const { getDb, closeDb } = await import('../client');
    closeDb();
    const { default: postgres } = await import('postgres');

    const db = getDb('postgres://custom:url@localhost:5432/mydb');
    expect(db).toBeDefined();
    expect(postgres).toHaveBeenCalledWith(
      'postgres://custom:url@localhost:5432/mydb',
      expect.any(Object),
    );
  });

  it('getDb returns cached connection on subsequent calls', async () => {
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/testdb';
    const { getDb, closeDb } = await import('../client');
    closeDb();
    const { default: postgres } = await import('postgres');

    const db1 = getDb();
    const db2 = getDb();

    expect(db1).toBeDefined();
    expect(db2).toBeDefined();
    expect(db1).toBe(db2); // Same reference
    expect(postgres).toHaveBeenCalledTimes(1); // Only called once
  });

  it('closeDb resets the connection', async () => {
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/testdb';
    const { getDb, closeDb } = await import('../client.js');
    closeDb();
    const { default: postgres } = await import('postgres');

    const db1 = getDb();
    expect(db1).toBeDefined();
    closeDb();
    const db2 = getDb();

    expect(db2).toBeDefined();
    expect(postgres).toHaveBeenCalledTimes(2); // Called again after reset
  });
});

describe('runMigration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('requires DATABASE_URL', async () => {
    delete process.env.DATABASE_URL;
    const { runMigration } = await import('../migrate');
    await expect(runMigration()).rejects.toThrow('DATABASE_URL');
  });

  it('runs migration with env URL', async () => {
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/testdb';
    const { runMigration } = await import('../migrate');
    const { default: postgres } = await import('postgres');
    const { migrate } = await import('drizzle-orm/postgres-js/migrator');

    await runMigration();

    expect(postgres).toHaveBeenCalledWith('postgres://user:pass@localhost:5432/testdb', { max: 1 });
    expect(migrate).toHaveBeenCalled();
  });

  it('uses custom URL parameter', async () => {
    const { runMigration } = await import('../migrate');
    const { default: postgres } = await import('postgres');

    await runMigration('postgres://custom:url@localhost:5432/mydb');
    expect(postgres).toHaveBeenCalledWith('postgres://custom:url@localhost:5432/mydb', { max: 1 });
  });

  it('closes connection after migration', async () => {
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/testdb';
    const { runMigration } = await import('../migrate');
    const postgresModule = await import('postgres');
    const mockSql = postgresModule.default('postgres://user:pass@localhost:5432/testdb');

    await runMigration();
    expect(mockSql.end).toHaveBeenCalled();
  });
});
