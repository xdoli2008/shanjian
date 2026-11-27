import { expect, it, vi } from 'vitest';
import { testRecipe, testRepository } from './helpers';
import { SummaryService, buildDailySummary, proposeFutureAdjustments } from '@shanjian/core/application/summary/summaryService';
import { GoalService } from '@shanjian/core/application/goals/goalService';
import { RecipeService } from '@shanjian/core/application/recipes/recipeService';
import { PlanService, recipePlanInput } from '@shanjian/core/application/planning/planService';
import { MealService } from '@shanjian/core/application/meals/mealService';
import { ShoppingService } from '@shanjian/core/application/shopping/shoppingService';
import { newId } from '@shanjian/core/domain/ids';
import { knownQuantity } from '@shanjian/core/domain/quantity';
import type { MealInput } from '@shanjian/core/domain/meal';
import type { Ingredient, RecipeVersion } from '@shanjian/core/domain/recipe';
import type { JsonValue } from '@shanjian/core/domain/types';
import type { MutationCommand } from '@shanjian/platform-browser/storage/mutation';
const actual = (version: RecipeVersion): MealInput => ({ date: '2026-11-20', eatenAt: '2026-11-20T00:00:00.000Z', timezone: 'Asia/Shanghai', slot: 'breakfast', items: [{ id: newId(), name: version.name, itemKind: 'recipe', versionRef: { recipeId: version.recipeId, versionId: version.id, contentHash: version.contentHash }, batchId: null, planEntryId: null, servings: knownQuantity(1, 'serving'), nutritionMode: 'recipe', nutrition: {}, nutritionBasis: 'total', nutritionSource: '' }], originalNote: '', rating: null, attachments: [], manualDateConfirmed: false, duplicateAcknowledged: false });
it.each([true, false])('keeps historical nutrition enabled=%s after the same-day goal is revised', async initial => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const version = await testRecipe(repository, spaceId); const goals = new GoalService(repository, spaceId);
    const metric = { id: 'protein', label: 'Protein', lower: 20, upper: 50, unit: 'g', basis: 'day' as const, scope: 'self' };
    await goals.saveGoalVersion({ effectiveDate: '2026-11-20', source: 'Historical reference', reason: 'Before meal', nutritionEnabled: initial, metrics: initial ? [metric] : [] }, newId());
    await new MealService(repository, spaceId).recordMeal(actual(version), newId());
    const before = (await new SummaryService(repository, spaceId).daily('2026-11-20')).summary;
    await goals.saveGoalVersion({ effectiveDate: '2026-11-20', source: 'Later reference', reason: 'After meal', nutritionEnabled: !initial, metrics: initial ? [] : [metric] }, newId());
    const after = (await new SummaryService(repository, spaceId).daily('2026-11-20')).summary;
    expect(after.nutritionEnabled).toBe(initial); expect(after.goalMetrics).toEqual(before.goalMetrics); expect(after.actual).toEqual(before.actual); expect(after.goalSource).toBe('Historical reference'); expect(after.historicalGoalSnapshotIds).toEqual(before.historicalGoalSnapshotIds);
  } finally { await close(); }
});
it('keeps actual, remaining plans and projection separate, retaining known parts instead of filling gaps with zero', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const base = await testRecipe(repository, spaceId); const recipes = new RecipeService(repository, spaceId); const result = await recipes.createRecipeVersion(base.recipeId, base.id, { ingredients: base.ingredients.map((item, index): Ingredient => ({ ...item, nutrition: index === 0 ? { protein: knownQuantity(40, 'g') } : {} })) }, newId()); const version = await recipes.getVersion(result.versionId);
    await new GoalService(repository, spaceId).saveGoalVersion({ effectiveDate: '2026-11-01', source: 'User reference', reason: 'Initial', metrics: [{ id: 'protein', label: 'Protein', lower: 20, upper: 30, unit: 'g', basis: 'day', scope: 'self' }] }, newId());
    await new MealService(repository, spaceId).recordMeal(actual(version), newId()); await new PlanService(repository, spaceId).saveEntry(recipePlanInput(version, '2026-11-20', 'lunch', 2), newId());
    const service = new SummaryService(repository, spaceId); const facts = await service.daily('2026-11-20'); expect(facts.summary.actual.count).toBe(1); expect(facts.summary.remainingPlan.count).toBe(1);
    expect(facts.summary.actual.estimates.protein).toMatchObject({ status: 'partial', knownPart: knownQuantity(10, 'g'), value: { kind: 'insufficient-data' } }); expect(facts.summary.projected.estimates.protein.knownPart).toEqual(knownQuantity(30, 'g'));
    const empty = buildDailySummary({ ...facts, date: '2026-11-21' }); expect(empty.actual.estimates.protein.value.kind).toBe('not-recorded'); expect(empty.estimateStatus).toBe('unknown');
  } finally { await close(); }
});
it('protects eaten, cancelled and locked entries, previews shopping, replays once and rolls back a native failure', async () => {
  const { repository, spaceId, close } = await testRepository();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-20T00:00:00.000Z'));
  try {
    const version = await testRecipe(repository, spaceId); const goals = new GoalService(repository, spaceId); await goals.saveGoalVersion({ effectiveDate: '2026-11-01', source: 'Self', reason: 'Initial', metrics: [{ id: 'protein', label: 'Protein', lower: 20, upper: 50, unit: 'g', basis: 'day', scope: 'self' }] }, newId());
    await new MealService(repository, spaceId).recordMeal(actual(version), newId()); const plans = new PlanService(repository, spaceId); const ids: string[] = [];
    for (const slot of ['breakfast', 'lunch', 'dinner', 'snack'] as const) ids.push((await plans.saveEntry(recipePlanInput(version, '2026-11-20', slot, 1), newId())).id);
    await plans.setState(ids[2], { locked: true }, 1, newId()); await plans.setState(ids[3], { status: 'cancelled' }, 1, newId());
    const shopping = new ShoppingService(repository, spaceId); const cycles = await shopping.createCycles({ start: { date: '2026-11-20', slot: 'breakfast' }, end: { date: '2026-11-21', slot: 'breakfast' }, frequency: 'daily', weekdays: [] }, newId()); let diff = await shopping.preview(cycles.ids[0]); await shopping.applyShoppingDiff(cycles.ids[0], diff, diff.expectedRevision, newId());
    const summaries = new SummaryService(repository, spaceId); const facts = await summaries.daily('2026-11-20'); const requested = ids.map(entryId => ({ entryId, versionId: version.id, servings: 2 }));
    expect(proposeFutureAdjustments({ ...facts, boundary: { date: '2026-11-20', slot: 'breakfast' }, requested }).changes.map(change => change.entryId)).toEqual([ids[1]]);
    const proposal = await summaries.createProposal('2026-11-20', { date: '2026-11-20', slot: 'breakfast' }, requested, newId()); const saved = (await summaries.facts()).proposals[0]; expect(saved.historicalGoalSnapshotId).toBe(facts.summary.historicalGoalSnapshotIds[0]); expect(saved.shoppingDiffs).toHaveLength(1);
    const source = (await new RecipeService(repository, spaceId).catalog()).sources[0]; const canonicalUrl = 'https://example.test/summary-atomic-failure'; await repository.putRecord({ ...source, canonicalUrl }, { expectedRevision: source.revision, operationId: newId() }); const before = await repository.listRecords(spaceId); const execute = repository.executeMutation.bind(repository);
    const hook = vi.spyOn(repository, 'executeMutation').mockImplementation(async <T extends JsonValue>(command: MutationCommand<T>) => execute({ ...command, writes: command.writes.map(write => write.record.kind === 'shoppingList' ? { ...write, record: { ...write.record, canonicalUrl } } : write) }));
    await expect(summaries.applyAdjustmentProposal(proposal.id, 1, newId())).rejects.toMatchObject({ code: 'STORAGE_FAILED', message: expect.stringContaining('ConstraintError') }); hook.mockRestore(); expect(await repository.listRecords(spaceId)).toEqual(before);
    const operationId = newId(); await summaries.applyAdjustmentProposal(proposal.id, 1, operationId); await summaries.applyAdjustmentProposal(proposal.id, 1, operationId); const after = await plans.list(); expect(after.find(entry => entry.id === ids[1])?.servings).toBe(2); expect(after.find(entry => entry.id === ids[0])?.servings).toBe(1); expect(after.find(entry => entry.id === ids[2])?.locked).toBe(true); expect(after.find(entry => entry.id === ids[3])?.status).toBe('cancelled'); diff = await shopping.preview(cycles.ids[0]); expect(diff.added).toHaveLength(0);
  } finally { vi.useRealTimers(); vi.restoreAllMocks(); await close(); }
});
