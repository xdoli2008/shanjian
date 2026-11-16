import type { RevisionedRecord } from './types';

export interface GoalMetric { id: string; label: string; lower: number; upper: number; unit: string; basis: 'day' | 'meal'; scope: string; enabled?: boolean }
export interface GoalVersion extends RevisionedRecord {
  kind: 'goalVersion';
  sequence?: number;
  nutritionEnabled?: boolean;
  effectiveDate: string;
  source: string;
  reason: string;
  metrics: GoalMetric[];
}
export interface GoalSnapshot extends RevisionedRecord {
  kind: 'goalSnapshot';
  versionId: string;
  effectiveDate: string;
  recordedForDate: string;
  source: string;
  metrics: GoalMetric[];
  nutritionEnabled?: boolean;
}
export function validateGoal(metrics: readonly GoalMetric[]): void {
  if (!metrics.length) throw new Error('GOAL_METRIC_REQUIRED');
  for (const metric of metrics) {
    if (!metric.id.trim() || !metric.label.trim() || !metric.unit.trim() || !Number.isFinite(metric.lower)
      || !Number.isFinite(metric.upper) || metric.lower < 0 || metric.lower > metric.upper) throw new Error('INVALID_GOAL_RANGE');
    if (metric.enabled !== undefined && typeof metric.enabled !== 'boolean') throw new Error('INVALID_GOAL_ENABLED_STATE');
  }
  if (new Set(metrics.map(metric => metric.id)).size !== metrics.length) throw new Error('DUPLICATE_GOAL_METRIC');
}
export function goalForDate(versions: readonly GoalVersion[], date: string): GoalVersion | null {
  return versions.filter(version => version.effectiveDate <= date)
    .sort((left, right) => right.effectiveDate.localeCompare(left.effectiveDate) || (right.sequence ?? 0) - (left.sequence ?? 0) || right.createdAt.localeCompare(left.createdAt))[0] ?? null;
}
