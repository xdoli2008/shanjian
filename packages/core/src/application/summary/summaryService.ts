import { isObject, isRevisionedRecord } from '../../domain/types';
import type { RevisionedRecord } from '../../domain/types';
import { newRecord, recordKey } from '../../domain/ids';
import { goalForDate } from '../../domain/goal';
import type { GoalSnapshot, GoalVersion } from '../../domain/goal';
import type { MealRecord } from '../../domain/meal';
import { isValidMeal } from '../../domain/meal';
import type { CookingBatch } from '../../domain/cooking';
import type { RecipeVersion } from '../../domain/recipe';
import { combineEstimates, mealItemMetric, recipeMetric } from '../../domain/nutrition';
import type { Estimate } from '../../domain/nutrition';
import { knownQuantity } from '../../domain/quantity';
import type { PlanEntry, PlanItemInput } from '../../domain/planning';
import { mealSlots } from '../../domain/planning';
import type { AdjustmentChange, AdjustmentProposal, DailySummary, SummaryBucket } from '../../domain/summary';
import type { MealBoundary } from '../../domain/shopping';
import { boundaryKey } from '../shopping/shoppingService';
import { previewPlanShoppingDiffs } from '../shopping/planShopping';
import type { Repository } from '@shanjian/core/ports/repository';
import { factPlan, idResult } from '../factPlan';
import { mutationRevisionKey } from '@shanjian/core/ports/mutation';
import { MealService } from '../meals/mealService';
import { PlanService, recipePlanInput } from '../planning/planService';
import { nextPlanLedger } from '../planning/planLedger';
import { RecipeService } from '../recipes/recipeService';
import { GoalService } from '../goals/goalService';
import { CookingService } from '../cooking/cookingService';
export interface DailySummaryInput { date: string; meals: MealRecord[]; entries: PlanEntry[]; versions: RecipeVersion[]; goalVersions: GoalVersion[]; goalSnapshots: GoalSnapshot[]; batches: CookingBatch[] }
function combineParts(parts: Estimate[], unit: string): Estimate {
  if (!parts.length) return combineEstimates([], unit);
  const base = combineEstimates(parts.map(part => part.value), unit); const known = parts.flatMap(part => part.knownPart ? [part.knownPart] : []);
  return { ...base, knownPart: known.length ? combineEstimates(known, unit).value : null, status: base.status === 'complete' ? 'complete' : known.length ? 'partial' : 'unknown' };
}
export function buildDailySummary(input: DailySummaryInput): DailySummary {
  const meals = input.meals.filter(meal => meal.date === input.date && isValidMeal(meal)); const plans = input.entries.filter(entry => entry.date === input.date && entry.status === 'planned');
  const ids = [...new Set(meals.flatMap(meal => meal.goalSnapshotId ? [meal.goalSnapshotId] : []))]; const historical = ids.map(id => input.goalSnapshots.find(snapshot => snapshot.id === id)); const historicalVersions = new Set(historical.flatMap(snapshot => snapshot ? [snapshot.versionId] : []));
  const datedGoal = goalForDate(input.goalVersions, input.date); const goal = historical.find(snapshot => snapshot !== undefined) ?? (meals.length ? null : datedGoal); const nutritionEnabled = goal?.nutritionEnabled !== false;
  const metrics = nutritionEnabled ? (goal?.metrics ?? []).filter(metric => metric.enabled !== false) : []; const units = !nutritionEnabled ? {} : metrics.length ? Object.fromEntries(metrics.map(metric => [metric.id, metric.unit])) : { energy: 'kcal', protein: 'g', carbohydrate: 'g', sodium: 'mg' };
  const actual: SummaryBucket = { count: meals.length, estimates: {} }; const remainingPlan: SummaryBucket = { count: plans.length, estimates: {} }; const projected: SummaryBucket = { count: meals.length + plans.length, estimates: {} };
  const missingReasons = [...(goal ? [] : ['goal-unrecorded']), ...(meals.some(meal => !meal.goalSnapshotId) ? ['some-meal-goal-snapshots-unrecorded'] : []), ...(ids.some((_id, index) => !historical[index]) ? ['historical-goal-snapshot-missing'] : []), ...(historicalVersions.size > 1 ? ['mixed-historical-goal-versions'] : [])];
  const covered = new Set([...meals.map(meal => meal.slot), ...plans.map(plan => plan.slot)]); const gaps = mealSlots.filter(slot => slot !== 'snack' && !covered.has(slot)).map(slot => `unrecorded-meal:${slot}`);
  for (const [metric, unit] of Object.entries(units)) {
    const eaten = meals.flatMap(meal => meal.items.map(item => mealItemMetric(item, input.versions, metric, unit)));
    const future = plans.map(plan => {
      const ref = plan.versionRef ?? input.batches.find(batch => batch.id === plan.batchId)?.versionRef; const version = input.versions.find(item => item.id === ref?.versionId && item.contentHash === ref.contentHash);
      return version ? recipeMetric(version, knownQuantity(plan.servings, 'serving'), metric, unit) : combineEstimates([{ kind: 'insufficient-data', unit, missingReasons: [`plan-unquantified:${plan.name}`] }], unit);
    });
    actual.estimates[metric] = combineParts(eaten, unit); remainingPlan.estimates[metric] = combineParts(future, unit); projected.estimates[metric] = combineParts([...eaten, ...future], unit);
    if (gaps.length && projected.estimates[metric].status !== 'not-recorded') {
      const estimate = projected.estimates[metric]; estimate.missingReasons.push(...gaps); estimate.status = estimate.knownPart ? 'partial' : 'unknown'; estimate.value = { kind: 'insufficient-data', unit, missingReasons: estimate.missingReasons };
    }
  }
  missingReasons.push(...gaps, ...Object.values(actual.estimates).flatMap(value => value.missingReasons));
  const values = Object.values(actual.estimates); const estimateStatus = values.every(value => value.status === 'complete') && !missingReasons.length ? 'complete' : values.some(value => value.knownPart !== null) ? 'partial' : 'unknown';
  return { date: input.date, nutritionEnabled, actual, remainingPlan, projected, goalMetrics: metrics, historicalGoalSnapshotIds: ids, goalSource: goal?.source ?? null, estimateStatus, missingReasons: [...new Set(missingReasons)] };
}
export interface AdjustmentInput { summary: DailySummary; entries: PlanEntry[]; versions: RecipeVersion[]; boundary: MealBoundary; requested: { entryId: string; versionId: string; servings: number }[] }
export function proposeFutureAdjustments(input: AdjustmentInput) {
  const historicalGoalSnapshotId = input.summary.historicalGoalSnapshotIds[0]; const reasons: string[] = [];
  if (!historicalGoalSnapshotId || !input.summary.goalMetrics.length) return { status: 'insufficient-data' as const, changes: [], historicalGoalSnapshotId: null, reasons: ['historical-goal-snapshot-required; set a goal before recording the actual meal'] };
  const changes: AdjustmentChange[] = [];
  for (const requested of input.requested) {
    const entry = input.entries.find(item => item.id === requested.entryId); const version = input.versions.find(item => item.id === requested.versionId);
    if (!entry || entry.status !== 'planned' || entry.locked || boundaryKey(entry) <= boundaryKey(input.boundary)) { reasons.push(`protected-or-past:${requested.entryId}`); continue; }
    if (!version || !Number.isFinite(requested.servings) || requested.servings <= 0) { reasons.push(`candidate-invalid:${requested.entryId}`); continue; }
    const before: PlanItemInput = { date: entry.date, slot: entry.slot, itemKind: entry.itemKind, name: entry.name, versionRef: entry.versionRef, batchId: entry.batchId, servings: entry.servings, amount: entry.amount, note: entry.note };
    changes.push({ entryId: entry.id, expectedRevision: entry.revision, before, after: recipePlanInput(version, entry.date, entry.slot, requested.servings) });
  }
  reasons.push(...input.summary.missingReasons, 'user-reviewed-future-change; no skipped meals or compensation advice; adequacy is unverified');
  return { status: changes.length ? 'review' as const : 'no-feasible-change' as const, changes, historicalGoalSnapshotId, reasons };
}
export function isGoalSnapshot(value: unknown): value is GoalSnapshot { return isRevisionedRecord(value) && value.kind === 'goalSnapshot' && isObject(value) && typeof value.versionId === 'string' && typeof value.effectiveDate === 'string' && typeof value.recordedForDate === 'string' && typeof value.source === 'string' && Array.isArray(value.metrics); }
export function isAdjustmentProposal(value: unknown): value is AdjustmentProposal { return isRevisionedRecord(value) && value.kind === 'moduleState' && isObject(value) && value.moduleType === 'future-adjustment' && typeof value.historicalGoalSnapshotId === 'string' && Array.isArray(value.changes) && Array.isArray(value.shoppingDiffs) && isObject(value.boundary) && (value.status === 'awaitingReview' || value.status === 'applied'); }
export class SummaryService {
  constructor(readonly repository: Repository, readonly spaceId: string) {}
  async facts() {
    const actualLedger = await this.repository.getRecord(this.spaceId, 'moduleState', 'actual-index'); const planLedger = await nextPlanLedger(this.repository, this.spaceId);
    const records = await this.repository.listRecords(this.spaceId); const catalog = await new RecipeService(this.repository, this.spaceId).catalog();
    if (records.some(record => record.kind === 'goalSnapshot' && !isGoalSnapshot(record))) throw new Error('HISTORICAL_GOAL_SNAPSHOT_INVALID');
    return { meals: await new MealService(this.repository, this.spaceId).list(), entries: await new PlanService(this.repository, this.spaceId).list(), versions: catalog.versions, catalog,
      goalVersions: await new GoalService(this.repository, this.spaceId).listGoalVersions(), goalSnapshots: records.filter(isGoalSnapshot), batches: (await new CookingService(this.repository, this.spaceId).state()).batches, proposals: records.filter(isAdjustmentProposal), actualRevision: actualLedger?.revision ?? null, planRevision: planLedger.revision || null };
  }
  async daily(date: string) { const facts = await this.facts(); return { ...facts, summary: buildDailySummary({ ...facts, date }) }; }
  private async currentBoundary(): Promise<MealBoundary> {
    const profile = await this.repository.profile(this.spaceId); if (!profile) throw new Error('LOCAL_PROFILE_REQUIRED');
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: profile.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date());
    const part = (key: string) => parts.find(value => value.type === key)?.value;
    const hour = Number(part('hour')); return { date: `${part('year')}-${part('month')}-${part('day')}`, slot: hour >= 20 ? 'dinner' : hour >= 14 ? 'lunch' : 'breakfast' };
  }
  async createProposal(date: string, boundary: MealBoundary, requested: AdjustmentInput['requested'], operationId: string) {
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'summary.propose@1', intent: { date, boundary, requested }, parseResult: idResult, build: async () => {
      const now = await this.currentBoundary(); const effectiveBoundary = boundaryKey(boundary) > boundaryKey(now) ? boundary : now;
      const facts = await this.daily(date); const proposed = proposeFutureAdjustments({ ...facts, boundary: effectiveBoundary, requested });
      if (proposed.status !== 'review' || !proposed.historicalGoalSnapshotId) throw new Error(`ADJUSTMENT_${proposed.status}:${proposed.reasons.join('; ')}`);
      const after = facts.entries.map(entry => { const change = proposed.changes.find(item => item.entryId === entry.id); return change ? { ...entry, ...change.after, revision: entry.revision + 1 } : entry; });
      const shoppingDiffs = await previewPlanShoppingDiffs(this.repository, this.spaceId, after, facts.planRevision);
      const proposal: AdjustmentProposal = { ...newRecord('moduleState', this.spaceId), moduleType: 'future-adjustment', status: 'awaitingReview', historicalGoalSnapshotId: proposed.historicalGoalSnapshotId, sourceActualRevision: facts.actualRevision, boundary: effectiveBoundary, changes: proposed.changes, shoppingDiffs, reasons: proposed.reasons };
      const plan = factPlan(this.spaceId, [proposal], { id: proposal.id }); plan.checks = [{ store: 'records', key: recordKey(this.spaceId, 'moduleState', 'actual-index'), revision: facts.actualRevision }, { store: 'records', key: recordKey(this.spaceId, 'moduleState', 'plan-index'), revision: facts.planRevision }]; return plan;
    } }); return result.result;
  }
  async applyAdjustmentProposal(proposalId: string, expectedRevision: number, operationId: string) {
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'summary.apply@1', intent: { proposalId, expectedRevision }, parseResult: idResult, build: async () => {
      const record = await this.repository.getRecord(this.spaceId, 'moduleState', proposalId); if (!isAdjustmentProposal(record) || record.status !== 'awaitingReview') throw new Error('ADJUSTMENT_PROPOSAL_UNAVAILABLE');
      const snapshot = await this.repository.getRecord(this.spaceId, 'goalSnapshot', record.historicalGoalSnapshotId); if (!isGoalSnapshot(snapshot)) throw new Error('ADJUSTMENT_HISTORICAL_GOAL_MISSING');
      const actualRevision = (await this.repository.getRecord(this.spaceId, 'moduleState', 'actual-index'))?.revision ?? null;
      if (actualRevision !== record.sourceActualRevision) throw new Error('ACTUAL_RECORDS_CHANGED_REVIEW_ADJUSTMENT_AGAIN');
      const now = await this.currentBoundary();
      if (record.changes.some(change => boundaryKey(change.after) <= boundaryKey(record.boundary) || boundaryKey(change.after) <= boundaryKey(now))) throw new Error('ADJUSTMENT_NOT_FUTURE');
      const prepared = await new PlanService(this.repository, this.spaceId).prepareConfirmedChanges(record.changes.map(change => ({ entryId: change.entryId, input: change.after, expectedRevision: change.expectedRevision })), record.shoppingDiffs);
      const key = recordKey(this.spaceId, 'moduleState', record.id); const updated: RevisionedRecord = { ...record, status: 'applied' } as AdjustmentProposal;
      return { ...prepared, writes: [...prepared.writes, { store: 'records' as const, key, record: updated }], expectedRevisions: { ...prepared.expectedRevisions, [mutationRevisionKey('records', key)]: expectedRevision }, checks: [{ store: 'records' as const, key: recordKey(this.spaceId, 'moduleState', 'actual-index'), revision: record.sourceActualRevision }], result: { id: record.id } };
    } }); return result.result;
  }
}
