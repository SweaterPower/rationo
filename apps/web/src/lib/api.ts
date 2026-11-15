const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api';

export class ApiClient {
  private baseUrl: string;
  private userId: string;

  constructor(userId: string = '00000000-0000-4000-a000-000000000001') {
    this.baseUrl = API_URL;
    this.userId = userId;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ success: boolean; data?: T; error?: string }> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-User-Id': this.userId,
    };

    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err: any) {
      return {
        success: false,
        error:
          err?.name === 'TimeoutError'
            ? 'Request timed out'
            : `Network error: ${err?.message ?? 'unreachable API'}`,
      };
    }

    try {
      const json = await res.json();
      return json;
    } catch {
      return { success: false, error: `API returned HTTP ${res.status}` };
    }
  }

  // Profile
  async getProfile() {
    return this.request('GET', '/profile');
  }

  async updateProfile(data: any) {
    return this.request('PATCH', '/profile', data);
  }

  // LLM Config
  async getLlmConfig() {
    return this.request('GET', '/llm/config');
  }

  async saveLlmConfig(data: any) {
    return this.request('PUT', '/llm/config', data);
  }

  async deleteLlmConfig() {
    return this.request('DELETE', '/llm/config');
  }

  async testLlmConnection(data: { base_url: string; api_key: string; model_name: string }) {
    return this.request('POST', '/llm/test', data);
  }

  async getLlmStatus() {
    return this.request('GET', '/llm/status');
  }

  // Chat Sessions
  async createSession(data?: { plan_start_date?: string; plan_end_date?: string }) {
    return this.request('POST', '/chat/sessions', data ?? {});
  }

  async listSessions() {
    return this.request('GET', '/chat/sessions');
  }

  async getSession(id: string) {
    return this.request('GET', `/chat/sessions/${id}`);
  }

  async updateSessionContext(
    sessionId: string,
    context: {
      phase?: string;
      recipeCounter?: number;
      recipes?: Record<string, unknown>;
      tentativePlan?: unknown;
      appliedPlan?: unknown;
    },
  ) {
    return this.request('PATCH', `/chat/sessions/${sessionId}/context`, context);
  }

  async sendMessage(sessionId: string, content: string) {
    return this.request('POST', `/chat/sessions/${sessionId}/messages`, { content });
  }

  /**
   * Send a message and stream the response via SSE.
   * Calls onChunk for each text chunk, onDone when complete.
   */
  async sendMessageStream(
    sessionId: string,
    content: string,
    callbacks: {
      onChunk: (chunk: string) => void;
      onDone: (fullText: string) => void;
      onError: (error: string) => void;
      /** Optional: notified when the model invokes a tool (e.g. search_recipes). */
      onToolCall?: (tool: string) => void;
    },
  ): Promise<void> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-User-Id': this.userId,
      Accept: 'text/event-stream',
    };

    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/chat/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ content }),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (err: any) {
      callbacks.onError(
        err?.name === 'TimeoutError'
          ? 'Request timed out'
          : `Network error: ${err?.message ?? 'unreachable API'}`,
      );
      return;
    }

    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      callbacks.onError((err as any).error ?? `Request failed with status ${res.status}`);
      return;
    }

    const reader = res.body?.getReader();
    if (!reader) {
      callbacks.onError('No response body');
      return;
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    let receivedTerminal = false;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const event = JSON.parse(line.slice(6));
              if (event.type === 'chunk') {
                fullText += event.content;
                callbacks.onChunk(event.content);
              } else if (event.type === 'tool-call') {
                // Report tool activity through a dedicated callback so it never
                // gets mixed into the streamed assistant text.
                callbacks.onToolCall?.(event.tool);
              } else if (event.type === 'tool-result') {
                // Tool result received
              } else if (event.type === 'done') {
                receivedTerminal = true;
                callbacks.onDone(event.content ?? fullText);
              } else if (event.type === 'error') {
                receivedTerminal = true;
                callbacks.onError(event.error ?? 'Unknown error');
              }
            } catch {
              // Skip malformed lines
            }
          }
        }
      }
      // Stream ended without a terminal event (e.g. abrupt close) — unblock the caller
      if (!receivedTerminal) {
        callbacks.onDone(fullText);
      }
    } catch (err: any) {
      callbacks.onError(err.message ?? 'Stream reading failed');
    }
  }

  async startPlanning(sessionId: string) {
    return this.request('POST', `/chat/sessions/${sessionId}/start-planning`);
  }

  async applyPlan(sessionId: string) {
    return this.request('POST', `/chat/sessions/${sessionId}/apply-plan`);
  }

  async finalizePlan(sessionId: string) {
    return this.request('POST', `/chat/sessions/${sessionId}/finalize`);
  }

  // Recipes
  async searchRecipes(params: {
    query: string;
    cuisine?: string;
    diet?: string;
    maxResults?: number;
  }) {
    return this.request('POST', '/recipes/search', params);
  }

  async getRecipe(id: string) {
    return this.request('GET', `/recipes/${id}`);
  }

  // Validation
  async validateRecipe(data: {
    recipeId: string;
    ingredients: string[];
    servings: number;
    claimedNutrition: { calories: number; protein: number; fat: number; carbs: number };
  }) {
    return this.request('POST', '/validation/validate-recipe', data);
  }

  async validateBatch(
    recipes: Array<{
      recipeId: string;
      ingredients: string[];
      servings: number;
      claimedNutrition: { calories: number; protein: number; fat: number; carbs: number };
    }>,
  ) {
    return this.request('POST', '/validation/validate-batch', { recipes });
  }

  async getValidationStatus(jobId: string) {
    return this.request('GET', `/validation/status/${jobId}`);
  }

  // Meal Plans
  async listMealPlans() {
    return this.request('GET', '/meal-plans');
  }

  async getMealPlan(id: string) {
    return this.request('GET', `/meal-plans/${id}`);
  }

  async getMealPlanNutrition(id: string) {
    return this.request('GET', `/meal-plans/${id}/nutrition`);
  }
}

export const api = new ApiClient();
