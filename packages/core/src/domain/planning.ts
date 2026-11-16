import type { ImmutableRecipeVersionRef, QuantityState, RevisionedRecord } from './types';
import { isObject, isRevisionedRecord } from './types';
import { isQuantity } from './quantity';
import { isIsoDate } from './derive';
export const mealSlots = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
export type MealSlot = typeof mealSlots[number];
export type PlanItemKind = 'recipe' | 'simple' | 'eating-out' | 'leftover';
export interface PlanItemInput { date: string; slot: MealSlot; itemKind: PlanItemKind; name: string; versionRef: ImmutableRecipeVersionRef | null; batchId: string | null; servings: number; amount: QuantityState; note: string }
export interface PlanEntry extends RevisionedRecord, PlanItemInput { kind: 'planRecord'; status: 'planned' | 'executed' | 'cancelled'; locked: boolean; goalSnapshotId: string | null }
export interface PlanDraft extends RevisionedRecord { kind: 'planTemplate'; templateKind: 'draft' | 'template'; name: string; anchorDate: string; items: PlanItemInput[]; status: 'awaitingReview' | 'applied'; generatorKind: 'conditional-random' | 'manual' | 'template'; reasons: string[] }
export interface PlanGenerationInput { startDate: string; days: number; slots: MealSlot[]; servings: number; maxMinutes: number | null; allowRepeats: boolean; exclusions: string[]; equipment: string[] }
export function isPlanEntry(value: unknown): value is PlanEntry {
  return isRevisionedRecord(value) && value.kind === 'planRecord' && isObject(value) && typeof value.date === 'string' && isIsoDate(value.date)
    && mealSlots.some(slot => slot === value.slot) && ['recipe', 'simple', 'eating-out', 'leftover'].some(kind => kind === value.itemKind)
    && typeof value.name === 'string' && typeof value.servings === 'number' && Number.isFinite(value.servings) && value.servings > 0 && isQuantity(value.amount)
    && ['planned', 'executed', 'cancelled'].some(status => status === value.status) && typeof value.locked === 'boolean' && typeof value.note === 'string'
    && (value.batchId === null || typeof value.batchId === 'string') && (value.goalSnapshotId === null || typeof value.goalSnapshotId === 'string')
    && (value.versionRef === null || isObject(value.versionRef) && typeof value.versionRef.recipeId === 'string' && typeof value.versionRef.versionId === 'string' && typeof value.versionRef.contentHash === 'string');
}
