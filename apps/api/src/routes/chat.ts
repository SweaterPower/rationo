import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import {
  ChatSessionService,
  MealPlanService,
  UserProfileService,
  FinalizePlanError,
} from '../services/index.js';
import { LlmProviderService } from '../llm/provider.js';
import { buildSystemPrompt } from '../llm/system-prompt.js';
import { llmTools } from '../llm/tools.js';
import { parseStructuredData, stripStructuredData } from '../utils/structured-data.js';
import {
  createSessionSchema,
  sendMessageSchema,
  updateSessionSchema,
  updateContextSchema,
} from '../types/validation.js';
import { HTTPException } from 'hono/http-exception';
import { logger } from '../middleware/logger.js';
import type { SessionContext, ParsedRecipe } from '@rationo/shared';

const router = new Hono<{ Variables: { userId: string } }>();

const sessionService = new ChatSessionService();
const mealPlanService = new MealPlanService();
const providerService = new LlmProviderService();
const profileService = new UserProfileService();

// POST /api/chat/sessions
router.post('/sessions', zValidator('json', createSessionSchema), async (c) => {
  const userId = c.get('userId') as string;
  const data = c.req.valid('json');

  // Get user's LLM config (a user-stored config OR the LLM_DEFAULT_* env fallback).
  // The env fallback has no DB id, so only require a resolvable config here —
  // llmConfigId is nullable in the session table.
  const llmConfig = await providerService.getConfig(userId);
  if (!llmConfig) {
    throw new HTTPException(400, {
      message: 'No LLM provider configured. Please configure your LLM settings first.',
    });
  }

  const session = await sessionService.createSession(userId, {
    llmConfigId: llmConfig.id,
    planStartDate: data.plan_start_date,
    planEndDate: data.plan_end_date,
  });

  return c.json({ success: true, data: session }, 201);
});

// GET /api/chat/sessions
router.get('/sessions', async (c) => {
  const userId = c.get('userId') as string;
  const sessions = await sessionService.listSessions(userId);
  return c.json({ success: true, data: sessions });
});

// GET /api/chat/sessions/:id
router.get('/sessions/:id', async (c) => {
  const userId = c.get('userId') as string;
  const sessionId = c.req.param('id');
  const session = await sessionService.getSession(sessionId);
  if (!session) {
    throw new HTTPException(404, { message: 'Session not found' });
  }
  if (session.userId !== userId) {
    throw new HTTPException(403, { message: 'Forbidden' });
  }

  const messages = await sessionService.getMessages(sessionId);

  // Build tab state
  const context = session.context as any;
  const recipeCount = context?.recipes ? Object.keys(context.recipes).length : 0;
  const tabState = {
    activeTab: 'chat' as const,
    recipesEnabled: recipeCount > 0,
    mealPlanEnabled: context?.phase === 'planning',
  };

  return c.json({
    success: true,
    data: {
      ...session,
      messages,
      tabState,
    },
  });
});

// PATCH /api/chat/sessions/:id
router.patch('/sessions/:id', zValidator('json', updateSessionSchema), async (c) => {
  const userId = c.get('userId') as string;
  const sessionId = c.req.param('id');
  const data = c.req.valid('json');

  const session = await sessionService.getSession(sessionId);
  if (!session) throw new HTTPException(404, { message: 'Session not found' });
  if (session.userId !== userId) throw new HTTPException(403, { message: 'Forbidden' });

  const updated = await sessionService.updateSession(sessionId, data);
  return c.json({ success: true, data: updated });
});

// PATCH /api/chat/sessions/:id/context
// Persist client-side context edits (validated nutrition, manual drag-and-drop
// changes, tentative/applied plan) so finalization uses the user's real plan.
router.patch('/sessions/:id/context', zValidator('json', updateContextSchema), async (c) => {
  const userId = c.get('userId') as string;
  const sessionId = c.req.param('id');
  const data = c.req.valid('json');

  const session = await sessionService.getSession(sessionId);
  if (!session) throw new HTTPException(404, { message: 'Session not found' });
  if (session.userId !== userId) throw new HTTPException(403, { message: 'Forbidden' });

  const context = { ...((session.context ?? {}) as Record<string, unknown>) };
  if (data.phase !== undefined) context.phase = data.phase;
  if (data.recipeCounter !== undefined) context.recipeCounter = data.recipeCounter;
  if (data.recipes !== undefined) context.recipes = data.recipes;
  if (data.tentativePlan !== undefined) context.tentativePlan = data.tentativePlan;
  if (data.appliedPlan !== undefined) context.appliedPlan = data.appliedPlan;

  const updated = await sessionService.updateSession(sessionId, { context });
  if (!updated) throw new HTTPException(404, { message: 'Session not found' });
  return c.json({ success: true, data: { id: updated.id, context: updated.context } });
});

// POST /api/chat/sessions/:id/messages — SSE streaming endpoint
router.post('/sessions/:id/messages', zValidator('json', sendMessageSchema), async (c) => {
  const userId = c.get('userId') as string;
  const sessionId = c.req.param('id');
  const data = c.req.valid('json');

  const session = await sessionService.getSession(sessionId);
  if (!session) throw new HTTPException(404, { message: 'Session not found' });
  if (session.userId !== userId) throw new HTTPException(403, { message: 'Forbidden' });

  // Get LLM config
  const llmConfig = await providerService.getConfig(userId);
  if (!llmConfig) {
    throw new HTTPException(400, { message: 'No LLM provider configured' });
  }

  // Save user message
  await sessionService.addMessage(sessionId, {
    role: 'user',
    content: data.content,
  });

  // Get conversation history
  const messages = await sessionService.getMessages(sessionId);

  // Get user profile for system prompt
  const profile = await profileService.getProfile(userId);
  const context = (session.context ?? {}) as SessionContext;

  // Build the system prompt with profile + phase instructions
  const systemPrompt = buildSystemPrompt({
    profile: profile
      ? {
          dietaryRestrictions: profile.dietaryRestrictions ?? [],
          allergies: profile.allergies ?? [],
          dislikedIngredients: profile.dislikedIngredients ?? [],
          preferredCuisines: profile.preferredCuisines ?? [],
          dailyCalorieTarget: profile.dailyCalorieTarget,
          proteinPct: profile.proteinPct ? Number(profile.proteinPct) : null,
          fatPct: profile.fatPct ? Number(profile.fatPct) : null,
          carbPct: profile.carbPct ? Number(profile.carbPct) : null,
          mealsPerDay: profile.mealsPerDay ?? 3,
        }
      : null,
    phase: context.phase ?? 'suggesting_recipes',
    recipes: Object.values(context.recipes ?? {}).map((r: ParsedRecipe) => ({
      id: r.id,
      title: r.title,
      calories: r.calories,
      protein: r.protein,
      fat: r.fat,
      carbs: r.carbs,
      servings: r.servings,
      tags: r.tags ?? [],
    })),
    planDates: {
      start_date: session.planStartDate,
      end_date: session.planEndDate,
    },
  });

  // Build the messages array for the LLM — prepend system prompt
  const llmMessages: Array<{ role: 'system' | 'user' | 'assistant' | 'tool'; content: string }> = [
    { role: 'system', content: systemPrompt },
    ...messages.map((m: any) => ({
      role:
        m.role === 'tool_call' || m.role === 'tool_result'
          ? ('tool' as const)
          : (m.role as 'user' | 'assistant' | 'system'),
      content: m.content ?? '',
    })),
  ];

  // Set SSE headers
  c.header('Content-Type', 'text/event-stream');
  c.header('Cache-Control', 'no-cache');
  c.header('Connection', 'keep-alive');
  c.header('X-Accel-Buffering', 'no');

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();

      // SSE Keepalive Ping - send comment every 15 seconds to prevent proxy timeouts
      let pingInterval: ReturnType<typeof setInterval> | null = null;

      // Handle client disconnect — stop streaming immediately
      const signal = c.req.raw.signal;
      if (signal.aborted) {
        try {
          controller.close();
        } catch {
          /* already closed */
        }
        return;
      }

      // Abort the upstream LLM request when the client leaves, so we stop
      // generating (and paying for) tokens. Partial output is still persisted.
      const abortController = new AbortController();

      const onAbort = () => {
        if (pingInterval) clearInterval(pingInterval);
        // abort() throws from the stream loop below; we catch it and persist
        abortController.abort();
      };
      signal.addEventListener('abort', onAbort, { once: true });

      pingInterval = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(': ping\n\n'));
        } catch {
          // Controller closed, ignore
        }
      }, 15000);

      // ── Persist the assistant turn (context + message) regardless of whether
      //    the stream completed or was aborted mid-way. ▿
      async function persistTurn(fullResponse: string) {
        const parsed = parseStructuredData(fullResponse);
        let contextUpdated = false;

        if (parsed.recipes.length > 0) {
          if (!context.recipes) context.recipes = {};
          if (!context.recipeCounter) context.recipeCounter = 0;

          for (const block of parsed.recipes) {
            const recipeId = block.id;
            const existingRecipe = context.recipes[recipeId];
            context.recipes[recipeId] = {
              id: recipeId,
              title: block.title,
              source: block.source,
              source_id: block.source_id,
              source_url: block.source_url,
              servings: block.servings,
              prep_time: block.prep_time,
              cook_time: block.cook_time,
              calories: block.calories,
              protein: block.protein,
              fat: block.fat,
              carbs: block.carbs,
              tags: block.tags,
              ingredients: block.ingredients,
              instructions: block.instructions,
              status: existingRecipe?.status ?? 'pending',
              nutritionValidated: existingRecipe?.nutritionValidated,
            };
          }
          const recipeNums = parsed.recipes
            .map((r) => parseInt(r.id.split('_')[1] ?? '0', 10))
            .filter((n) => !isNaN(n));
          context.recipeCounter =
            recipeNums.length > 0
              ? Math.max(...recipeNums, context.recipeCounter)
              : context.recipeCounter;
          context.phase = 'suggesting_recipes';
          contextUpdated = true;
        }

        if (parsed.mealPlans.length > 0) {
          const plan = parsed.mealPlans[parsed.mealPlans.length - 1]!;
          context.tentativePlan = {
            start_date: plan.start_date,
            end_date: plan.end_date,
            days: plan.days.map((d) => ({
              date: d.date,
              meals: d.meals.map((m) => ({
                date: d.date,
                slot: m.slot,
                recipe_id: m.recipe_id,
                servings: m.servings,
              })),
            })),
          };
          context.phase = 'planning';
          contextUpdated = true;
        }

        if (contextUpdated) {
          const updateData: any = { context };
          if (parsed.mealPlans.length > 0) updateData.status = 'planning';
          await sessionService.updateSession(sessionId, updateData);
        }

        // Save the assistant message WITHOUT structured-data markup (clean chat display)
        const displayContent = stripStructuredData(fullResponse);
        await sessionService.addMessage(sessionId, {
          role: 'assistant',
          content: displayContent || fullResponse,
        });

        return {
          displayContent: displayContent || fullResponse,
          recipeCount: parsed.recipes.length,
          mealPlanCount: parsed.mealPlans.length,
        };
      }

      let fullResponse = '';
      let aborted = false;

      try {
        const result = providerService.createStreamResult(llmConfig, {
          messages: llmMessages,
          tools: llmTools,
          abortSignal: abortController.signal,
        });

        // Stream text chunks and tool calls as SSE events
        for await (const part of result.fullStream) {
          if (signal.aborted) {
            aborted = true;
            break;
          }

          if (part.type === 'text-delta') {
            fullResponse += part.textDelta;
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ type: 'chunk', content: part.textDelta })}\n\n`,
              ),
            );
          } else if (part.type === 'tool-call') {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ type: 'tool-call', tool: part.toolName, args: part.args })}\n\n`,
              ),
            );
          } else if (part.type === 'tool-result') {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ type: 'tool-result', tool: part.toolName, result: part.result })}\n\n`,
              ),
            );
          } else if (part.type === 'error') {
            const err = part.error as { message?: string } | string | undefined;
            const msg = typeof err === 'string' ? err : (err?.message ?? 'LLM request failed');
            logger.error({ error: err }, 'LLM stream error event');
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ type: 'error', error: msg })}\n\n`),
            );
          } else if (part.type === 'finish') {
            logger.info(
              { finishReason: part.finishReason, usage: part.usage },
              'LLM stream finished',
            );
          }
        }
      } catch (err: any) {
        // Abort throws from the stream loop — treat as a disconnect
        if (signal.aborted) {
          aborted = true;
        } else {
          logger.error({ err, message: err.message }, 'LLM streaming failed');
          try {
            controller.enqueue(
              new TextEncoder().encode(
                `data: ${JSON.stringify({ type: 'error', error: err.message ?? 'LLM request failed' })}\n\n`,
              ),
            );
          } catch {
            /* closing */
          }
        }
      }

      // Persist whatever we received (complete or partial) so the turn isn't lost,
      // then send a terminal event so the client unblocks. Cleanup always runs.
      try {
        let doneInfo: {
          displayContent: string;
          recipeCount: number;
          mealPlanCount: number;
        } | null = null;
        if (fullResponse.trim().length > 0) {
          try {
            doneInfo = await persistTurn(fullResponse);
          } catch (err: any) {
            logger.error({ err, message: err.message }, 'Failed to persist LLM assistant turn');
          }
        }

        if (doneInfo) {
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ type: 'done', content: doneInfo.displayContent, ...doneInfo })}\n\n`,
            ),
          );
        } else if (!aborted && !signal.aborted) {
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ type: 'done', content: fullResponse, recipeCount: 0, mealPlanCount: 0 })}\n\n`,
            ),
          );
        }
      } finally {
        if (pingInterval) clearInterval(pingInterval);
        signal.removeEventListener('abort', onAbort);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });

  return c.newResponse(stream);
});

// POST /api/chat/sessions/:id/start-planning
router.post('/sessions/:id/start-planning', async (c) => {
  const userId = c.get('userId') as string;
  const sessionId = c.req.param('id');
  const session = await sessionService.getSession(sessionId);
  if (!session) throw new HTTPException(404, { message: 'Session not found' });
  if (session.userId !== userId) throw new HTTPException(403, { message: 'Forbidden' });

  const context = (session.context ?? {}) as any;
  const updated = await sessionService.updateSession(sessionId, {
    status: 'planning',
    context: {
      ...context,
      phase: 'planning',
    },
  });

  return c.json({ success: true, data: updated });
});

// POST /api/chat/sessions/:id/apply-plan
router.post('/sessions/:id/apply-plan', async (c) => {
  const userId = c.get('userId') as string;
  const sessionId = c.req.param('id');
  const session = await sessionService.getSession(sessionId);
  if (!session) throw new HTTPException(404, { message: 'Session not found' });
  if (session.userId !== userId) throw new HTTPException(403, { message: 'Forbidden' });

  const context = (session.context ?? {}) as any;
  if (!context.tentativePlan) {
    throw new HTTPException(400, { message: 'No tentative plan to apply' });
  }

  const updated = await sessionService.updateSession(sessionId, {
    context: {
      ...context,
      appliedPlan: context.tentativePlan,
    },
  });

  return c.json({ success: true, data: updated });
});

// POST /api/chat/sessions/:id/finalize
router.post('/sessions/:id/finalize', async (c) => {
  const userId = c.get('userId') as string;
  const sessionId = c.req.param('id');

  const session = await sessionService.getSession(sessionId);
  if (!session) throw new HTTPException(404, { message: 'Session not found' });
  if (session.userId !== userId) throw new HTTPException(403, { message: 'Forbidden' });

  const context = (session.context ?? {}) as any;
  const plan = context.appliedPlan ?? context.tentativePlan;

  if (!plan) {
    throw new HTTPException(400, { message: 'No meal plan to finalize' });
  }

  const sessionRecipes: Record<string, ParsedRecipe> = context.recipes ?? {};

  let result;
  try {
    result = await mealPlanService.finalizePlan(userId, sessionId, plan, sessionRecipes);
  } catch (err) {
    if (err instanceof FinalizePlanError) {
      throw new HTTPException(400, { message: err.message });
    }
    throw err;
  }

  return c.json({ success: true, data: result });
});

export default router;
