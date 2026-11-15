import { create } from 'zustand';
import type {
  SessionContext,
  ParsedRecipe,
  TentativeMealPlan,
  MealSlotEntry,
  MealSlot,
  TabState,
  SessionStatus,
} from '@rationo/shared';
import { api } from '@/lib/api';

/**
 * Convert a validation API response into a recipe with persisted nutrition.
 */
export function toValidatedRecipe(recipe: ParsedRecipe, result: any): ParsedRecipe {
  return {
    ...recipe,
    nutritionValidated: {
      calories: result?.nutrition?.calories?.actual ?? 0,
      protein: result?.nutrition?.protein?.actual ?? 0,
      fat: result?.nutrition?.fat?.actual ?? 0,
      carbs: result?.nutrition?.carbs?.actual ?? 0,
      fiber: result?.nutrition?.fiber?.actual ?? 0,
      sugar: result?.nutrition?.sugar?.actual ?? 0,
      sodium: result?.nutrition?.sodium?.actual ?? 0,
      source: result?.source ?? 'usda',
      confidence: result?.confidence ?? 'low',
    },
    status: result?.status === 'success' ? 'validated' : 'failed',
  };
}

interface ChatMessage {
  id?: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
}

interface ChatSession {
  id: string;
  status: SessionStatus;
  context: SessionContext;
  messages: ChatMessage[];
  tabState: TabState;
}

interface AppState {
  // Session
  sessions: ChatSession[];
  activeSessionId: string | null;
  loading: boolean;
  error: string | null;
  notice: string | null;

  // LLM Config
  hasLlmConfig: boolean;

  // Validation
  validating: boolean;

  // Meal Plans
  mealPlans: any[];

  // ── Streaming message state ──
  streamingMessage: string | null;
  setStreamingMessage: (msg: string | null) => void;
  appendToStreamingMessage: (chunk: string) => void;

  // Actions
  setHasLlmConfig: (has: boolean) => void;
  setActiveSession: (id: string | null) => void;
  createSession: () => Promise<void>;
  loadSessions: () => Promise<void>;
  loadSession: (id: string) => Promise<void>;
  sendMessage: (content: string) => Promise<void>;
  setSessions: (sessions: ChatSession[]) => void;

  // Session mutations
  addRecipe: (recipe: ParsedRecipe) => void;
  updateRecipe: (recipe: ParsedRecipe) => void;
  removeRecipe: (id: string) => void;
  rejectRecipeFeedback: (recipeId: string, reason?: string) => Promise<void>;
  validateAllRecipes: () => Promise<void>;
  setTentativePlan: (plan: TentativeMealPlan) => void;
  setAppliedPlan: (plan: TentativeMealPlan) => void;
  moveMeal: (sourceSlotKey: string, targetSlotKey: string) => void;
  removeMealFromSlot: (date: string, slot: string) => void;
  duplicateMeal: (date: string, slot: string) => void;
  startPlanning: () => Promise<void>;
  applyPlan: () => Promise<void>;
  finalizePlan: () => Promise<string | null | undefined>;
  setError: (err: string | null) => void;
  setNotice: (msg: string | null) => void;

  // Context persistence
  persistContext: (sessionId: string, context: SessionContext) => Promise<void>;
  persistActiveContext: () => Promise<void>;
  flushContextPersistence: () => Promise<void>;
}

// Serializes context PATCH requests so concurrent mutations can't race.
let persistChain: Promise<void> = Promise.resolve();

export const useAppStore = create<AppState>((set, get) => ({
  sessions: [],
  activeSessionId: null,
  loading: false,
  error: null,
  notice: null,
  hasLlmConfig: false,
  validating: false,
  mealPlans: [],
  streamingMessage: null,

  setHasLlmConfig: (has) => set({ hasLlmConfig: has }),

  setActiveSession: (id) => set({ activeSessionId: id }),

  setSessions: (sessions) => set({ sessions }),

  setError: (err) => set({ error: err }),

  setNotice: (msg) => set({ notice: msg }),

  persistContext: (sessionId, context) => {
    persistChain = persistChain
      .catch(() => {
        /* keep the chain alive after a failed request */
      })
      .then(async () => {
        const res = await api.updateSessionContext(sessionId, {
          phase: context.phase,
          recipeCounter: context.recipeCounter,
          recipes: context.recipes as Record<string, unknown>,
          tentativePlan: context.tentativePlan,
          appliedPlan: context.appliedPlan,
        });
        if (!res.success) {
          set({ error: res.error ?? 'Failed to save session changes' });
        }
      });
    return persistChain;
  },

  persistActiveContext: () => {
    const { activeSessionId, sessions } = get();
    if (!activeSessionId) return Promise.resolve();
    const session = sessions.find((s) => s.id === activeSessionId);
    if (!session) return Promise.resolve();
    return get().persistContext(activeSessionId, session.context);
  },

  flushContextPersistence: () => persistChain,

  setStreamingMessage: (msg) => set({ streamingMessage: msg }),

  appendToStreamingMessage: (chunk) => {
    set((state) => ({
      streamingMessage: (state.streamingMessage ?? '') + chunk,
    }));
  },

  createSession: async () => {
    set({ loading: true, error: null });
    const res = await api.createSession();
    if (res.success && res.data) {
      const session = res.data as any;
      const newSession: ChatSession = {
        id: session.id,
        status: session.status ?? 'suggesting_recipes',
        context: session.context ?? {
          phase: 'suggesting_recipes',
          recipeCounter: 0,
          recipes: {},
          tentativePlan: null,
          appliedPlan: null,
        },
        messages: [],
        tabState: { activeTab: 'chat', recipesEnabled: false, mealPlanEnabled: false },
      };
      set((state) => ({
        sessions: [newSession, ...state.sessions],
        activeSessionId: session.id,
        loading: false,
      }));
    } else {
      set({ loading: false, error: res.error ?? 'Failed to create session' });
    }
  },

  loadSessions: async () => {
    set({ loading: true });
    const res = await api.listSessions();
    if (res.success && res.data) {
      const sessions = (res.data as any[]).map((s) => {
        const ctx = s.context ?? {
          phase: 'suggesting_recipes' as const,
          recipeCounter: 0,
          recipes: {},
          tentativePlan: null,
          appliedPlan: null,
        };
        const recipeCount = ctx.recipes ? Object.keys(ctx.recipes).length : 0;
        return {
          id: s.id,
          status: s.status,
          context: ctx,
          messages: [],
          tabState: {
            activeTab: 'chat' as const,
            recipesEnabled: recipeCount > 0,
            mealPlanEnabled: (ctx.phase ?? 'suggesting_recipes') === 'planning',
          },
        };
      });
      set({ sessions, loading: false });
    } else {
      set({ loading: false });
    }
  },

  loadSession: async (id) => {
    set({ loading: true });
    const res = await api.getSession(id);
    if (res.success && res.data) {
      const data = res.data as any;
      set({
        activeSessionId: id,
        sessions: get().sessions.map((s) =>
          s.id === id
            ? {
                ...s,
                status: data.status,
                context: data.context ?? s.context,
                messages: data.messages ?? [],
                tabState: data.tabState ?? s.tabState,
              }
            : s,
        ),
        loading: false,
      });
    } else {
      set({ loading: false, error: res.error ?? 'Failed to load session' });
    }
  },

  sendMessage: async (content) => {
    const { activeSessionId } = get();
    if (!activeSessionId) return;

    // Optimistically add user message
    set((state) => ({
      loading: true,
      error: null,
      streamingMessage: '',
      sessions: state.sessions.map((s) =>
        s.id === activeSessionId
          ? { ...s, messages: [...s.messages, { role: 'user' as const, content }] }
          : s,
      ),
    }));

    // Stream via SSE
    await api.sendMessageStream(activeSessionId, content, {
      onChunk: (chunk) => {
        get().appendToStreamingMessage(chunk);
      },
      onDone: async (_fullText) => {
        // Reload session from backend to pick up context updates (parsed recipes, meal plans, phase)
        await get().loadSession(activeSessionId);
        set({ loading: false, streamingMessage: null });
      },
      onError: (error) => {
        set({ loading: false, streamingMessage: null, error });
      },
    });
  },

  addRecipe: (recipe) => {
    const { activeSessionId } = get();
    if (!activeSessionId) return;
    set((state) => ({
      sessions: state.sessions.map((s) => {
        if (s.id !== activeSessionId) return s;
        const ctx = { ...s.context };
        ctx.recipes = { ...ctx.recipes, [recipe.id]: recipe };
        const idNum = parseInt(recipe.id.split('_')[1] ?? '0', 10);
        ctx.recipeCounter = Math.max(ctx.recipeCounter, isNaN(idNum) ? 0 : idNum);
        return {
          ...s,
          context: ctx,
          tabState: { ...s.tabState, recipesEnabled: true },
        };
      }),
    }));
    void get().persistActiveContext();
  },

  updateRecipe: (recipe) => {
    const { activeSessionId } = get();
    if (!activeSessionId) return;
    set((state) => ({
      sessions: state.sessions.map((s) => {
        if (s.id !== activeSessionId) return s;
        const ctx = { ...s.context };
        if (ctx.recipes[recipe.id]) {
          ctx.recipes = { ...ctx.recipes, [recipe.id]: recipe };
        }
        return { ...s, context: ctx };
      }),
    }));
    void get().persistActiveContext();
  },

  removeRecipe: (id) => {
    const { activeSessionId } = get();
    if (!activeSessionId) return;
    set((state) => ({
      sessions: state.sessions.map((s) => {
        if (s.id !== activeSessionId) return s;
        const ctx = { ...s.context };
        const newRecipes = { ...ctx.recipes };
        delete newRecipes[id];
        ctx.recipes = newRecipes;
        const hasRecipes = Object.keys(newRecipes).length > 0;
        return {
          ...s,
          context: ctx,
          tabState: { ...s.tabState, recipesEnabled: hasRecipes },
        };
      }),
    }));
    void get().persistActiveContext();
  },

  /**
   * Reject a recipe and send feedback to the AI.
   * Removes the recipe from context and sends a message to the chat
   * explaining what was rejected so the AI can suggest alternatives.
   */
  rejectRecipeFeedback: async (recipeId, reason) => {
    const { activeSessionId, sessions } = get();
    if (!activeSessionId) return;

    const session = sessions.find((s) => s.id === activeSessionId);
    const recipe = session?.context?.recipes?.[recipeId];
    if (!recipe) return;

    // Remove the recipe from context
    get().removeRecipe(recipeId);

    // Send feedback to the AI
    const feedbackMsg = reason
      ? `I don't want "${recipe.title}" (${reason}). Please suggest an alternative.`
      : `I don't want "${recipe.title}". Please suggest a different recipe instead.`;

    await get().sendMessage(feedbackMsg);
  },

  /**
   * Validate every not-yet-validated recipe in the active session.
   * Prefers the async BullMQ batch queue and falls back to sequential
   * synchronous validation when Redis/queue is unavailable.
   */
  validateAllRecipes: async () => {
    const { activeSessionId, sessions } = get();
    if (!activeSessionId) return;
    const session = sessions.find((s) => s.id === activeSessionId);
    const recipes = session?.context?.recipes ?? {};
    const pending = Object.values(recipes).filter(
      (r) => r.status !== 'validated' && r.status !== 'failed',
    );
    if (pending.length === 0) return;

    set({ validating: true });

    const buildPayload = (r: ParsedRecipe) => ({
      recipeId: r.id,
      ingredients: r.ingredients,
      servings: r.servings,
      claimedNutrition: {
        calories: r.calories,
        protein: parseFloat(r.protein) || 0,
        fat: parseFloat(r.fat) || 0,
        carbs: parseFloat(r.carbs) || 0,
      },
    });

    const applyResult = (recipeId: string, result: any) => {
      const fresh = get().sessions.find((s) => s.id === activeSessionId)?.context?.recipes?.[
        recipeId
      ];
      if (fresh) get().addRecipe(toValidatedRecipe(fresh, result));
    };

    const resolved = new Set<string>();
    try {
      const batchRes = await api.validateBatch(pending.map(buildPayload));
      const jobIds = (batchRes.data as any)?.jobIds as Record<string, string> | undefined;
      if (!batchRes.success || !jobIds) throw new Error('batch validation unavailable');

      await Promise.all(
        Object.entries(jobIds).map(async ([recipeId, jobId]) => {
          // Poll for up to ~30s per recipe before giving up on this path.
          for (let attempt = 0; attempt < 30; attempt++) {
            const statusRes = await api.getValidationStatus(jobId);
            const status = (statusRes.data as any)?.status;
            if (status === 'completed' || status === 'failed') {
              const result = (statusRes.data as any)?.result;
              if (result) {
                applyResult(recipeId, result);
                resolved.add(recipeId);
              }
              return;
            }
            if (status === 'unknown') return; // job gone — leave for fallback
            await new Promise((r) => setTimeout(r, 1000));
          }
        }),
      );
    } catch {
      // Batch path unavailable — sequential fallback below.
    }

    const remaining = pending.filter((r) => !resolved.has(r.id));
    for (const recipe of remaining) {
      try {
        const res = await api.validateRecipe(buildPayload(recipe));
        if (res.success && res.data) applyResult(recipe.id, res.data);
      } catch {
        // Individual failures shouldn't abort the batch.
      }
    }

    set({ validating: false });
  },

  setTentativePlan: (plan) => {
    const { activeSessionId } = get();
    if (!activeSessionId) return;
    set((state) => ({
      sessions: state.sessions.map((s) =>
        s.id === activeSessionId ? { ...s, context: { ...s.context, tentativePlan: plan } } : s,
      ),
    }));
    void get().persistActiveContext();
  },

  setAppliedPlan: (plan) => {
    const { activeSessionId } = get();
    if (!activeSessionId) return;
    set((state) => ({
      sessions: state.sessions.map((s) =>
        s.id === activeSessionId
          ? {
              ...s,
              context: { ...s.context, appliedPlan: plan },
              tabState: { ...s.tabState, mealPlanEnabled: true },
            }
          : s,
      ),
    }));
    void get().persistActiveContext();
  },

  /**
   * Move a meal between slots in the applied plan.
   * Slot keys are formatted as "date-slot" (e.g., "2026-07-06-breakfast")
   * or "available-{recipeId}" for dragging from the available recipes panel.
   */
  moveMeal: (sourceSlotKey, targetSlotKey) => {
    const { activeSessionId } = get();
    if (!activeSessionId) return;

    /**
     * Parse a slot key like "2026-07-06-breakfast" into {date, slot}.
     * The date is always the first 3 segments (ISO format yyyy-mm-dd).
     */
    const parseSlotKey = (key: string): { date: string; slot: string } | null => {
      if (key.startsWith('available-')) return null;
      const parts = key.split('-');
      if (parts.length < 4) return null;
      const date = `${parts[0]!}-${parts[1]!}-${parts[2]!}`;
      const slot = parts.slice(3).join('-');
      return { date, slot };
    };

    set((state) => ({
      sessions: state.sessions.map((s) => {
        if (s.id !== activeSessionId) return s;
        const plan = s.context.appliedPlan ?? s.context.tentativePlan;
        if (!plan) return s;

        const newPlan = structuredClone(plan);

        // Parse source: "available-{recipeId}" or "{date}-{slot}"
        if (sourceSlotKey.startsWith('available-')) {
          // Dragging from available recipes panel
          const recipeId = sourceSlotKey.replace('available-', '');
          const parsed = parseSlotKey(targetSlotKey);
          if (!parsed) return s;
          const { date: targetDate, slot: targetSlot } = parsed;

          const targetDay = newPlan.days.find((d) => d.date === targetDate);
          if (!targetDay) return s;

          // Add meal to target slot (replace if occupied)
          const existingIdx = targetDay.meals.findIndex((m) => m.slot === targetSlot);
          const newMeal: MealSlotEntry = {
            date: targetDate,
            slot: targetSlot as MealSlot,
            recipe_id: recipeId,
            servings: 1,
          };

          if (existingIdx >= 0) {
            targetDay.meals[existingIdx] = newMeal;
          } else {
            targetDay.meals.push(newMeal);
          }
        } else {
          // Slot-to-slot drag
          const sourceParsed = parseSlotKey(sourceSlotKey);
          const targetParsed = parseSlotKey(targetSlotKey);
          if (!sourceParsed || !targetParsed) return s;
          const { date: sourceDate, slot: sourceSlot } = sourceParsed;
          const { date: targetDate, slot: targetSlot } = targetParsed;

          const sourceDay = newPlan.days.find((d) => d.date === sourceDate);
          const targetDay = newPlan.days.find((d) => d.date === targetDate);
          if (!sourceDay || !targetDay) return s;

          const sourceMealIdx = sourceDay.meals.findIndex(
            (m) => m.slot === sourceSlot && m.date === sourceDate,
          );
          if (sourceMealIdx < 0) return s;

          const sourceMeal = { ...sourceDay.meals[sourceMealIdx] } as MealSlotEntry;

          // Swap: what's in the target slot moves to the source slot
          const targetMealIdx = targetDay.meals.findIndex(
            (m) => m.slot === targetSlot && m.date === targetDate,
          );
          const targetMeal =
            targetMealIdx >= 0 ? ({ ...targetDay.meals[targetMealIdx] } as MealSlotEntry) : null;

          if (sourceDate === targetDate && sourceSlot === targetSlot) return s;

          // Place source meal in target slot
          sourceMeal.slot = targetSlot as any;
          sourceMeal.date = targetDate;

          if (targetMeal) {
            // Swap: place target meal in source slot
            targetMeal.slot = sourceSlot as any;
            targetMeal.date = sourceDate;
            sourceDay.meals[sourceMealIdx] = targetMeal;
            if (targetMealIdx >= 0) {
              targetDay.meals[targetMealIdx] = sourceMeal;
            } else {
              targetDay.meals.push(sourceMeal);
            }
          } else {
            // No target meal — just move source
            sourceDay.meals.splice(sourceMealIdx, 1);
            targetDay.meals.push(sourceMeal);
          }
        }

        const contextKey = s.context.appliedPlan ? 'appliedPlan' : 'tentativePlan';
        return {
          ...s,
          context: { ...s.context, [contextKey]: newPlan },
        };
      }),
    }));
    void get().persistActiveContext();
  },

  removeMealFromSlot: (date, slot) => {
    const { activeSessionId } = get();
    if (!activeSessionId) return;

    set((state) => ({
      sessions: state.sessions.map((s) => {
        if (s.id !== activeSessionId) return s;
        const plan = s.context.appliedPlan ?? s.context.tentativePlan;
        if (!plan) return s;

        const newPlan = structuredClone(plan);
        const day = newPlan.days.find((d) => d.date === date);
        if (!day) return s;

        day.meals = day.meals.filter((m) => m.slot !== slot || m.date !== date);

        const contextKey = s.context.appliedPlan ? 'appliedPlan' : 'tentativePlan';
        return {
          ...s,
          context: { ...s.context, [contextKey]: newPlan },
        };
      }),
    }));
    void get().persistActiveContext();
  },

  duplicateMeal: (date, slot) => {
    const { activeSessionId } = get();
    if (!activeSessionId) return;

    set((state) => ({
      sessions: state.sessions.map((s) => {
        if (s.id !== activeSessionId) return s;
        const plan = s.context.appliedPlan ?? s.context.tentativePlan;
        if (!plan) return s;

        const day = plan.days.find((d) => d.date === date);
        const sourceMeal = day?.meals.find((m) => m.slot === slot && m.date === date);
        if (!day || !sourceMeal) return s;

        // Copy into the first empty slot in the same day, if any
        const allSlots: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack_1', 'snack_2'];
        const used = new Set(day.meals.map((m) => m.slot));
        const nextEmpty = allSlots.find((s) => !used.has(s));
        if (!nextEmpty) return s;

        const newPlan = structuredClone(plan);
        const newDay = newPlan.days.find((d) => d.date === date)!;
        newDay.meals.push({ ...sourceMeal, slot: nextEmpty });

        const contextKey = s.context.appliedPlan ? 'appliedPlan' : 'tentativePlan';
        return {
          ...s,
          context: { ...s.context, [contextKey]: newPlan },
        };
      }),
    }));
    void get().persistActiveContext();
  },

  startPlanning: async () => {
    const { activeSessionId } = get();
    if (!activeSessionId) return;
    set({ loading: true });
    const res = await api.startPlanning(activeSessionId);
    if (res.success) {
      set((state) => ({
        sessions: state.sessions.map((s) =>
          s.id === activeSessionId
            ? {
                ...s,
                status: 'planning',
                context: { ...s.context, phase: 'planning' },
                tabState: { ...s.tabState, mealPlanEnabled: true },
              }
            : s,
        ),
        loading: false,
      }));
    } else {
      set({ loading: false, error: res.error });
    }
  },

  applyPlan: async () => {
    const { activeSessionId } = get();
    if (!activeSessionId) return;
    const res = await api.applyPlan(activeSessionId);
    if (res.success) {
      const { sessions, activeSessionId: id } = get();
      const session = sessions.find((s) => s.id === id);
      if (session?.context.tentativePlan) {
        get().setAppliedPlan(session.context.tentativePlan);
      }
    }
  },

  finalizePlan: async () => {
    const { activeSessionId } = get();
    if (!activeSessionId) return undefined;
    set({ loading: true });

    // Validate any remaining recipes before committing (best-effort).
    try {
      await get().validateAllRecipes();
    } catch {
      // Never block finalization on validation failures.
    }

    // Make sure any pending context edits (validated nutrition, drag-and-drop
    // changes) are on the server before it builds the persisted plan.
    await get().flushContextPersistence();

    const res = await api.finalizePlan(activeSessionId);
    if (res.success && res.data) {
      const planId = (res.data as any)?.mealPlan?.id ?? (res.data as any)?.data?.id;
      const skipped: string[] = (res.data as any)?.skipped ?? [];
      set((state) => ({
        sessions: state.sessions.map((s) =>
          s.id === activeSessionId ? { ...s, status: 'completed' } : s,
        ),
        loading: false,
        notice:
          skipped.length > 0
            ? `${skipped.length} meal(s) referenced recipes that no longer exist and were skipped.`
            : null,
      }));
      return planId ?? '';
    } else {
      set({ loading: false, error: res.error ?? 'Failed to finalize plan' });
      return null;
    }
  },
}));
