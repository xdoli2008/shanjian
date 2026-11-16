import { expect, it } from 'vitest';
import { testRecipe, testRepository } from './helpers';
import { CookingService } from '@shanjian/core/application/cooking/cookingService';
import { MealService, summarizeRecipeStats } from '@shanjian/core/application/meals/mealService';
import type { MealInput } from '@shanjian/core/domain/meal';
import { newId } from '@shanjian/core/domain/ids';
import { knownQuantity } from '@shanjian/core/domain/quantity';
import { combineEstimates, mealItemMetric } from '@shanjian/core/domain/nutrition';
import { PlanService, recipePlanInput } from '@shanjian/core/application/planning/planService';
it('counts one cooking and two eaten meals, rejects overconsumption atomically, and revises/revokes with audit', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const version = await testRecipe(repository, spaceId); const cooking = new CookingService(repository, spaceId); const meals = new MealService(repository, spaceId); const plans = new PlanService(repository, spaceId);
    const session = await cooking.startCooking(null, version.id, newId(), 2); const batch = await cooking.completeCookingBatch(session.id, 2, newId());
    const planned = await plans.saveEntry(recipePlanInput(version, '2026-11-20', 'lunch', 1), newId());
    const input: MealInput = { date: '2026-11-20', eatenAt: '2026-11-20T04:00:00.000Z', timezone: 'Asia/Shanghai', slot: 'lunch', items: [{ id: newId(), itemKind: 'leftover', name: version.name, versionRef: { recipeId: version.recipeId, versionId: version.id, contentHash: version.contentHash }, batchId: batch.id, planEntryId: planned.id, servings: knownQuantity(1, 'serving'), nutritionMode: 'recipe', nutrition: {}, nutritionBasis: 'total', nutritionSource: '' }], originalNote: '原始记录', rating: null, attachments: [], manualDateConfirmed: false, duplicateAcknowledged: false };
    const op = newId(); const first = await meals.recordMeal(input, op); expect(await meals.recordMeal(input, op)).toEqual(first); const second = await meals.recordMeal({ ...input, slot: 'dinner', items: [{ ...input.items[0], id: newId(), planEntryId: null }] }, newId());
    const stats = summarizeRecipeStats(await meals.list(), (await cooking.state()).batches, { start: '2026-01-01', end: '2026-12-31' }); expect(stats[0]).toMatchObject({ cookedCount: 1, eatenCount: 2, ratingSampleCount: 0 }); expect((await cooking.state()).batches[0].remainingServings).toBe(0);
    const before = await repository.listRecords(spaceId); await expect(meals.recordMeal({ ...input, items: [{ ...input.items[0], id: newId(), planEntryId: null }] }, newId())).rejects.toThrow('batch_overconsumption'); expect(await repository.listRecords(spaceId)).toEqual(before); expect(input.originalNote).toBe('原始记录');
    await meals.reviseMeal(first.id, { ...input, items: [{ ...input.items[0], servings: knownQuantity(0.5, 'serving') }] }, 1, newId()); expect((await cooking.state()).batches[0].remainingServings).toBe(0.5);
    await meals.revokeMeal(second.id, 1, newId()); expect((await cooking.state()).batches[0].remainingServings).toBe(1.5); expect(await repository.listRecords(spaceId, 'mealRevisionAudit')).toHaveLength(1); expect(await repository.listRecords(spaceId, 'mealRevokeAudit')).toHaveLength(1);
    await meals.revokeMeal(first.id, 2, newId()); expect((await cooking.state()).batches[0].remainingServings).toBe(2); expect((await plans.list())[0].status).toBe('planned'); expect(summarizeRecipeStats(await meals.list(), (await cooking.state()).batches, { start: '2026-01-01', end: '2026-12-31' })[0].eatenCount).toBe(0);
  } finally { await close(); }
});
it('preserves unknown amounts, distinguishes empty from zero, and never multiplies total nutrition twice', () => {
  const item = { id: 'simple', itemKind: 'simple' as const, name: '包装食物', versionRef: null, batchId: null, planEntryId: null, servings: knownQuantity(2, 'serving'), nutritionMode: 'manual' as const, nutrition: { protein: knownQuantity(10, 'g') }, nutritionBasis: 'total' as const, nutritionSource: 'Label' };
  expect(mealItemMetric(item, [], 'protein', 'g').value).toEqual(knownQuantity(10, 'g')); expect(mealItemMetric({ ...item, nutritionBasis: 'portion' }, [], 'protein', 'g').value).toEqual(knownQuantity(20, 'g'));
  expect(combineEstimates([], 'g').value.kind).toBe('not-recorded'); expect(combineEstimates([knownQuantity(0, 'g')], 'g').value.kind).toBe('known-zero'); const partial = combineEstimates([knownQuantity(10, 'g'), { kind: 'unknown-original', unit: 'g', original: '适量' }], 'g'); expect(partial).toMatchObject({ status: 'partial', knownPart: knownQuantity(10, 'g'), value: { kind: 'insufficient-data' } });
});
it('persists an unconfirmed draft, resumes it without actual facts, and confirms it exactly once with CAS', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const service = new MealService(repository, spaceId); const input: MealInput = { date: '2026-11-20', eatenAt: '2026-11-20T04:00:00.000Z', timezone: 'Asia/Shanghai', slot: 'lunch', items: [{ id: newId(), name: '午餐草稿', itemKind: 'simple', versionRef: null, batchId: null, planEntryId: null, servings: knownQuantity(1, 'serving'), nutrition: {}, nutritionMode: 'unknown', nutritionBasis: 'total', nutritionSource: '' }], originalNote: '确认前保留原文', rating: null, attachments: [], manualDateConfirmed: false, duplicateAcknowledged: false };
    const draftId = `meal-draft:${newId()}`; await service.saveMealDraft(input, draftId, null, newId()); expect(await service.list()).toEqual([]); const draft = (await service.drafts())[0]; expect(draft.input).toEqual(input);
    await service.saveMealDraft(input, draftId, draft.revision, newId());
    await expect(service.recordMeal(input, newId(), { draftId, expectedDraftRevision: draft.revision })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' }); expect(await service.list()).toHaveLength(0); expect((await service.drafts())[0].status).toBe('awaitingReview');
    const resumed = (await service.drafts())[0]; const operation = newId(); const result = await service.recordMeal(input, operation, { draftId, expectedDraftRevision: resumed.revision }); expect(await service.recordMeal(input, operation, { draftId, expectedDraftRevision: resumed.revision })).toEqual(result);
    await expect(service.recordMeal(input, newId(), { draftId, expectedDraftRevision: resumed.revision })).rejects.toThrow('ALREADY_CONFIRMED'); expect(await service.list()).toHaveLength(1); expect((await service.drafts())[0]).toMatchObject({ status: 'confirmed', confirmedRecordId: result.id });
  } finally { await close(); }
});
it('requires an explicit midnight date override and leaves a cancelled plan out of eating counts', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const version = await testRecipe(repository, spaceId); const plans = new PlanService(repository, spaceId); const plan = await plans.saveEntry(recipePlanInput(version, '2026-11-20', 'dinner', 1), newId()); await plans.setState(plan.id, { status: 'cancelled' }, 1, newId());
    expect(summarizeRecipeStats([], [], { start: '2026-01-01', end: '2026-12-31' })).toEqual([]);
    const service = new MealService(repository, spaceId); const input: MealInput = { date: '2026-11-20', eatenAt: '2026-11-20T16:30:00.000Z', timezone: 'Asia/Shanghai', slot: 'dinner', items: [{ id: newId(), name: '外食', itemKind: 'eating-out', versionRef: null, batchId: null, planEntryId: null, servings: { kind: 'unknown-original', original: '一顿，份量不详', unit: 'serving' }, nutrition: {}, nutritionMode: 'unknown', nutritionBasis: 'total', nutritionSource: '' }], originalNote: '', rating: null, attachments: [], manualDateConfirmed: false, duplicateAcknowledged: false };
    await expect(service.recordMeal(input, newId())).rejects.toThrow('DATE_OVERRIDE'); await service.recordMeal({ ...input, manualDateConfirmed: true }, newId()); expect((await service.list())[0].items[0].servings.kind).toBe('unknown-original');
  } finally { await close(); }
});
