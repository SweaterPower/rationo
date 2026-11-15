import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock global fetch
const mockFetch = vi.fn();

describe('ApiClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', mockFetch);
  });

  async function getClient() {
    const { ApiClient } = await import('../api');
    return new ApiClient('test-user-id');
  }

  function mockResponse(data: any, status = 200) {
    mockFetch.mockResolvedValueOnce({
      ok: status >= 200 && status < 300,
      status,
      json: vi.fn().mockResolvedValue(data),
    });
  }

  it('sends X-User-Id header on all requests', async () => {
    mockResponse({ success: true, data: {} });
    const client = await getClient();
    await client.getProfile();

    const callHeaders = mockFetch.mock.calls[0]![1].headers;
    expect(callHeaders['X-User-Id']).toBe('test-user-id');
    expect(callHeaders['Content-Type']).toBe('application/json');
  });

  it('getProfile fetches profile data', async () => {
    mockResponse({ success: true, data: { dietaryRestrictions: ['Vegetarian'] } });
    const client = await getClient();

    const result = await client.getProfile();
    expect(result.success).toBe(true);
    expect((result.data as any).dietaryRestrictions).toContain('Vegetarian');
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/profile'),
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('updateProfile sends PATCH request', async () => {
    mockResponse({ success: true, data: { id: 'profile-1' } });
    const client = await getClient();

    const result = await client.updateProfile({ dietaryRestrictions: ['Vegan'] });
    expect(result.success).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/profile'),
      expect.objectContaining({ method: 'PATCH' }),
    );
    const body = JSON.parse(mockFetch.mock.calls[0]![1].body);
    expect(body.dietaryRestrictions).toContain('Vegan');
  });

  it('getLlmConfig fetches LLM config', async () => {
    mockResponse({ success: true, data: { provider: 'openai-compatible', model_name: 'gpt-4o' } });
    const client = await getClient();

    const result = await client.getLlmConfig();
    expect(result.success).toBe(true);
    expect((result.data as any).model_name).toBe('gpt-4o');
  });

  it('saveLlmConfig sends PUT request', async () => {
    mockResponse({ success: true, data: { id: 'config-1' } });
    const client = await getClient();

    const result = await client.saveLlmConfig({
      base_url: 'https://api.openai.com/v1',
      api_key: 'sk-test',
      model_name: 'gpt-4o',
    });
    expect(result.success).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/llm/config'),
      expect.objectContaining({ method: 'PUT' }),
    );
  });

  it('deleteLlmConfig sends DELETE request', async () => {
    mockResponse({ success: true });
    const client = await getClient();

    const result = await client.deleteLlmConfig();
    expect(result.success).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/llm/config'),
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('testLlmConnection posts /llm/test', async () => {
    mockResponse({ success: true, data: { latency_ms: 200, supports_tool_calling: true } });
    const client = await getClient();

    const result = await client.testLlmConnection({
      base_url: 'https://api.openai.com/v1',
      api_key: 'sk-test',
      model_name: 'gpt-4o',
    });
    expect(result.success).toBe(true);
    expect((result.data as any).latency_ms).toBe(200);
  });

  it('createSession creates a chat session', async () => {
    mockResponse({ success: true, data: { id: 'session-1', status: 'suggesting_recipes' } });
    const client = await getClient();

    const result = await client.createSession();
    expect(result.success).toBe(true);
    expect((result.data as any).id).toBe('session-1');
  });

  it('createSession with dates', async () => {
    mockResponse({ success: true, data: { id: 'session-2' } });
    const client = await getClient();

    await client.createSession({ plan_start_date: '2026-07-06', plan_end_date: '2026-07-12' });
    const body = JSON.parse(mockFetch.mock.calls[0]![1].body);
    expect(body.plan_start_date).toBe('2026-07-06');
  });

  it('listSessions fetches session list', async () => {
    mockResponse({ success: true, data: [{ id: 's1' }, { id: 's2' }] });
    const client = await getClient();

    const result = await client.listSessions();
    expect(result.data as any[]).toHaveLength(2);
  });

  it('getSession fetches a specific session', async () => {
    mockResponse({ success: true, data: { id: 'session-1', messages: [] } });
    const client = await getClient();

    const result = await client.getSession('session-1');
    expect((result.data as any).id).toBe('session-1');
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/chat/sessions/session-1'),
      expect.any(Object),
    );
  });

  it('sendMessage posts message to session', async () => {
    mockResponse({ success: true, data: {} });
    const client = await getClient();

    await client.sendMessage('session-1', 'Hello');
    const body = JSON.parse(mockFetch.mock.calls[0]![1].body);
    expect(body.content).toBe('Hello');
  });

  it('validates recipes', async () => {
    mockResponse({ success: true, data: { status: 'success', source: 'usda' } });
    const client = await getClient();

    const result = await client.validateRecipe({
      recipeId: 'recipe_1',
      ingredients: ['1 cup chicken'],
      servings: 2,
      claimedNutrition: { calories: 500, protein: 30, fat: 15, carbs: 30 },
    });
    expect(result.success).toBe(true);
    expect((result.data as any).source).toBe('usda');
  });

  it('enqueues batch validation', async () => {
    mockResponse({ success: true, data: { batchId: 'b1', jobIds: { recipe_1: 'job-1' } } });
    const client = await getClient();

    const result = await client.validateBatch([
      {
        recipeId: 'recipe_1',
        ingredients: ['1 cup chicken'],
        servings: 2,
        claimedNutrition: { calories: 500, protein: 30, fat: 15, carbs: 30 },
      },
    ]);
    expect(result.success).toBe(true);
    expect((result.data as any).jobIds.recipe_1).toBe('job-1');
    const body = JSON.parse(mockFetch.mock.calls[0]![1].body);
    expect(body.recipes).toHaveLength(1);
  });

  it('fetches validation job status', async () => {
    mockResponse({ success: true, data: { status: 'completed', result: { status: 'success' } } });
    const client = await getClient();

    const result = await client.getValidationStatus('job-1');
    expect((result.data as any).status).toBe('completed');
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/validation/status/job-1'),
      expect.anything(),
    );
  });

  it('searches recipes', async () => {
    mockResponse({ success: true, data: [{ id: 1, title: 'Pasta' }] });
    const client = await getClient();

    const result = await client.searchRecipes({ query: 'pasta', cuisine: 'Italian' });
    expect(result.data as any[]).toHaveLength(1);
    expect((result.data as any)[0].title).toBe('Pasta');
  });

  it('lists meal plans', async () => {
    mockResponse({ success: true, data: [{ id: 'plan-1', title: 'Weekly' }] });
    const client = await getClient();

    const result = await client.listMealPlans();
    expect(result.data as any[]).toHaveLength(1);
  });

  it('gets meal plan detail', async () => {
    mockResponse({ success: true, data: { id: 'plan-1', items: [] } });
    const client = await getClient();

    const result = await client.getMealPlan('plan-1');
    expect((result.data as any).id).toBe('plan-1');
  });

  it('gets meal plan nutrition', async () => {
    mockResponse({ success: true, data: { calories: 2000, protein: 120 } });
    const client = await getClient();

    const result = await client.getMealPlanNutrition('plan-1');
    expect((result.data as any).calories).toBe(2000);
  });

  it('startPlanning calls session planning endpoint', async () => {
    mockResponse({ success: true });
    const client = await getClient();

    await client.startPlanning('session-1');
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/chat/sessions/session-1/start-planning'),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('applyPlan calls apply-plan endpoint', async () => {
    mockResponse({ success: true });
    const client = await getClient();

    await client.applyPlan('session-1');
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/chat/sessions/session-1/apply-plan'),
      expect.any(Object),
    );
  });

  it('finalizePlan calls finalize endpoint', async () => {
    mockResponse({ success: true, data: { id: 'plan-1' } });
    const client = await getClient();

    const result = await client.finalizePlan('session-1');
    expect(result.success).toBe(true);
  });

  it('handles API error responses', async () => {
    mockResponse({ success: false, error: 'Not found' }, 404);
    const client = await getClient();

    const result = await client.getProfile();
    expect(result.success).toBe(false);
    expect(result.error).toBe('Not found');
  });

  it('sendMessageStream calls onError on HTTP error', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: vi.fn().mockResolvedValue({ error: 'Internal error' }),
    });

    const client = await getClient();
    const onError = vi.fn();
    const onChunk = vi.fn();
    const onDone = vi.fn();

    await client.sendMessageStream('session-1', 'Hello', {
      onChunk,
      onDone,
      onError,
    });

    expect(onError).toHaveBeenCalledWith('Internal error');
  });

  it('sendMessageStream reads SSE events', async () => {
    const encoder = new TextEncoder();
    const mockReader = {
      read: vi
        .fn()
        .mockResolvedValueOnce({
          done: false,
          value: encoder.encode('data: {"type":"chunk","content":"Hello"}\n\n'),
        })
        .mockResolvedValueOnce({
          done: false,
          value: encoder.encode('data: {"type":"chunk","content":" World"}\n\n'),
        })
        .mockResolvedValueOnce({
          done: false,
          value: encoder.encode('data: {"type":"done","content":"Hello World"}\n\n'),
        })
        .mockResolvedValueOnce({ done: true, value: undefined }),
    };

    const mockBody = {
      getReader: () => mockReader,
    };

    mockFetch.mockResolvedValueOnce({
      ok: true,
      body: mockBody,
    });

    const client = await getClient();
    const onChunk = vi.fn();
    const onDone = vi.fn();
    const onError = vi.fn();

    await client.sendMessageStream('session-1', 'Hi', {
      onChunk,
      onDone,
      onError,
    });

    expect(onChunk).toHaveBeenCalledTimes(2);
    expect(onChunk).toHaveBeenCalledWith('Hello');
    expect(onChunk).toHaveBeenCalledWith(' World');
    expect(onDone).toHaveBeenCalledWith('Hello World');
    expect(onError).not.toHaveBeenCalled();
  });

  it('sendMessageStream handles tool-call events', async () => {
    const encoder = new TextEncoder();
    const mockReader = {
      read: vi
        .fn()
        .mockResolvedValueOnce({
          done: false,
          value: encoder.encode('data: {"type":"tool-call","tool":"search_recipes"}\n\n'),
        })
        .mockResolvedValueOnce({
          done: false,
          value: encoder.encode('data: {"type":"done","content":""}\n\n'),
        })
        .mockResolvedValueOnce({ done: true, value: undefined }),
    };

    const mockBody = { getReader: () => mockReader };

    mockFetch.mockResolvedValueOnce({
      ok: true,
      body: mockBody,
    });

    const client = await getClient();
    const onChunk = vi.fn();
    const onDone = vi.fn();
    const onError = vi.fn();
    const onToolCall = vi.fn();

    await client.sendMessageStream('session-1', 'Find recipes', {
      onChunk,
      onDone,
      onError,
      onToolCall,
    });

    // Tool activity is reported via onToolCall and must NOT pollute the text stream.
    expect(onToolCall).toHaveBeenCalledWith('search_recipes');
    expect(onChunk).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalled();
  });

  it('sendMessageStream handles SSE error events', async () => {
    const encoder = new TextEncoder();
    const mockReader = {
      read: vi
        .fn()
        .mockResolvedValueOnce({
          done: false,
          value: encoder.encode('data: {"type":"error","error":"LLM request failed"}\n\n'),
        })
        .mockResolvedValueOnce({ done: true, value: undefined }),
    };

    const mockBody = { getReader: () => mockReader };

    mockFetch.mockResolvedValueOnce({
      ok: true,
      body: mockBody,
    });

    const client = await getClient();
    const onError = vi.fn();

    await client.sendMessageStream('session-1', 'Hello', {
      onChunk: vi.fn(),
      onDone: vi.fn(),
      onError,
    });

    expect(onError).toHaveBeenCalledWith('LLM request failed');
  });
});
