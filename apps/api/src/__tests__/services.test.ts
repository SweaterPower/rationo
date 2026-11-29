import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock @rationo/database module
vi.mock('@rationo/database', () => ({
  getDb: vi.fn(),
  users: {},
  userProfiles: {},
  userLlmConfigs: {},
  chatSessions: {},
  chatMessages: {},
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

describe('LlmConfigService', () => {
  let mockDb: ReturnType<typeof makeMockDb>;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockDb = makeMockDb();
    const { getDb } = await import('@rationo/database');
    (getDb as any).mockReturnValue(mockDb);
  });

  it('getConfig returns null when no config exists', async () => {
    mockDb.select.mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([]),
    });

    const { LlmConfigService } = await import('../services/index');
    const service = new LlmConfigService();

    const config = await service.getConfig('user-1');
    expect(config).toBeNull();
  });

  it('getConfig returns stored config when it exists', async () => {
    mockDb.select.mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([
        {
          id: 'config-1',
          userId: 'user-1',
          provider: 'openai-compatible',
          baseUrl: 'https://api.openai.com/v1',
          modelName: 'gpt-4o',
        },
      ]),
    });

    const { LlmConfigService } = await import('../services/index');
    const service = new LlmConfigService();

    const config = await service.getConfig('user-1');
    expect(config).not.toBeNull();
    expect(config!.provider).toBe('openai-compatible');
    expect(config!.baseUrl).toBe('https://api.openai.com/v1');
  });

  it('upsertConfig inserts when no existing config', async () => {
    // getConfig check returns empty
    mockDb.select.mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([]),
    });
    mockDb.insert.mockReturnValue({
      values: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([
        {
          id: 'config-1',
          provider: 'openai-compatible',
          baseUrl: 'https://api.openai.com/v1',
          modelName: 'gpt-4o',
        },
      ]),
    });

    const { LlmConfigService } = await import('../services/index');
    const service = new LlmConfigService();

    const config = await service.upsertConfig('user-1', {
      provider: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      apiKeyEncrypted: 'encrypted123',
      apiKeyNonce: 'nonce123',
      apiKeyTag: 'tag123',
      modelName: 'gpt-4o',
    });

    expect(config!.id).toBe('config-1');
    expect(mockDb.insert).toHaveBeenCalled();
  });

  it('upsertConfig updates when existing config exists', async () => {
    // getConfig check returns existing config
    mockDb.select.mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([{ id: 'config-1', userId: 'user-1' }]),
    });
    mockDb.update.mockReturnValue({
      set: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([
        {
          id: 'config-1',
          provider: 'openai-compatible',
          baseUrl: 'https://new.api.com/v1',
          modelName: 'gpt-4-turbo',
        },
      ]),
    });

    const { LlmConfigService } = await import('../services/index');
    const service = new LlmConfigService();

    const config = await service.upsertConfig('user-1', {
      provider: 'openai-compatible',
      baseUrl: 'https://new.api.com/v1',
      apiKeyEncrypted: 'new-encrypted',
      apiKeyNonce: 'new-nonce',
      apiKeyTag: 'new-tag',
      modelName: 'gpt-4-turbo',
    });

    expect(config!.baseUrl).toBe('https://new.api.com/v1');
    expect(mockDb.update).toHaveBeenCalled();
  });

  it('deleteConfig soft-deletes the config', async () => {
    mockDb.update.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue(undefined),
      }),
    });

    const { LlmConfigService } = await import('../services/index');
    const service = new LlmConfigService();

    await service.deleteConfig('user-1');
    expect(mockDb.update).toHaveBeenCalled();
  });
});

describe('ChatSessionService', () => {
  let mockDb: ReturnType<typeof makeMockDb>;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockDb = makeMockDb();
    const { getDb } = await import('@rationo/database');
    (getDb as any).mockReturnValue(mockDb);
  });

  it('createSession creates with default context', async () => {
    mockDb.insert.mockReturnValue({
      values: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([
        {
          id: 'session-1',
          userId: 'user-1',
          status: 'suggesting_recipes',
          context: {
            phase: 'suggesting_recipes',
            recipeCounter: 0,
            recipes: {},
            tentativePlan: null,
            appliedPlan: null,
          },
        },
      ]),
    });

    const { ChatSessionService } = await import('../services/index');
    const service = new ChatSessionService();

    const session = await service.createSession('user-1', {});

    expect(session!.id).toBe('session-1');
    expect(session!.status).toBe('suggesting_recipes');
    expect((session as any).context.phase).toBe('suggesting_recipes');
  });

  it('createSession with plan dates', async () => {
    mockDb.insert.mockReturnValue({
      values: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([
        {
          id: 'session-2',
          userId: 'user-1',
          planStartDate: '2026-07-06',
          planEndDate: '2026-07-12',
        },
      ]),
    });

    const { ChatSessionService } = await import('../services/index');
    const service = new ChatSessionService();

    const session = await service.createSession('user-1', {
      planStartDate: '2026-07-06',
      planEndDate: '2026-07-12',
    });

    expect((session as any).planStartDate).toBe('2026-07-06');
    expect((session as any).planEndDate).toBe('2026-07-12');
  });

  it('getSession returns null for missing session', async () => {
    mockDb.select.mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([]),
    });

    const { ChatSessionService } = await import('../services/index');
    const service = new ChatSessionService();

    const session = await service.getSession('non-existent');
    expect(session).toBeNull();
  });

  it('getSession returns session when found', async () => {
    mockDb.select.mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([
        {
          id: 'session-1',
          userId: 'user-1',
          status: 'planning',
        },
      ]),
    });

    const { ChatSessionService } = await import('../services/index');
    const service = new ChatSessionService();

    const session = await service.getSession('session-1');
    expect(session).not.toBeNull();
    expect(session!.status).toBe('planning');
  });

  it('listSessions returns sessions ordered by createdAt desc', async () => {
    mockDb.select.mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockResolvedValue([
        { id: 'session-2', createdAt: new Date('2026-07-08') },
        { id: 'session-1', createdAt: new Date('2026-07-06') },
      ]),
    });

    const { ChatSessionService } = await import('../services/index');
    const service = new ChatSessionService();

    const sessions = await service.listSessions('user-1');
    expect(sessions).toHaveLength(2);
    expect(sessions[0]!.id).toBe('session-2');
  });

  it('updateSession updates and returns the session', async () => {
    mockDb.update.mockReturnValue({
      set: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([
        {
          id: 'session-1',
          status: 'planning',
        },
      ]),
    });

    const { ChatSessionService } = await import('../services/index');
    const service = new ChatSessionService();

    const session = await service.updateSession('session-1', { status: 'planning' });
    expect(session!.status).toBe('planning');
  });

  it('getMessages returns message list', async () => {
    mockDb.select.mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockResolvedValue([
        { id: 'm1', role: 'user', content: 'Hello' },
        { id: 'm2', role: 'assistant', content: 'Hi' },
      ]),
    });

    const { ChatSessionService } = await import('../services/index');
    const service = new ChatSessionService();

    const messages = await service.getMessages('session-1');
    expect(messages).toHaveLength(2);
    expect(messages[0]!.role).toBe('user');
  });

  it('addMessage creates a message', async () => {
    mockDb.insert.mockReturnValue({
      values: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([
        {
          id: 'm1',
          sessionId: 'session-1',
          role: 'user',
          content: 'Hello',
        },
      ]),
    });

    const { ChatSessionService } = await import('../services/index');
    const service = new ChatSessionService();

    const msg = await service.addMessage('session-1', { role: 'user', content: 'Hello' });
    expect(msg!.role).toBe('user');
    expect(msg!.content).toBe('Hello');
  });

  it('addMessage with tool calls', async () => {
    mockDb.insert.mockReturnValue({
      values: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([
        {
          id: 'm2',
          role: 'assistant',
          toolCalls: [{ name: 'search_recipes', args: { query: 'pasta' } }],
        },
      ]),
    });

    const { ChatSessionService } = await import('../services/index');
    const service = new ChatSessionService();

    const msg = await service.addMessage('session-1', {
      role: 'assistant',
      toolCalls: [{ name: 'search_recipes', args: { query: 'pasta' } }],
    });
    expect((msg as any).toolCalls).toBeDefined();
    expect((msg as any).toolCalls[0].name).toBe('search_recipes');
  });
});

describe('MealPlanService', () => {
  let mockDb: ReturnType<typeof makeMockDb>;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockDb = makeMockDb();
    const { getDb } = await import('@rationo/database');
    (getDb as any).mockReturnValue(mockDb);
  });

  it('createMealPlan creates plan with items', async () => {
    // First insert returns the plan
    mockDb.insert.mockReturnValueOnce({
      values: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([
        {
          id: 'plan-1',
          userId: 'user-1',
          title: 'Test Plan',
          startDate: '2026-07-06',
          endDate: '2026-07-12',
          status: 'active',
        },
      ]),
    });
    // Second insert for items
    mockDb.insert.mockReturnValueOnce({
      values: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([]),
    });

    const { MealPlanService } = await import('../services/index');
    const service = new MealPlanService();

    const plan = await service.createMealPlan('user-1', 'session-1', {
      title: 'Test Plan',
      startDate: '2026-07-06',
      endDate: '2026-07-12',
      items: [
        {
          recipeId: 'recipe-uuid-1',
          date: '2026-07-06',
          mealSlot: 'breakfast',
          servingsPlanned: 1,
        },
      ],
    });

    expect(plan!.id).toBe('plan-1');
    expect(plan!.status).toBe('active');
    expect(mockDb.insert).toHaveBeenCalledTimes(2);
  });

  it('createMealPlan creates plan without items', async () => {
    mockDb.insert.mockReturnValue({
      values: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue([
        {
          id: 'plan-2',
          title: 'Empty Plan',
          startDate: '2026-07-06',
          endDate: '2026-07-06',
        },
      ]),
    });

    const { MealPlanService } = await import('../services/index');
    const service = new MealPlanService();

    const plan = await service.createMealPlan('user-1', 'session-1', {
      startDate: '2026-07-06',
      endDate: '2026-07-06',
    });

    expect(plan!.id).toBe('plan-2');
  });

  it('getMealPlan returns null for missing plan', async () => {
    mockDb.select.mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([]),
    });

    const { MealPlanService } = await import('../services/index');
    const service = new MealPlanService();

    const plan = await service.getMealPlan('non-existent');
    expect(plan).toBeNull();
  });

  it('getMealPlanWithItems returns plan with items', async () => {
    // First select for plan
    mockDb.select.mockReturnValueOnce({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([
        {
          id: 'plan-1',
          title: 'My Plan',
          startDate: '2026-07-06',
          endDate: '2026-07-06',
        },
      ]),
    });
    // Second select for items
    mockDb.select.mockReturnValueOnce({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockResolvedValue([
        {
          id: 'item-1',
          mealPlanId: 'plan-1',
          recipeId: 'recipe-1',
          date: '2026-07-06',
          mealSlot: 'breakfast',
        },
        {
          id: 'item-2',
          mealPlanId: 'plan-1',
          recipeId: 'recipe-2',
          date: '2026-07-06',
          mealSlot: 'lunch',
        },
      ]),
    });

    const { MealPlanService } = await import('../services/index');
    const service = new MealPlanService();

    const result = await service.getMealPlanWithItems('plan-1');
    expect(result).not.toBeNull();
    expect((result as any).items).toHaveLength(2);
    expect((result as any).items[0]!.mealSlot).toBe('breakfast');
  });

  it('getMealPlanWithItems returns null when plan not found', async () => {
    mockDb.select.mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([]),
    });

    const { MealPlanService } = await import('../services/index');
    const service = new MealPlanService();

    const result = await service.getMealPlanWithItems('non-existent');
    expect(result).toBeNull();
  });

  it('listMealPlans returns user plans', async () => {
    mockDb.select.mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockResolvedValue([
        { id: 'plan-2', title: 'Plan 2', createdAt: new Date('2026-07-08') },
        { id: 'plan-1', title: 'Plan 1', createdAt: new Date('2026-07-06') },
      ]),
    });

    const { MealPlanService } = await import('../services/index');
    const service = new MealPlanService();

    const plans = await service.listMealPlans('user-1');
    expect(plans).toHaveLength(2);
    expect(plans[0]!.title).toBe('Plan 2');
  });
});
