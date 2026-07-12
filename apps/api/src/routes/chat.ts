import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { ChatSessionService, MealPlanService, UserProfileService } from '../services/index.js';
import { LlmProviderService } from '../llm/provider.js';
import { buildSystemPrompt } from '../llm/system-prompt.js';
import { llmTools } from '../llm/tools.js';
import { parseStructuredData, stripStructuredData } from '../utils/structured-data.js';
import { createSessionSchema, sendMessageSchema } from '../types/validation.js';
import { HTTPException } from 'hono/http-exception';
import { logger } from '../middleware/logger.js';
import { getDb } from '@rationo/database';
import { recipes } from '@rationo/database';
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

  // Get user's LLM config
  const llmConfig = await providerService.getConfig(userId);
  if (!llmConfig?.id) {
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
router.patch('/sessions/:id', async (c) => {
  const userId = c.get('userId') as string;
  const sessionId = c.req.param('id');
  const body = await c.req.json();

  const session = await sessionService.getSession(sessionId);
  if (!session) throw new HTTPException(404, { message: 'Session not found' });
  if (session.userId !== userId) throw new HTTPException(403, { message: 'Forbidden' });

  const updated = await sessionService.updateSession(sessionId, body);
  return c.json({ success: true, data: updated });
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
    profile: profile ? {
      dietary_restrictions: profile.dietaryRestrictions ?? [],
      allergies: profile.allergies ?? [],
      disliked_ingredients: profile.dislikedIngredients ?? [],
      preferred_cuisines: profile.preferredCuisines ?? [],
      daily_calorie_target: profile.dailyCalorieTarget,
      protein_pct: profile.proteinPct ? Number(profile.proteinPct) : null,
      fat_pct: profile.fatPct ? Number(profile.fatPct) : null,
      carb_pct: profile.carbPct ? Number(profile.carbPct) : null,
      meals_per_day: profile.mealsPerDay ?? 3,
    } : null,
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
      role: m.role === 'tool_call' || m.role === 'tool_result' ? 'tool' as const : m.role as 'user' | 'assistant' | 'system',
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
      try {
        const result = providerService.createStreamResult(llmConfig, {
          messages: llmMessages,
          tools: llmTools,
        });

        let fullResponse = '';

        // Stream text chunks and tool calls as SSE events
        for await (const part of result.fullStream) {
          if (part.type === 'text-delta') {
            fullResponse += part.textDelta;
            controller.enqueue(
              new TextEncoder().encode(
                `data: ${JSON.stringify({ type: 'chunk', content: part.textDelta })}\n\n`
              )
            );
          } else if (part.type === 'tool-call') {
            controller.enqueue(
              new TextEncoder().encode(
                `data: ${JSON.stringify({ type: 'tool-call', tool: part.toolName, args: part.args })}\n\n`
              )
            );
          } else if (part.type === 'tool-result') {
            controller.enqueue(
              new TextEncoder().encode(
                `data: ${JSON.stringify({ type: 'tool-result', tool: part.toolName, result: part.result })}\n\n`
              )
            );
          }
        }

        // Parse structured data from the response
        const parsed = parseStructuredData(fullResponse);

        // Update session context with parsed recipes
        if (parsed.recipes.length > 0) {
          const updatedContext = { ...context };
          for (const block of parsed.recipes) {
            const recipeId = block.id;
            const existingRecipe = updatedContext.recipes[recipeId];
            updatedContext.recipes[recipeId] = {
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
          // Update recipe counter
          const maxNum = Math.max(
            ...parsed.recipes.map(r => parseInt(r.id.split('_')[1] ?? '0', 10)),
            updatedContext.recipeCounter ?? 0,
          );
          updatedContext.recipeCounter = maxNum;
          updatedContext.phase = 'suggesting_recipes';

          await sessionService.updateSession(sessionId, {
            context: updatedContext,
          });
        }

        // Update session context with parsed meal plan
        if (parsed.mealPlans.length > 0) {
          const plan = parsed.mealPlans[parsed.mealPlans.length - 1]!; // latest plan
          const updatedContext = { ...context };
          updatedContext.tentativePlan = {
            start_date: plan.start_date,
            end_date: plan.end_date,
            days: plan.days.map(d => ({
              date: d.date,
              meals: d.meals.map(m => ({
                date: d.date,
                slot: m.slot,
                recipe_id: m.recipe_id,
                servings: m.servings,
              })),
            })),
          };
          updatedContext.phase = 'planning';

          await sessionService.updateSession(sessionId, {
            context: updatedContext,
            status: 'planning',
          });
        }

        // Strip structured data for display
        const displayContent = stripStructuredData(fullResponse);

        // Save the assistant message (with structured data included for backend processing)
        await sessionService.addMessage(sessionId, {
          role: 'assistant',
          content: fullResponse, // Save full response with structured data
        });

        // Send completion event with structured data info
        controller.enqueue(
          new TextEncoder().encode(
            `data: ${JSON.stringify({
              type: 'done',
              content: displayContent || fullResponse,
              structuredData: {
                recipeCount: parsed.recipes.length,
                mealPlanCount: parsed.mealPlans.length,
              },
            })}\n\n`
          )
        );
      } catch (err: any) {
        logger.error({ err, message: err.message }, 'LLM streaming failed');
        controller.enqueue(
          new TextEncoder().encode(
            `data: ${JSON.stringify({ type: 'error', error: err.message ?? 'LLM request failed' })}\n\n`
          )
        );
      } finally {
        controller.close();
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

  // Persist recipes from session context into the DB recipes table
  // Build a mapping from session recipe IDs (e.g. "recipe_1") to DB UUIDs
  const db = getDb();
  const recipeIdMap: Record<string, string> = {};

  for (const [sessionRecipeId, recipe] of Object.entries(sessionRecipes)) {
    const [inserted] = await db
      .insert(recipes)
      .values({
        sourceId: recipe.source_id ?? sessionRecipeId,
        sourceType: recipe.source,
        sourceUrl: recipe.source_url ?? null,
        title: recipe.title,
        servings: recipe.servings,
        prepTimeMinutes: recipe.prep_time,
        cookTimeMinutes: recipe.cook_time,
        ingredients: recipe.ingredients,
        instructions: recipe.instructions,
        nutritionClaimed: {
          calories: recipe.calories,
          protein: recipe.protein,
          fat: recipe.fat,
          carbs: recipe.carbs,
        },
        nutritionValidated: recipe.nutritionValidated ?? null,
        isLlmGenerated: recipe.source === 'llm_generated',
      } as any)
      .returning({ id: recipes.id });

    recipeIdMap[sessionRecipeId] = inserted!.id;
  }

  // Create the meal plan with mapped recipe IDs
  const mealPlan = await mealPlanService.createMealPlan(userId, sessionId, {
    startDate: plan.start_date,
    endDate: plan.end_date,
    title: `Meal Plan (${plan.start_date} - ${plan.end_date})`,
    items: plan.days?.flatMap((day: any) =>
      day.meals.map((meal: any) => {
        const dbRecipeId = recipeIdMap[meal.recipe_id];
        if (!dbRecipeId) {
          logger.warn({ sessionRecipeId: meal.recipe_id }, 'Recipe not found in context during finalization — skipping');
          return [];
        }
        return {
          recipeId: dbRecipeId,
          date: meal.date,
          mealSlot: meal.slot,
          servingsPlanned: meal.servings,
        };
      }).flat()
    ) ?? [],
  });

  // Archive the session
  await sessionService.updateSession(sessionId, {
    status: 'completed',
  });

  return c.json({ success: true, data: { ...mealPlan, items: [] } });
});

export default router;