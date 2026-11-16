import type { RevisionedRecord } from './types';
import type { Estimate } from './nutrition';
import type { GoalMetric } from './goal';
import type { MealBoundary, ShoppingDiff } from './shopping';
import type { PlanItemInput } from './planning';
export interface SummaryBucket { count: number; estimates: Record<string, Estimate> }
export interface DailySummary { date: string; nutritionEnabled: boolean; actual: SummaryBucket; remainingPlan: SummaryBucket; projected: SummaryBucket; goalMetrics: GoalMetric[]; historicalGoalSnapshotIds: string[]; goalSource: string | null; estimateStatus: 'complete' | 'partial' | 'unknown'; missingReasons: string[] }
export interface AdjustmentChange { entryId: string; expectedRevision: number; before: PlanItemInput; after: PlanItemInput }
export interface AdjustmentProposal extends RevisionedRecord { kind: 'moduleState'; moduleType: 'future-adjustment'; status: 'awaitingReview' | 'applied'; historicalGoalSnapshotId: string; sourceActualRevision: number | null; boundary: MealBoundary; changes: AdjustmentChange[]; shoppingDiffs: ShoppingDiff[]; reasons: string[] }
