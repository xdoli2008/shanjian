import { newRecord } from '../../domain/ids';
import { isObject, isRevisionedRecord } from '../../domain/types';
import type { GoalMetric, GoalSnapshot, GoalVersion } from '../../domain/goal';
import { goalForDate, validateGoal } from '../../domain/goal';
import { isIsoDate } from '../../domain/derive';
import type { Repository } from '@shanjian/core/ports/repository';
import { factPlan, idResult } from '../factPlan';
import { RepositoryError } from '../../ports/errors';
export interface GoalDraft { effectiveDate: string; source: string; reason: string; metrics: GoalMetric[]; nutritionEnabled?: boolean }
export function isGoalVersion(value: unknown): value is GoalVersion {
  return isRevisionedRecord(value) && value.kind === 'goalVersion' && isObject(value) && typeof value.effectiveDate === 'string' && isIsoDate(value.effectiveDate)
    && (value.nutritionEnabled === undefined || typeof value.nutritionEnabled === 'boolean')
    && typeof value.source === 'string' && typeof value.reason === 'string' && Array.isArray(value.metrics) && value.metrics.every(metric => isObject(metric)
      && typeof metric.id === 'string' && typeof metric.label === 'string' && typeof metric.lower === 'number' && Number.isFinite(metric.lower)
      && typeof metric.upper === 'number' && Number.isFinite(metric.upper) && metric.lower >= 0 && metric.lower <= metric.upper
      && typeof metric.unit === 'string' && (metric.basis === 'day' || metric.basis === 'meal') && typeof metric.scope === 'string' && (metric.enabled === undefined || typeof metric.enabled === 'boolean'));
}
export function snapshotGoalForFact(goal: GoalVersion, factDate: string): GoalSnapshot {
  if (!isIsoDate(factDate) || goal.effectiveDate > factDate) throw new Error('GOAL_NOT_EFFECTIVE_FOR_FACT_DATE');
  return { ...newRecord('goalSnapshot', goal.spaceId), versionId: goal.id, effectiveDate: goal.effectiveDate, recordedForDate: factDate, source: goal.source, metrics: structuredClone(goal.metrics), nutritionEnabled: goal.nutritionEnabled ?? true };
}
export class GoalService {
  constructor(readonly repository: Repository, readonly spaceId: string) {}
  async listGoalVersions(): Promise<GoalVersion[]> {
    return (await this.repository.listRecords(this.spaceId, 'goalVersion')).map(record => {
      if (!isGoalVersion(record)) throw new RepositoryError('CORRUPT_DATA', 'INVALID_GOAL_VERSION', record.id);
      return record;
    }).sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || (b.sequence ?? 0) - (a.sequence ?? 0));
  }
  async getGoalForDate(isoDate: string): Promise<GoalVersion | null> {
    if (!isIsoDate(isoDate)) throw new Error('INVALID_GOAL_DATE');
    return goalForDate(await this.listGoalVersions(), isoDate);
  }
  async saveGoalVersion(input: GoalDraft, operationId: string): Promise<{ id: string }> {
    if (input.nutritionEnabled !== false || input.metrics.length) validateGoal(input.metrics);
    if (input.nutritionEnabled !== false && !input.metrics.some(metric => metric.enabled !== false)) throw new Error('GOAL_ENABLED_METRIC_REQUIRED');
    if (!isIsoDate(input.effectiveDate) || !input.source.trim() || !input.reason.trim()) throw new Error('GOAL_DATE_SOURCE_REASON_REQUIRED');
    for (const metric of input.metrics) {
      if (!['day', 'meal'].includes(metric.basis) || !metric.scope.trim()) throw new Error('GOAL_BASIS_SCOPE_REQUIRED');
      const units: Record<string, string> = { energy: 'kcal', protein: 'g', fat: 'g', carbohydrate: 'g', sodium: 'mg' };
      if (units[metric.id] && metric.unit !== units[metric.id]) throw new Error(`GOAL_UNIT_MISMATCH:${metric.id}:${units[metric.id]}`);
    }
    const receipt = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'goal.version@1', intent: input, parseResult: idResult,
      build: async () => {
        const header = await this.repository.getRecord(this.spaceId, 'goal', 'goal-history');
        if (header && (!isObject(header) || !Number.isSafeInteger(header.sequence))) throw new Error('INVALID_GOAL_HISTORY');
        const sequence = header && isObject(header) ? Number(header.sequence) + 1 : 1;
        const version: GoalVersion = { ...newRecord('goalVersion', this.spaceId), effectiveDate: input.effectiveDate, source: input.source, reason: input.reason, metrics: structuredClone(input.metrics), nutritionEnabled: input.nutritionEnabled ?? true, sequence };
        const nextHeader = { ...(header ?? newRecord('goal', this.spaceId, 'goal-history')), sequence };
        return factPlan(this.spaceId, [nextHeader, version], { id: version.id });
      }
    }); return receipt.result;
  }
}
