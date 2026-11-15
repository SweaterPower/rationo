import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the API client
const mockCreateSession = vi.fn();
const mockListSessions = vi.fn();
const mockGetSession = vi.fn();
const mockSendMessageStream = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    createSession: mockCreateSession,
    listSessions: mockListSessions,
    getSession: mockGetSession,
    sendMessageStream: mockSendMessageStream,
    updateSessionContext: vi.fn().mockResolvedValue({ success: true }),
    validateBatch: vi.fn().mockResolvedValue({ success: false }),
    getValidationStatus: vi.fn().mockResolvedValue({ success: true, data: { status: 'unknown' } }),
    rejectRecipeFeedback: vi.fn(),
  },
}));

describe('AppState store', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset the store by re-importing
    vi.resetModules();
  });

  it('sets LLM config flag', async () => {
    const { useAppStore } = await import('../app-store');
    useAppStore.getState().setHasLlmConfig(true);
    expect(useAppStore.getState().hasLlmConfig).toBe(true);

    useAppStore.getState().setHasLlmConfig(false);
    expect(useAppStore.getState().hasLlmConfig).toBe(false);
  });

  it('sets active session id', async () => {
    const { useAppStore } = await import('../app-store');
    expect(useAppStore.getState().activeSessionId).toBeNull();

    useAppStore.getState().setActiveSession('session-1');
    expect(useAppStore.getState().activeSessionId).toBe('session-1');
  });

  it('sets error state', async () => {
    const { useAppStore } = await import('../app-store');
    useAppStore.getState().setError('Something went wrong');
    expect(useAppStore.getState().error).toBe('Something went wrong');

    useAppStore.getState().setError(null);
    expect(useAppStore.getState().error).toBeNull();
  });

  it('manages streaming message', async () => {
    const { useAppStore } = await import('../app-store');
    expect(useAppStore.getState().streamingMessage).toBeNull();

    useAppStore.getState().setStreamingMessage('Hello');
    expect(useAppStore.getState().streamingMessage).toBe('Hello');

    useAppStore.getState().appendToStreamingMessage(' world');
    expect(useAppStore.getState().streamingMessage).toBe('Hello world');
  });

  it('creates a new session and adds it to the list', async () => {
    mockCreateSession.mockResolvedValueOnce({
      success: true,
      data: {
        id: 'new-session-1',
        status: 'suggesting_recipes',
        context: {
          phase: 'suggesting_recipes',
          recipeCounter: 0,
          recipes: {},
          tentativePlan: null,
          appliedPlan: null,
        },
      },
    });

    const { useAppStore } = await import('../app-store');
    expect(useAppStore.getState().sessions).toHaveLength(0);

    await useAppStore.getState().createSession();

    expect(useAppStore.getState().sessions).toHaveLength(1);
    expect(useAppStore.getState().sessions[0]!.id).toBe('new-session-1');
    expect(useAppStore.getState().sessions[0]!.status).toBe('suggesting_recipes');
    expect(useAppStore.getState().activeSessionId).toBe('new-session-1');
  });

  it('handles createSession failure', async () => {
    mockCreateSession.mockResolvedValueOnce({
      success: false,
      error: 'No LLM configured',
    });

    const { useAppStore } = await import('../app-store');
    await useAppStore.getState().createSession();

    expect(useAppStore.getState().sessions).toHaveLength(0);
    expect(useAppStore.getState().error).toBe('No LLM configured');
  });

  it('loads session list from API', async () => {
    mockListSessions.mockResolvedValueOnce({
      success: true,
      data: [
        { id: 's1', status: 'suggesting_recipes', context: {} },
        { id: 's2', status: 'planning', context: { phase: 'planning' } },
      ],
    });

    const { useAppStore } = await import('../app-store');
    await useAppStore.getState().loadSessions();

    expect(useAppStore.getState().sessions).toHaveLength(2);
    expect(useAppStore.getState().sessions[0]!.id).toBe('s1');
  });

  it('adds a recipe to the active session context', async () => {
    const { useAppStore } = await import('../app-store');
    // Manually set up a session
    useAppStore.setState({
      sessions: [
        {
          id: 'session-1',
          status: 'suggesting_recipes',
          context: {
            phase: 'suggesting_recipes',
            recipeCounter: 0,
            recipes: {},
            tentativePlan: null,
            appliedPlan: null,
          },
          messages: [],
          tabState: { activeTab: 'chat', recipesEnabled: false, mealPlanEnabled: false },
        },
      ],
      activeSessionId: 'session-1',
    });

    const recipe: import('@rationo/shared').ParsedRecipe = {
      id: 'recipe_1',
      title: 'Test Recipe',
      source: 'llm_generated',
      servings: 4,
      prep_time: 10,
      cook_time: 20,
      calories: 400,
      protein: '25g',
      fat: '15g',
      carbs: '40g',
      tags: ['healthy'],
      ingredients: ['1 cup flour', '2 eggs'],
      instructions: ['Mix', 'Cook'],
      status: 'pending',
    };

    useAppStore.getState().addRecipe(recipe);

    const state = useAppStore.getState();
    const sessionRecipes = state.sessions[0]!.context!.recipes;
    expect(Object.keys(sessionRecipes)).toHaveLength(1);
    expect(sessionRecipes['recipe_1']!.title).toBe('Test Recipe');
    expect(state.sessions[0]!.tabState.recipesEnabled).toBe(true);
  });

  it('updates an existing recipe in context', async () => {
    const { useAppStore } = await import('../app-store');
    useAppStore.setState({
      sessions: [
        {
          id: 'session-1',
          status: 'suggesting_recipes',
          context: {
            phase: 'suggesting_recipes',
            recipeCounter: 1,
            recipes: {
              recipe_1: {
                id: 'recipe_1',
                title: 'Original',
                source: 'llm_generated' as const,
                servings: 4,
                prep_time: 10,
                cook_time: 20,
                calories: 400,
                protein: '25g',
                fat: '15g',
                carbs: '40g',
                tags: [],
                ingredients: [],
                instructions: [],
                status: 'pending' as const,
              },
            },
            tentativePlan: null,
            appliedPlan: null,
          },
          messages: [],
          tabState: { activeTab: 'chat', recipesEnabled: true, mealPlanEnabled: false },
        },
      ],
      activeSessionId: 'session-1',
    });

    useAppStore.getState().updateRecipe({
      id: 'recipe_1',
      title: 'Updated Recipe',
      source: 'llm_generated' as const,
      servings: 4,
      prep_time: 10,
      cook_time: 20,
      calories: 450,
      protein: '30g',
      fat: '15g',
      carbs: '40g',
      tags: [],
      ingredients: [],
      instructions: [],
      status: 'validated' as const,
      nutritionValidated: {
        calories: 450,
        protein: 30,
        fat: 15,
        carbs: 40,
        fiber: 5,
        sugar: 2,
        sodium: 300,
        source: 'usda' as const,
        confidence: 'high' as const,
      },
    });

    const updated = useAppStore.getState().sessions[0]!.context!.recipes['recipe_1']!;
    expect(updated.title).toBe('Updated Recipe');
    expect(updated.calories).toBe(450);
    expect(updated.status).toBe('validated');
    expect(updated.nutritionValidated!.source).toBe('usda');
  });

  it('removes a recipe from context and disables recipes tab when empty', async () => {
    const { useAppStore } = await import('../app-store');
    useAppStore.setState({
      sessions: [
        {
          id: 'session-1',
          status: 'suggesting_recipes',
          context: {
            phase: 'suggesting_recipes',
            recipeCounter: 2,
            recipes: {
              recipe_1: {
                id: 'recipe_1',
                title: 'Recipe 1',
                source: 'llm_generated' as const,
                servings: 2,
                prep_time: 5,
                cook_time: 10,
                calories: 200,
                protein: '10g',
                fat: '5g',
                carbs: '20g',
                tags: [],
                ingredients: [],
                instructions: [],
                status: 'pending' as const,
              },
            },
            tentativePlan: null,
            appliedPlan: null,
          },
          messages: [],
          tabState: { activeTab: 'chat', recipesEnabled: true, mealPlanEnabled: false },
        },
      ],
      activeSessionId: 'session-1',
    });

    useAppStore.getState().removeRecipe('recipe_1');

    const remaining = useAppStore.getState().sessions[0]!.context!.recipes;
    expect(Object.keys(remaining)).toHaveLength(0);
    expect(useAppStore.getState().sessions[0]!.tabState.recipesEnabled).toBe(false);
  });

  it('sets and applies tentative plans', async () => {
    const { useAppStore } = await import('../app-store');
    useAppStore.setState({
      sessions: [
        {
          id: 'session-1',
          status: 'suggesting_recipes',
          context: {
            phase: 'suggesting_recipes',
            recipeCounter: 0,
            recipes: {},
            tentativePlan: null,
            appliedPlan: null,
          },
          messages: [],
          tabState: { activeTab: 'chat', recipesEnabled: false, mealPlanEnabled: false },
        },
      ],
      activeSessionId: 'session-1',
    });

    const plan: import('@rationo/shared').TentativeMealPlan = {
      start_date: '2026-07-06',
      end_date: '2026-07-08',
      days: [
        {
          date: '2026-07-06',
          meals: [{ date: '2026-07-06', slot: 'breakfast', recipe_id: 'recipe_1', servings: 1 }],
        },
      ],
    };

    useAppStore.getState().setTentativePlan(plan);
    expect(useAppStore.getState().sessions[0]!.context!.tentativePlan).toEqual(plan);

    useAppStore.getState().setAppliedPlan(plan);
    expect(useAppStore.getState().sessions[0]!.context!.appliedPlan).toEqual(plan);
    expect(useAppStore.getState().sessions[0]!.tabState.mealPlanEnabled).toBe(true);
  });

  it('moves a meal between slots (swap)', async () => {
    const { useAppStore } = await import('../app-store');
    useAppStore.setState({
      sessions: [
        {
          id: 'session-1',
          status: 'planning',
          context: {
            phase: 'planning',
            recipeCounter: 2,
            recipes: {},
            tentativePlan: {
              start_date: '2026-07-06',
              end_date: '2026-07-06',
              days: [
                {
                  date: '2026-07-06',
                  meals: [
                    { date: '2026-07-06', slot: 'breakfast', recipe_id: 'recipe_1', servings: 1 },
                    { date: '2026-07-06', slot: 'lunch', recipe_id: 'recipe_2', servings: 1 },
                  ],
                },
              ],
            },
            appliedPlan: null,
          },
          messages: [],
          tabState: { activeTab: 'chat', recipesEnabled: true, mealPlanEnabled: false },
        },
      ],
      activeSessionId: 'session-1',
    });

    // Move lunch to breakfast (swap)
    useAppStore.getState().moveMeal('2026-07-06-lunch', '2026-07-06-breakfast');

    const meals = useAppStore.getState().sessions[0]!.context!.tentativePlan!.days[0]!.meals;
    const breakfast = meals.find((m) => m.slot === 'breakfast')!;
    const lunch = meals.find((m) => m.slot === 'lunch')!;
    expect(breakfast.recipe_id).toBe('recipe_2');
    expect(lunch.recipe_id).toBe('recipe_1');
  });

  it('loads a full session with messages and tab state', async () => {
    mockGetSession.mockResolvedValueOnce({
      success: true,
      data: {
        id: 'session-1',
        status: 'planning',
        context: {
          phase: 'planning',
          recipeCounter: 3,
          recipes: {},
          tentativePlan: { start_date: '2026-07-06', end_date: '2026-07-08', days: [] },
          appliedPlan: null,
        },
        messages: [
          { id: 'm1', role: 'user', content: 'Hello' },
          { id: 'm2', role: 'assistant', content: 'Hi there' },
        ],
        tabState: { activeTab: 'chat', recipesEnabled: true, mealPlanEnabled: true },
      },
    });

    const { useAppStore } = await import('../app-store');
    useAppStore.setState({
      sessions: [
        {
          id: 'session-1',
          status: 'suggesting_recipes',
          context: {
            phase: 'suggesting_recipes',
            recipeCounter: 0,
            recipes: {},
            tentativePlan: null,
            appliedPlan: null,
          },
          messages: [],
          tabState: { activeTab: 'chat', recipesEnabled: false, mealPlanEnabled: false },
        },
      ],
      activeSessionId: 'session-1',
    });

    await useAppStore.getState().loadSession('session-1');

    const session = useAppStore.getState().sessions[0]!;
    expect(session.status).toBe('planning');
    expect(session.messages).toHaveLength(2);
    expect(session.messages[0]!.content).toBe('Hello');
    expect(session.tabState.recipesEnabled).toBe(true);
    expect(session.tabState.mealPlanEnabled).toBe(true);
  });
});
