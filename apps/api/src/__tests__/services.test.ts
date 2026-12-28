import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock @rationo/database module
vi.mock('@rationo/database', () => ({
  getDb: vi.fn(),
  users: {},
  userProfiles: {},
  recipes: {},
  mealPlans: {},
  mealPlanItems: {},
}));

vi.mock('drizzle-orm', () => ({
  eq: vi.fn((a: any, b: any) => ({ op: 'eq', a, b })),
  and: vi.fn((...args: any[]) => ({ op: 'and', args })),
  desc: vi.fn((a: any) => ({ op: 'desc', a })),
  isNull: vi.fn((a: any) => ({ op: 'isNull', a })),
}));

vi.mock('../middleware/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

function makeMockDb() {
  const mockQuery = {
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    values: vi.fn().mockReturnThis(),
    set: vi.fn().mockReturnThis(),
    returning: vi.fn().mockResolvedValue([]),
    insert: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    delete: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    $dynamic: vi.fn().mockReturnThis(),
  };

  // Make .from() return the mockQuery itself so chaining works
  mockQuery.from.mockReturnValue(mockQuery);
  mockQuery.where.mockReturnValue(mockQuery);
  mockQuery.orderBy.mockReturnValue(mockQuery);
  mockQuery.values.mockReturnValue(mockQuery);
  mockQuery.set.mockReturnValue(mockQuery);
  mockQuery.insert.mockReturnValue(mockQuery);
  mockQuery.update.mockReturnValue(mockQuery);
  mockQuery.delete.mockReturnValue(mockQuery);
  mockQuery.select.mockReturnValue(mockQuery);
  mockQuery.$dynamic.mockReturnValue(mockQuery);

  return mockQuery;
}

describe('UserProfileService', () => {
  let mockDb: ReturnType<typeof makeMockDb>;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockDb = makeMockDb();
    const { getDb } = await import('@rationo/database');
    (getDb as any).mockReturnValue(mockDb);
  });

  it('getProfile returns null when no profile exists', async () => {
    mockDb.where.mockReturnValue(mockDb);
    mockDb.$dynamic.mockReturnValue(mockDb);
    // Simulate empty result
    const mockSelect = vi.fn().mockResolvedValue([]);
    mockDb.select.mockReturnValue({
      from: vi
        .fn()
        .mockReturnValue({ where: vi.fn().mockReturnThis(), $dynamic: vi.fn().mockReturnThis() }),
    });
    mockDb.select = mockSelect;
    mockDb.from.mockReturnValue({ where: vi.fn().mockResolvedValue([]) });

    // Direct approach: mock the entire chain
    const chain = { from: vi.fn().mockReturnThis(), where: vi.fn().mockResolvedValue([]) };
    mockDb.select.mockReturnValue(chain);

    const { UserProfileService } = await import('../services/index');
    const service = new UserProfileService();

    const profile = await service.getProfile('user-1');
    expect(profile).toBeNull();
  });

  it('getProfile returns profile when it exists', async () => {
    const chain = {
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([
        {
          id: 'profile-1',
          userId: 'user-1',
          dietaryRestrictions: ['Vegetarian'],
          mealsPerDay: 3,
        },
      ]),
    };
    mockDb.select.mockReturnValue(chain);

    const { UserProfileService } = await import('../services/index');
    const service = new UserProfileService();

    const profile = await service.getProfile('user-1');
    expect(profile).not.toBeNull();
    expect(profile!.dietaryRestrictions).toContain('Vegetarian');
    expect(profile!.mealsPerDay).toBe(3);
  });

  it('updateProfile creates a new profile when none exists', async () => {
    // First call (getProfile check) returns empty
    const getProfileChain = {
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([]),
    };
    // Second call (insert returning)
    const insertChain = {
      values: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([
        {
          id: 'profile-1',
          userId: 'user-1',
          dietaryRestrictions: ['Vegan'],
          mealsPerDay: 3,
        },
      ]),
    };

    mockDb.select.mockReturnValue(getProfileChain);
    mockDb.insert.mockReturnValue(insertChain);

    const { UserProfileService } = await import('../services/index');
    const service = new UserProfileService();

    const profile = await service.updateProfile('user-1', {
      dietaryRestrictions: ['Vegan'],
      mealsPerDay: 3,
    } as any);

    expect(profile!.dietaryRestrictions).toContain('Vegan');
    expect(mockDb.insert).toHaveBeenCalled();
  });

  it('updateProfile updates existing profile', async () => {
    const getProfileChain = {
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([
        {
          id: 'profile-1',
          userId: 'user-1',
        },
      ]),
    };
    const updateChain = {
      set: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([
        {
          id: 'profile-1',
          userId: 'user-1',
          dietaryRestrictions: ['Gluten-Free'],
        },
      ]),
    };

    mockDb.select.mockReturnValue(getProfileChain);
    mockDb.update.mockReturnValue(updateChain);

    const { UserProfileService } = await import('../services/index');
    const service = new UserProfileService();

    const profile = await service.updateProfile('user-1', {
      dietaryRestrictions: ['Gluten-Free'],
    } as any);

    expect(profile!.dietaryRestrictions).toContain('Gluten-Free');
    expect(mockDb.update).toHaveBeenCalled();
  });
});
