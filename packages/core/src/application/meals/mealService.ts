import type { RevisionedRecord, AiDraftHandoff } from '../../domain/types';
import { isObject, isRevisionedRecord } from '../../domain/types';
import { newRecord, recordKey } from '../../domain/ids';
import { isIsoDate, localDate } from '../../domain/derive';
import { mealSlots } from '../../domain/planning';
import type { PlanEntry } from '../../domain/planning';
import { isKnown, isQuantity, servingUnits } from '../../domain/quantity';
import type { CookingBatch } from '../../domain/cooking';
import type { DateRange, MealAudit, MealInput, MealItem, MealRecord, RecipeStats } from '../../domain/meal';
import { isValidMeal, mealNutritionBases } from '../../domain/meal';
import type { Repository } from '@shanjian/core/ports/repository';
import { factPlan, idResult } from '../factPlan';
import { mutationRevisionKey } from '@shanjian/core/ports/mutation';
import { RecipeService } from '../recipes/recipeService';
import { CookingService } from '../cooking/cookingService';
import { PlanService } from '../planning/planService';
import { nextPlanLedger } from '../planning/planLedger';
import { GoalService, snapshotGoalForFact } from '../goals/goalService';
export function isMealItem(value: unknown): value is MealItem {
  return isObject(value) && typeof value.id === 'string' && typeof value.name === 'string' && ['recipe', 'simple', 'eating-out', 'leftover'].some(kind => kind === value.itemKind) && isQuantity(value.servings)
    && (value.versionRef === null || isObject(value.versionRef) && typeof value.versionRef.recipeId === 'string' && typeof value.versionRef.versionId === 'string' && typeof value.versionRef.contentHash === 'string')
    && (value.batchId === null || typeof value.batchId === 'string') && (value.planEntryId === null || typeof value.planEntryId === 'string') && ['recipe', 'manual', 'unknown'].some(mode => mode === value.nutritionMode)
    && isObject(value.nutrition) && Object.values(value.nutrition).every(isQuantity) && mealNutritionBases.some(basis => basis === value.nutritionBasis) && typeof value.nutritionSource === 'string';
}
export function isMealRecord(value: unknown): value is MealRecord {
  return isRevisionedRecord(value) && value.kind === 'mealRecord' && isObject(value) && typeof value.date === 'string' && isIsoDate(value.date) && typeof value.eatenAt === 'string' && Number.isFinite(Date.parse(value.eatenAt))
    && typeof value.timezone === 'string' && mealSlots.some(slot => slot === value.slot) && Array.isArray(value.items) && value.items.every(isMealItem)
    && ['confirmed', 'revoked'].some(status => status === value.status) && (value.revokedAt === null || typeof value.revokedAt === 'string') && (value.goalSnapshotId === null || typeof value.goalSnapshotId === 'string')
    && typeof value.originalNote === 'string' && (value.rating === null || typeof value.rating === 'number' && Number.isInteger(value.rating) && value.rating >= 1 && value.rating <= 5) && Array.isArray(value.attachments);
}
export interface MealFormDraft extends RevisionedRecord { kind: 'moduleState'; moduleType: 'meal-draft'; input: MealInput; status: 'awaitingReview' | 'confirmed'; confirmedRecordId: string | null }
export function isMealFormDraft(value: unknown): value is MealFormDraft { if (!isObject(value) || !isObject(value.input)) return false; const input = value.input; return isRevisionedRecord(value) && value.kind === 'moduleState' && value.moduleType === 'meal-draft'
  && typeof value.input.date === 'string' && isIsoDate(value.input.date) && typeof value.input.eatenAt === 'string' && Number.isFinite(Date.parse(value.input.eatenAt)) && typeof value.input.timezone === 'string'
  && mealSlots.some(slot => slot === input.slot) && Array.isArray(value.input.items) && value.input.items.every(isMealItem) && typeof value.input.originalNote === 'string'
  && (value.input.rating === null || typeof value.input.rating === 'number' && Number.isInteger(value.input.rating) && value.input.rating >= 1 && value.input.rating <= 5) && Array.isArray(value.input.attachments)
  && typeof value.input.manualDateConfirmed === 'boolean' && typeof value.input.duplicateAcknowledged === 'boolean'
  && (value.status === 'awaitingReview' && value.confirmedRecordId === null || value.status === 'confirmed' && typeof value.confirmedRecordId === 'string'); }
export function mealInputFromHandoff(handoff: AiDraftHandoff, initial: MealInput): MealInput {
  if (handoff.target !== 'meal' || handoff.schemaVersion !== 1 || handoff.reviewStatus !== 'awaitingOwner' || initial.items.length !== 1) throw new Error('AI_MEAL_HANDOFF_INVALID');
  const next = structuredClone(initial);
  for (const [key, value] of Object.entries(handoff.payload)) {
    if (!handoff.allowedFields.includes(key)) throw new Error(`AI_MEAL_FIELD_REJECTED:${key}`);
    if (key === 'date' && typeof value === 'string') next.date = value;
    else if (key === 'slot' && mealSlots.some(slot => slot === value)) next.slot = value as MealInput['slot'];
    else if (key === 'name' && typeof value === 'string') next.items[0].name = value;
    else if (key === 'note' && typeof value === 'string') next.originalNote = value;
    else if (key === 'servings' && isQuantity(value)) next.items[0].servings = value;
    else if (key === 'nutrition' && isObject(value) && Object.values(value).every(isQuantity)) { next.items[0].nutrition = value as Record<string, MealItem['servings']>; next.items[0].nutritionMode = 'manual'; next.items[0].nutritionSource = 'AI estimate; user review required'; }
    else throw new Error(`AI_MEAL_FIELD_INVALID:${key}`);
  }
  return next;
}
export class MealService {
  constructor(readonly repository: Repository, readonly spaceId: string) {}
  async list(): Promise<MealRecord[]> { return (await this.repository.listRecords(this.spaceId, 'mealRecord')).map(record => { if (!isMealRecord(record)) throw new Error(`INVALID_MEAL_RECORD:${record.id}`); return record; }); }
  async drafts(): Promise<MealFormDraft[]> { return (await this.repository.listRecords(this.spaceId, 'moduleState')).filter(isMealFormDraft); }
  async saveMealDraft(input: MealInput, draftId: string, expectedRevision: number | null, operationId: string) {
    if (!draftId.startsWith('meal-draft:')) throw new Error('MEAL_DRAFT_ID_INVALID');
    const receipt = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'meal.save-draft@1', intent: { input, draftId, expectedRevision }, parseResult: idResult, build: async () => {
      const old = await this.repository.getRecord(this.spaceId, 'moduleState', draftId);
      if (old && (!isMealFormDraft(old) || old.status !== 'awaitingReview')) throw new Error('MEAL_DRAFT_ALREADY_CONFIRMED_OR_INVALID');
      const record: MealFormDraft = { ...(old ?? newRecord('moduleState', this.spaceId, draftId)), kind: 'moduleState', moduleType: 'meal-draft', input: structuredClone(input), status: 'awaitingReview', confirmedRecordId: null };
      if (!isMealFormDraft(record)) throw new Error('MEAL_DRAFT_INPUT_INVALID');
      return factPlan(this.spaceId, [record], { id: draftId }, { [draftId]: expectedRevision });
    } }); return receipt.result;
  }
  private validate(input: MealInput) {
    if (!isIsoDate(input.date) || !Number.isFinite(Date.parse(input.eatenAt)) || !mealSlots.includes(input.slot) || !input.items.length || !input.items.every(isMealItem) || input.items.some(item => !item.name.trim()) || new Set(input.items.map(item => item.id)).size !== input.items.length) throw new Error('MEAL_DATE_TIME_ITEMS_INVALID');
    const naturalDate = localDate(input.timezone, new Date(input.eatenAt)); if (naturalDate !== input.date && !input.manualDateConfirmed) throw new Error(`MEAL_DATE_OVERRIDE_CONFIRMATION_REQUIRED:${naturalDate}`);
    if (input.rating !== null && (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5)) throw new Error('MEAL_RATING_INVALID');
    const recipes = input.items.flatMap(item => item.versionRef ? [item.versionRef.recipeId] : []); if (new Set(recipes).size !== recipes.length && !input.duplicateAcknowledged) throw new Error('MEAL_DUPLICATE_RECIPE_REVIEW_REQUIRED');
    const plans = input.items.flatMap(item => item.planEntryId ? [item.planEntryId] : []); if (new Set(plans).size !== plans.length) throw new Error('MEAL_DUPLICATE_PLAN_REFERENCE');
    for (const item of input.items) {
      if (item.nutritionMode === 'manual' && !item.nutritionSource.trim()) throw new Error('MEAL_NUTRITION_SOURCE_REQUIRED');
      if (item.itemKind === 'recipe' && !item.versionRef || item.itemKind === 'leftover' && !item.batchId) throw new Error('MEAL_RECIPE_OR_BATCH_SELECTION_REQUIRED');
      if (item.versionRef && item.servings.unit !== 'serving') throw new Error('MEAL_RECIPE_PORTION_UNIT_MUST_BE_SERVING: use numeric portions, not ingredient weight.');
    }
  }
  private async build(input: MealInput, existing: MealRecord | null, mode: 'confirm' | 'revise' | 'revoke', expectedRevision: number | null) {
    this.validate(input); const actualLedger = await this.repository.getRecord(this.spaceId, 'moduleState', 'actual-index') ?? newRecord('moduleState', this.spaceId, 'actual-index');
    const ledger = await nextPlanLedger(this.repository, this.spaceId); const plans = await new PlanService(this.repository, this.spaceId).list(); const meals = await this.list();
    const catalog = await new RecipeService(this.repository, this.spaceId).catalog(); const batches = (await new CookingService(this.repository, this.spaceId).state()).batches;
    if (existing && !isValidMeal(existing)) throw new Error('MEAL_ALREADY_REVOKED');
    for (const item of input.items) {
      if (item.versionRef && !catalog.versions.some(version => version.id === item.versionRef!.versionId && version.recipeId === item.versionRef!.recipeId && version.contentHash === item.versionRef!.contentHash)) throw new Error(`MEAL_VERSION_REFERENCE_MISSING:${item.id}`);
      if (item.batchId) {
        const batch = batches.find(value => value.id === item.batchId); if (!batch || item.versionRef?.versionId !== batch.versionRef.versionId || !isKnown(item.servings)) throw new Error(`MEAL_BATCH_OR_QUANTITY_INVALID:${item.id}`);
        servingUnits(item.servings.value);
      }
      if (item.planEntryId) { const plan = plans.find(value => value.id === item.planEntryId); if (!plan || plan.status === 'cancelled') throw new Error(`MEAL_PLAN_CANCELLED_OR_MISSING:${item.planEntryId}`); }
    }
    const goal = existing && existing.date === input.date ? null : await new GoalService(this.repository, this.spaceId).getGoalForDate(input.date); const snapshot = goal ? snapshotGoalForFact(goal, input.date) : null;
    const next: MealRecord = { ...(existing ?? newRecord('mealRecord', this.spaceId)), ...structuredClone(input), status: mode === 'revoke' ? 'revoked' : 'confirmed', revokedAt: mode === 'revoke' ? new Date().toISOString() : null,
      goalSnapshotId: existing && existing.date === input.date ? existing.goalSnapshotId : snapshot?.id ?? null, revisionCount: (existing?.revisionCount ?? 0) + (mode === 'revise' ? 1 : 0) };
    const after = [...meals.filter(meal => meal.id !== next.id), next].filter(isValidMeal); const records: RevisionedRecord[] = [next, actualLedger]; if (snapshot) records.push(snapshot);
    const affectedBatches = new Set([...(existing?.items ?? []), ...next.items].flatMap(item => item.batchId ? [item.batchId] : []));
    for (const batchId of affectedBatches) {
      const batch = batches.find(value => value.id === batchId); if (!batch) throw new Error(`MEAL_BATCH_MISSING:${batchId}`);
      const consumptions = after.flatMap(meal => { const items = meal.items.filter(item => item.batchId === batchId); const units = items.reduce((sum, item) => { if (!isKnown(item.servings)) throw new Error('BATCH_CONSUMPTION_QUANTITY_UNKNOWN'); return sum + servingUnits(item.servings.value); }, 0); return units > 0 ? [{ mealRecordId: meal.id, servings: units / 1000000 }] : []; });
      const consumed = consumptions.reduce((sum, item) => sum + servingUnits(item.servings), 0); const produced = servingUnits(batch.producedServings);
      if (consumed > produced) throw new Error(`batch_overconsumption:${batchId}: produced=${batch.producedServings}, consumed=${consumed / 1000000}`);
      records.push({ ...batch, consumptions, remainingServings: (produced - consumed) / 1000000 } as CookingBatch);
    }
    const affectedPlans = new Set([...(existing?.items ?? []), ...next.items].flatMap(item => item.planEntryId ? [item.planEntryId] : [])); let planChanged = false;
    for (const planId of affectedPlans) {
      const plan = plans.find(value => value.id === planId); if (!plan) throw new Error('MEAL_PLAN_MISSING');
      const executed = after.some(meal => meal.items.some(item => item.planEntryId === planId && !(isKnown(item.servings) && item.servings.value === 0)));
      const status = executed ? 'executed' : 'planned'; if (plan.status !== status) { records.push({ ...plan, status } as PlanEntry); planChanged = true; }
    }
    if (planChanged) records.push(ledger);
    if (existing) { const audit: MealAudit = { ...newRecord(mode === 'revoke' ? 'mealRevokeAudit' : 'mealRevisionAudit', this.spaceId), mealId: next.id, before: existing, after: { ...next, revision: existing.revision + 1 }, reason: mode }; records.push(audit); }
    return factPlan(this.spaceId, records, { id: next.id }, expectedRevision === null ? {} : { [next.id]: expectedRevision });
  }
  async recordMeal(input: MealInput, operationId: string, options: { draftId: string; expectedDraftRevision: number } | null = null) {
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: options ? 'meal.confirm-draft@1' : 'meal.confirm@1', intent: options ? { input, options } : input, parseResult: idResult, build: async () => {
      const plan = await this.build(input, null, 'confirm', null);
      if (!options) return plan;
      const draft = await this.repository.getRecord(this.spaceId, 'moduleState', options.draftId); if (!isMealFormDraft(draft) || draft.status !== 'awaitingReview') throw new Error('MEAL_DRAFT_ALREADY_CONFIRMED_OR_MISSING');
      const updated: MealFormDraft = { ...draft, input, status: 'confirmed', confirmedRecordId: plan.result.id }; const key = recordKey(this.spaceId, 'moduleState', draft.id);
      return { ...plan, writes: [...plan.writes, { store: 'records' as const, key, record: updated }], expectedRevisions: { ...plan.expectedRevisions, [mutationRevisionKey('records', key)]: options.expectedDraftRevision } };
    } }); return result.result;
  }
  async reviseMeal(recordId: string, patch: MealInput, expectedRevision: number, operationId: string) {
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'meal.revise@1', intent: { recordId, patch, expectedRevision }, parseResult: idResult, build: async () => { const previous = (await this.list()).find(meal => meal.id === recordId); if (!previous) throw new Error('MEAL_MISSING'); return this.build(patch, previous, 'revise', expectedRevision); } }); return result.result;
  }
  async revokeMeal(recordId: string, expectedRevision: number, operationId: string) {
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'meal.revoke@1', intent: { recordId, expectedRevision }, parseResult: idResult, build: async () => { const previous = (await this.list()).find(meal => meal.id === recordId); if (!previous) throw new Error('MEAL_MISSING'); return this.build(previous, previous, 'revoke', expectedRevision); } }); return result.result;
  }
}
export function summarizeRecipeStats(records: MealRecord[], batches: CookingBatch[], range: DateRange, byVersion = false): RecipeStats[] {
  const inRange = (date: string) => date >= range.start && date <= range.end; const valid = records.filter(meal => isValidMeal(meal) && inRange(meal.date)); const cooked = batches.filter(batch => inRange(batch.date));
  const groups = new Map<string, { recipeId: string; versionId: string | null; cooks: Set<string>; meals: Set<string>; ratings: number[]; notes: string[] }>();
  const group = (recipeId: string, versionId: string) => { const key = byVersion ? `${recipeId}:${versionId}` : recipeId; if (!groups.has(key)) groups.set(key, { recipeId, versionId: byVersion ? versionId : null, cooks: new Set(), meals: new Set(), ratings: [], notes: [] }); return groups.get(key)!; };
  for (const batch of cooked) { const value = group(batch.versionRef.recipeId, batch.versionRef.versionId); value.cooks.add(batch.id); if (batch.rating !== null) value.ratings.push(batch.rating); if (batch.originalNote) value.notes.push(batch.originalNote); }
  for (const meal of valid) {
    const visited = new Set<string>();
    for (const item of meal.items) if (item.versionRef && !(isKnown(item.servings) && item.servings.value === 0)) {
      const value = group(item.versionRef.recipeId, item.versionRef.versionId); value.meals.add(`${meal.date}:${meal.slot}`); const key = byVersion ? item.versionRef.versionId : item.versionRef.recipeId;
      if (!visited.has(key)) { if (meal.rating !== null) value.ratings.push(meal.rating); if (meal.originalNote) value.notes.push(meal.originalNote); visited.add(key); }
    }
  }
  return [...groups.values()].map(value => ({ recipeId: value.recipeId, versionId: value.versionId, cookedCount: value.cooks.size, eatenCount: value.meals.size, ratingSampleCount: value.ratings.length, averageRating: value.ratings.length ? value.ratings.reduce((a, b) => a + b, 0) / value.ratings.length : null, originalNotes: value.notes }));
}
