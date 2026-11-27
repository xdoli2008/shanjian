import type { AttachmentRef, ImmutableRecipeVersionRef, QuantityState, RevisionedRecord } from './types';
import type { MealSlot, PlanItemKind } from './planning';
export const mealNutritionBases = ['portion', 'total', 'per-100g', 'per-100ml'] as const;
export interface MealItem { id: string; itemKind: PlanItemKind; name: string; versionRef: ImmutableRecipeVersionRef | null; batchId: string | null; planEntryId: string | null; servings: QuantityState; nutritionMode: 'recipe' | 'manual' | 'unknown'; nutrition: Record<string, QuantityState>; nutritionBasis: typeof mealNutritionBases[number]; nutritionSource: string }
export interface MealInput { date: string; eatenAt: string; timezone: string; slot: MealSlot; items: MealItem[]; originalNote: string; rating: number | null; attachments: AttachmentRef[]; manualDateConfirmed: boolean; duplicateAcknowledged: boolean }
export interface MealRecord extends RevisionedRecord, MealInput { kind: 'mealRecord'; status: 'confirmed' | 'revoked'; revokedAt: string | null; goalSnapshotId: string | null; revisionCount: number }
export interface MealAudit extends RevisionedRecord { kind: 'mealRevisionAudit' | 'mealRevokeAudit'; mealId: string; before: MealRecord; after: MealRecord; reason: string }
export interface DateRange { start: string; end: string }
export interface RecipeStats { recipeId: string; versionId: string | null; cookedCount: number; eatenCount: number; ratingSampleCount: number; averageRating: number | null; originalNotes: string[] }
export const isValidMeal = (meal: MealRecord): boolean => meal.status === 'confirmed' && meal.revokedAt === null;
