import { expect, it } from 'vitest';
import { testRecipe, testRepository } from './helpers';
import { CookingService } from '@shanjian/core/application/cooking/cookingService';
import { LocalRepository } from '@shanjian/platform-browser/storage/repository';
import { newId } from '@shanjian/core/domain/ids';
import { cookingGraphIssues } from '@shanjian/core/domain/cooking';
import { PlanService, recipePlanInput } from '@shanjian/core/application/planning/planService';
import { RecipeService } from '@shanjian/core/application/recipes/recipeService';
import { exportRecoveryPackage, parseRecoveryPackage } from '@shanjian/core/application/recovery/serializer';
it('shares session/batch graph checks and rejects an active session that already claims a completed batch', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const version = await testRecipe(repository, spaceId); const service = new CookingService(repository, spaceId); const started = await service.startCooking(null, version.id, newId(), 2); await service.completeCookingBatch(started.id, 2, newId());
    const { sessions, batches } = await service.state(); expect(cookingGraphIssues(sessions, batches)).toEqual([]);
    expect(cookingGraphIssues([{ ...sessions[0], status: 'active' }], batches).map(issue => issue.reason)).toContain('COOKING_SESSION_BATCH_STATUS_MISMATCH');
    expect(cookingGraphIssues([{ ...sessions[0], batchId: null }], batches).map(issue => issue.reason)).toContain('COOKING_SESSION_BATCH_STATUS_MISMATCH');
    expect(cookingGraphIssues(sessions, [{ ...batches[0], planEntryId: 'different-plan' }]).map(issue => issue.reason)).toContain('COOKING_BATCH_VERSION_OR_PLAN_MISMATCH');
    await repository.putRecord({ ...sessions[0], status: 'active' }, { expectedRevision: sessions[0].revision, operationId: newId() });
    await expect(service.state()).rejects.toThrow('COOKING_SESSION_BATCH_STATUS_MISMATCH'); await expect(service.completeCookingBatch(started.id, 2, newId())).rejects.toThrow('COOKING_SESSION_BATCH_STATUS_MISMATCH'); expect(await repository.listRecords(spaceId, 'cookingBatch')).toHaveLength(1);
  } finally { await close(); }
});
it('keeps the immutable cooking version after its linked plan is changed and cancelled', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const original = await testRecipe(repository, spaceId); const recipes = new RecipeService(repository, spaceId); const personal = await recipes.createRecipeVersion(original.recipeId, original.id, { note: 'Later method' }, newId()); const later = await recipes.getVersion(personal.versionId);
    const plans = new PlanService(repository, spaceId); const input = recipePlanInput(original, '2026-11-20', 'lunch', 1); const entry = await plans.saveEntry(input, newId()); const cooking = new CookingService(repository, spaceId); const session = await cooking.startCooking(entry.id, original.id, newId()); await cooking.completeCookingBatch(session.id, 2, newId());
    await plans.replacePlanEntry(entry.id, recipePlanInput(later, input.date, input.slot, 1), 1, newId(), []); await plans.setState(entry.id, { status: 'cancelled' }, 2, newId(), []);
    expect((await cooking.state()).batches[0].versionRef.versionId).toBe(original.id);
    const restoredPreview = await parseRecoveryPackage(await exportRecoveryPackage(repository, spaceId, { includeAttachments: true, excludeSecrets: true })); expect(restoredPreview.entityCounts.cookingBatch).toBe(1);
  } finally { await close(); }
});
it('persists progress and one 2-serving cooking event, leaves two servings remaining and creates no meal', async () => {
  const { repository, spaceId, close } = await testRepository(); let reopened: LocalRepository | null = null;
  try {
    const version = await testRecipe(repository, spaceId); const service = new CookingService(repository, spaceId); const session = await service.startCooking(null, version.id, newId(), 2);
    await service.saveCookingProgress(session.id, { stepIndex: 0, timer: { durationMs: 300000, startedAt: 1000, elapsedMs: 0 }, note: '原进度' }, 1, newId());
    reopened = new LocalRepository(repository.databaseName); expect((await new CookingService(reopened, spaceId).state()).progress[0].note).toBe('原进度'); reopened.close(); reopened = null;
    const op = newId(); const batch = await service.completeCookingBatch(session.id, 2, op); expect(await service.completeCookingBatch(session.id, 2, op)).toEqual(batch);
    expect((await service.state()).batches).toHaveLength(1); expect((await service.state()).batches[0]).toMatchObject({ eventType: 'cooked', producedServings: 2, remainingServings: 2, consumptions: [] }); expect(await repository.listRecords(spaceId, 'mealRecord')).toHaveLength(0);
  } finally { reopened?.close(); await close(); }
});
