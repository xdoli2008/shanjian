import { contentHash } from './types';
import type { AttachmentRef, ImmutableRecipeVersionRef, QuantityState, RevisionedRecord } from './types';
import { scaleQuantity } from './quantity';

export type RecipeVersionRef = ImmutableRecipeVersionRef;
export interface Ingredient {
  id: string;
  name: string;
  quantity: QuantityState;
  state: 'raw' | 'cooked' | 'dry' | 'unspecified';
  nutrition: Record<string, QuantityState>;
}
export interface RecipeContent {
  name: string;
  servings: QuantityState;
  minutes: number | null;
  ingredients: Ingredient[];
  steps: string[];
  tags: string[];
  equipment: string[];
  note: string;
  sourceIds: string[];
  attachments: AttachmentRef[];
}
export interface RecipeVersion extends RevisionedRecord, RecipeContent {
  kind: 'recipeVersion';
  recipeId: string;
  contentHash: string;
  basedOnVersionId: string | null;
  sequence: number;
  versionKind: 'original' | 'personal';
  label: string;
  changeReason: string;
}
export interface Recipe extends RevisionedRecord { kind: 'recipe'; name: string; currentVersionId: string; archived: boolean; favorite: boolean }
export interface ScaledRecipe {
  baseVersion: RecipeVersionRef;
  targetServings: number;
  ingredients: Ingredient[];
  steps: string[];
}
export async function hashRecipeContent(content: RecipeContent): Promise<string> {
  return contentHash(content);
}
export function scaleRecipeVersion(version: RecipeVersion, targetServings: number): ScaledRecipe {
  if (version.servings.kind !== 'known' || version.servings.value <= 0) throw new Error('BASE_SERVINGS_UNKNOWN');
  if (!Number.isFinite(targetServings) || targetServings <= 0) throw new Error('INVALID_TARGET_SERVINGS');
  const factor = targetServings / version.servings.value;
  return {
    baseVersion: { recipeId: version.recipeId, versionId: version.id, contentHash: version.contentHash },
    targetServings,
    ingredients: version.ingredients.map(item => ({ ...structuredClone(item), quantity: scaleQuantity(item.quantity, factor),
      nutrition: Object.fromEntries(Object.entries(item.nutrition).map(([key, quantity]) => [key, scaleQuantity(quantity, factor)])) })),
    steps: [...version.steps]
  };
}
