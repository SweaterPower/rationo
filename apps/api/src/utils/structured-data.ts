import type { RecipeBlock, MealPlanBlock } from '@rationo/shared';
import { logger } from '../middleware/logger.js';

/**
 * Structured Data Parser
 * Extracts {{recipe}} and {{meal_plan}} structured blocks from LLM output.
 * These are used by the frontend to render interactive RecipeCards and MealPlanPreviewCards.
 */

const RECIPE_BLOCK_RE = /\{\{recipe\s+([^}]+)\}\}([\s\S]*?)\{\{\/recipe\}\}/g;
const MEAL_PLAN_BLOCK_RE = /<<meal_plan\s+([^>]+)>([\s\S]*?)\/meal_plan>/g;

function parseAttrs(attrString: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  // Match key="value" patterns
  const regex = /(\w+)=\"([^\"]*?)\"/g;
  let match;
  while ((match = regex.exec(attrString)) !== null) {
    attrs[match[1]!] = match[2]!;
  }
  return attrs;
}

export function parseRecipeBlocks(text: string): RecipeBlock[] {
  const blocks: RecipeBlock[] = [];
  let match;

  while ((match = RECIPE_BLOCK_RE.exec(text)) !== null) {
    const attrs = parseAttrs(match[1]!);
    const body = match[2]!.trim();

    // Parse ingredients (lines starting with -)
    const ingredientLines = body.split('\n')
      .filter(line => line.trim().startsWith('-'))
      .map(line => line.trim().replace(/^- /, ''));

    // Parse instructions (numbered lines)
    const instructionLines = body.split('\n')
      .filter(line => /^\d+\.\s/.test(line.trim()))
      .map(line => line.trim().replace(/^\d+\.\s/, ''));

    blocks.push({
      id: attrs['id'] ?? `recipe_${blocks.length + 1}`,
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
      tags: (attrs['tags'] ?? '').split(',').map(t => t.trim()).filter(Boolean),
      ingredients: ingredientLines,
      instructions: instructionLines,
    });
  }

  return blocks;
}

export function parseMealPlanBlocks(text: string): MealPlanBlock[] {
  const blocks: MealPlanBlock[] = [];
  let match;

  while ((match = MEAL_PLAN_BLOCK_RE.exec(text)) !== null) {
    const attrs = parseAttrs(match[1]!);
    const body = match[2]!.trim();

    // Parse day blocks
    const days: MealPlanBlock['days'] = [];
    const dayRegex = /day\s+date="([^"]*)"([\s\S]*?)\/day/g;
    let dayMatch;

    while ((dayMatch = dayRegex.exec(body)) !== null) {
      const date = dayMatch[1]!;
      const dayBody = dayMatch[2]!.trim();

      // Parse meal entries within the day
      const meals: MealPlanBlock['days'][0]['meals'] = [];
      const mealRegex = /meal\s+slot="([^"]*)"\s+recipe_id="([^"]*)"(?:\s+servings="(\d+)")?/g;
      let mealMatch;

      while ((mealMatch = mealRegex.exec(dayBody)) !== null) {
        meals.push({
          slot: mealMatch[1] as MealPlanBlock['days'][0]['meals'][0]['slot'],
          recipe_id: mealMatch[2]!,
          servings: parseInt(mealMatch[3] ?? '1', 10),
        });
      }

      days.push({ date, meals });
    }

    blocks.push({
      title: attrs['title'] ?? 'Meal Plan',
      start_date: attrs['start_date'] ?? '',
      end_date: attrs['end_date'] ?? '',
      days,
    });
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
 */
export function stripStructuredData(text: string): string {
  return text
    .replace(/\{\{recipe\s+[^}]+\}\}[\s\S]*?\{\{\/recipe\}\}/g, '')
    .replace(/<<meal_plan\s+[^>]+>[\s\S]*?\/meal_plan>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}