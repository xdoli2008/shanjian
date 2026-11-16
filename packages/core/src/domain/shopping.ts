import type { QuantityState, RevisionedRecord } from './types';
import type { MealSlot } from './planning';
import type { RecipeVersionRef } from './recipe';
export interface MealBoundary { date: string; slot: MealSlot }
export type ShoppingFrequency = 'daily' | 'every-2-days' | 'every-3-days' | 'weekly-fixed-day';
export interface ShoppingCycle extends RevisionedRecord { kind: 'shoppingCycle'; purchaseDate: string; start: MealBoundary; end: MealBoundary; frequency: ShoppingFrequency; weekdays: number[]; closed: boolean }
export interface DemandSource { planId: string; date: string; slot: MealSlot; versionRef: RecipeVersionRef | null; ingredientId: string; quantity: QuantityState }
export interface ShoppingDemandRow { key: string; name: string; unit: string; state: 'raw' | 'cooked' | 'dry' | 'unspecified'; quantity: QuantityState; sourceRefs: DemandSource[]; conversionProofs: string[] }
export interface ShoppingDemand { cycleId: string; rows: ShoppingDemandRow[]; coveredEntryIds: string[]; planRevisions: Record<string, number> }
export interface ShoppingList extends RevisionedRecord { kind: 'shoppingList'; cycleId: string; demand: ShoppingDemand; appliedAt: string | null }
export interface ShoppingFact extends RevisionedRecord { kind: 'shoppingExistingFact' | 'shoppingBoughtFact' | 'shoppingManualFact' | 'shoppingDeferredFact'; cycleId: string; rowKey: string; name: string; state: ShoppingDemandRow['state']; quantity: QuantityState; active: boolean; note: string }
export interface ShoppingDisplayRow extends ShoppingDemandRow { existing: QuantityState | null; bought: QuantityState | null; toBuy: QuantityState; status: 'needed' | 'bought' | 'manual' | 'deferred' | 'bought_pending_arrangement'; manual: boolean }
export interface ShoppingDiff { cycleId: string; expectedRevision: number; demand: ShoppingDemand; added: string[]; removed: string[]; changed: string[]; rows: ShoppingDisplayRow[]; sourceLedgerRevision: number | null }
