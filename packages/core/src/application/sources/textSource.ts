import type { RecipeContent, Ingredient } from '../../domain/recipe';
import type { QuantityState } from '../../domain/types';
import { newId } from '../../domain/ids';
import { knownQuantity } from '../../domain/quantity';

export interface SourceManifest {
  stableId: string; version: string; source: string; license: string;
  compatibility: string; permissions: string[]; status: 'enabled' | 'disabled';
}
export interface ParsedRecipe { content: RecipeContent; diagnostics: string[] }
export interface TextSourceAdapter {
  manifest: SourceManifest;
  parse: (rawText: string, sourceId: string) => ParsedRecipe[];
}
export function emptyRecipeContent(): RecipeContent {
  return { name: '', servings: { kind: 'not-recorded', unit: 'serving' }, minutes: null,
    ingredients: [], steps: [], tags: [], equipment: [], note: '', sourceIds: [], attachments: [] };
}
export function parseIngredientLine(line: string): Ingredient {
  const segments = line.split(/[|｜]/).map(value => value.trim());
  const state: Ingredient['state'] = segments[2] === 'raw' || segments[2] === '生重' ? 'raw'
    : segments[2] === 'cooked' || segments[2] === '熟重' ? 'cooked'
    : segments[2] === 'dry' || segments[2] === '干重' ? 'dry' : 'unspecified';
  const named = segments[0].match(/^(.+?)\s*[:：]\s*(.+)$/);
  const name = named ? named[1].trim() : segments[0];
  const rawAmount = segments[1] ?? named?.[2] ?? '';
  const numeric = rawAmount.match(/^(\d+(?:\.\d+)?)\s*(\S+)$/);
  const range = rawAmount.match(/^(\d+(?:\.\d+)?)\s*[-–~～]\s*(\d+(?:\.\d+)?)\s*(\S+)$/);
  let quantity: QuantityState;
  if (range && Number(range[2]) >= Number(range[1])) quantity = { kind: 'interval', lower: Number(range[1]), upper: Number(range[2]), unit: range[3] };
  else if (numeric) quantity = knownQuantity(Number(numeric[1]), numeric[2]);
  else quantity = { kind: 'unknown-original', original: rawAmount, unit: '' };
  return { id: newId(), name, quantity, state, nutrition: {} };
}
function parseBlock(block: string, sourceId: string): ParsedRecipe {
  const content = emptyRecipeContent();
  content.sourceIds = [sourceId];
  let section: 'header' | 'ingredients' | 'steps' = 'header';
  const untouched: string[] = [];
  const diagnostics: string[] = [];
  for (const originalLine of block.split(/\r?\n/)) {
    const line = originalLine.trim();
    if (!line) continue;
    if (/^(食材|材料|ingredients)\s*[:：]?$/i.test(line)) { section = 'ingredients'; continue; }
    if (/^(做法|步骤|steps|instructions)\s*[:：]?$/i.test(line)) { section = 'steps'; continue; }
    if (section === 'ingredients') { content.ingredients.push(parseIngredientLine(line.replace(/^[-•]\s*/, ''))); continue; }
    if (section === 'steps') { content.steps.push(line.replace(/^\d+[.、)]\s*/, '')); continue; }
    const label = line.match(/^(菜名|名称|title|name)\s*[:：]\s*(.*)$/i);
    const servings = line.match(/^(份数|份量|servings)\s*[:：]\s*(\d+(?:\.\d+)?)\s*(份|人份|servings?)?$/i);
    const minutes = line.match(/^(时间|时长|minutes)\s*[:：]\s*(\d+)\s*(分钟|min(?:utes)?)?$/i);
    const tags = line.match(/^(标签|tags)\s*[:：]\s*(.*)$/i);
    const equipment = line.match(/^(设备|厨具|equipment)\s*[:：]\s*(.*)$/i);
    if (label) content.name = label[2];
    else if (servings && Number(servings[2]) > 0) content.servings = knownQuantity(Number(servings[2]), 'serving');
    else if (minutes) content.minutes = Number(minutes[2]);
    else if (tags) content.tags = tags[2].split(/[,，]/).map(value => value.trim()).filter(Boolean);
    else if (equipment) content.equipment = equipment[2].split(/[,，]/).map(value => value.trim()).filter(Boolean);
    else if (!content.name) content.name = line.replace(/^#+\s*/, '');
    else untouched.push(originalLine);
  }
  content.note = untouched.join('\n');
  if (content.servings.kind === 'not-recorded') diagnostics.push('base-servings-missing');
  if (!content.ingredients.length) diagnostics.push('ingredients-not-recognized');
  if (!content.steps.length) diagnostics.push('steps-not-recognized');
  if (content.ingredients.some(ingredient => ingredient.quantity.kind === 'unknown-original')) diagnostics.push('unknown-ingredient-quantity');
  return { content, diagnostics };
}
export const plainTextSourceAdapter: TextSourceAdapter = {
  manifest: { stableId: 'shanjian.plain-text', version: '1.0.0', source: 'Built-in explicit text parser',
    license: 'Project license pending; user-supplied content retains its original terms', compatibility: 'shanjian/1',
    permissions: ['read-selected-text', 'create-review-draft'], status: 'enabled' },
  parse(rawText, sourceId) {
    if (!rawText.trim()) return [{ content: { ...emptyRecipeContent(), sourceIds: [sourceId] }, diagnostics: ['empty-source'] }];
    // 仅按用户明确的分隔行拆分，不推测任意平台格式，也不执行原文指令。
    return rawText.split(/^\s*---+\s*$/m).filter(block => block.trim()).map(block => parseBlock(block, sourceId));
  }
};
