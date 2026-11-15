import type { RecipeBlock, MealPlanBlock } from '@rationo/shared';
import { logger } from '../middleware/logger.js';

/**
 * Structured Data Parser
 * Extracts {{recipe}} and <<meal_plan>> structured blocks from LLM output.
 * These are used by the frontend to render interactive RecipeCards and MealPlanPreviewCards.
 *
 * The parser is deliberately tolerant: LLM output is freeform, so we accept
 * whitespace variations, single/double quotes, reordered meal attributes, and
 * optional angle brackets around `<day>`/`<meal>` lines. Truncated (unterminated)
 * blocks are salvaged so a partial stream still yields usable data.
 */

// Complete recipe block: {{recipe attrs}} ... {{/recipe}}
const RECIPE_BLOCK_RE = /\{\{\s*recipe\s+([^}]+?)\s*\}\}([\s\S]*?)\{\{\s*\/\s*recipe\s*\}\}/gi;
// Complete meal plan block: <<meal_plan attrs> ... /meal_plan>
const MEAL_PLAN_BLOCK_RE = /<<\s*meal_plan\s+([^>]+?)\s*>([\s\S]*?)\/\s*meal_plan\s*>/gi;
// A day entry: `day date="..." ... /day` (angle brackets optional)
const DAY_RE = /<?\s*day\s+date\s*=\s*"([^"]*)"[^>]*?>?([\s\S]*?)<?\s*\/\s*day\s*>?/gi;
// A meal entry: `meal slot="..." recipe_id="..." servings="..."` (angle brackets optional)
const MEAL_RE = /<?\s*meal\s+([^>\n]+)\s*\/?>?/gi;

// Fallback patterns for unterminated blocks (capture to end of text).
const RECIPE_BLOCK_OPEN_RE = /\{\{\s*recipe\s+([^}]+?)\s*\}\}([\s\S]*)$/i;
const MEAL_PLAN_BLOCK_OPEN_RE = /<<\s*meal_plan\s+([^>]+?)\s*>([\s\S]*)$/i;

function parseAttrs(attrString: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  // Support key="value" and key='value' with arbitrary whitespace.
  const regex = /(\w+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = regex.exec(attrString)) !== null) {
    attrs[match[1]!] = match[2] ?? match[3] ?? '';
  }
  return attrs;
}

function buildRecipeBlock(attrs: Record<string, string>, body: string, index: number): RecipeBlock {
  const trimmed = body.trim();

  // Ingredients: lines starting with -, *, or •
  const ingredientLines = trimmed
    .split('\n')
    .filter((line) => /^\s*[-*•]\s+/.test(line))
    .map((line) => line.trim().replace(/^[-*•]\s+/, ''));

  // Instructions: numbered lines (1. or 1))
  const instructionLines = trimmed
    .split('\n')
    .filter((line) => /^\s*\d+[.)]\s+/.test(line))
    .map((line) => line.trim().replace(/^\d+[.)]\s+/, ''));

  return {
    id: attrs['id'] ?? `recipe_${index + 1}`,
    title: attrs['title'] ?? 'Untitled',
    source: (attrs['source'] as RecipeBlock['source']) ?? 'llm_generated',
    source_id: attrs['source_id'],
    source_url: attrs['source_url'],
    servings: parseInt(attrs['servings'] ?? '4', 10),
    prep_time: parseInt(attrs['prep_time'] ?? '0', 10),
    cook_time: parseInt(attrs['cook_time'] ?? '0', 10),
    calories: parseInt(attrs['calories'] ?? '0', 10),
    protein: attrs['protein'] ?? '0g',
    fat: attrs['fat'] ?? '0g',
    carbs: attrs['carbs'] ?? '0g',
    tags: (attrs['tags'] ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
    ingredients: ingredientLines,
    instructions: instructionLines,
  };
}

function buildMealPlanBlock(attrs: Record<string, string>, body: string): MealPlanBlock {
  const days: MealPlanBlock['days'] = [];
  let dayMatch;

  DAY_RE.lastIndex = 0;
  while ((dayMatch = DAY_RE.exec(body)) !== null) {
    const date = dayMatch[1]!;
    const dayBody = dayMatch[2]!.trim();

    const meals: MealPlanBlock['days'][0]['meals'] = [];
    let mealMatch;
    MEAL_RE.lastIndex = 0;
    while ((mealMatch = MEAL_RE.exec(dayBody)) !== null) {
      const mealAttrs = parseAttrs(mealMatch[1]!);
      const recipeId = mealAttrs['recipe_id'];
      const slot = mealAttrs['slot'];
      // Require both slot and recipe_id — otherwise it's not a real meal entry.
      if (!recipeId || !slot) continue;
      meals.push({
        slot: slot as MealPlanBlock['days'][0]['meals'][0]['slot'],
        recipe_id: recipeId,
        servings: parseInt(mealAttrs['servings'] ?? '1', 10),
      });
    }

    days.push({ date, meals });
  }

  return {
    title: attrs['title'] ?? 'Meal Plan',
    start_date: attrs['start_date'] ?? '',
    end_date: attrs['end_date'] ?? '',
    days,
  };
}

export function parseRecipeBlocks(text: string): RecipeBlock[] {
  const blocks: RecipeBlock[] = [];
  let match;

  RECIPE_BLOCK_RE.lastIndex = 0;
  while ((match = RECIPE_BLOCK_RE.exec(text)) !== null) {
    const attrs = parseAttrs(match[1]!);
    blocks.push(buildRecipeBlock(attrs, match[2]!, blocks.length));
  }

  // Salvage an unterminated recipe block (e.g. stream truncated mid-block).
  if (blocks.length === 0) {
    const open = RECIPE_BLOCK_OPEN_RE.exec(text);
    if (open) {
      const attrs = parseAttrs(open[1]!);
      blocks.push(buildRecipeBlock(attrs, open[2]!, 0));
    }
  }

  return blocks;
}

export function parseMealPlanBlocks(text: string): MealPlanBlock[] {
  const blocks: MealPlanBlock[] = [];
  let match;

  MEAL_PLAN_BLOCK_RE.lastIndex = 0;
  while ((match = MEAL_PLAN_BLOCK_RE.exec(text)) !== null) {
    const attrs = parseAttrs(match[1]!);
    blocks.push(buildMealPlanBlock(attrs, match[2]!));
  }

  // Salvage an unterminated meal plan block.
  if (blocks.length === 0) {
    const open = MEAL_PLAN_BLOCK_OPEN_RE.exec(text);
    if (open) {
      const attrs = parseAttrs(open[1]!);
      blocks.push(buildMealPlanBlock(attrs, open[2]!));
    }
  }

  return blocks;
}

export interface ParsedStructuredData {
  recipes: RecipeBlock[];
  mealPlans: MealPlanBlock[];
}

/**
 * Parse all structured data blocks from an LLM response.
 */
export function parseStructuredData(text: string): ParsedStructuredData {
  const recipes = parseRecipeBlocks(text);
  const mealPlans = parseMealPlanBlocks(text);

  if (recipes.length > 0) {
    logger.info({ recipeCount: recipes.length }, 'Parsed recipe blocks from LLM response');
  }
  if (mealPlans.length > 0) {
    logger.info({ mealPlanCount: mealPlans.length }, 'Parsed meal plan blocks from LLM response');
  }

  return { recipes, mealPlans };
}

/**
 * Strip structured data blocks from text for plain message display.
 * Also removes unterminated blocks (truncated stream) so raw markup never leaks.
 */
export function stripStructuredData(text: string): string {
  return (
    text
      .replace(/\{\{\s*recipe\s+[^}]+?\s*\}\}[\s\S]*?\{\{\s*\/\s*recipe\s*\}\}/gi, '')
      .replace(/<<\s*meal_plan\s+[^>]+?\s*>[\s\S]*?\/\s*meal_plan\s*>/gi, '')
      // Leftover opening markers mean the block was never closed — drop the tail.
      .replace(/\{\{\s*recipe\b[\s\S]*$/i, '')
      .replace(/<<\s*meal_plan\b[\s\S]*$/i, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}
