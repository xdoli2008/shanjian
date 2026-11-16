import { expect, it } from 'vitest';
import { testRecipe, testRepository } from './helpers';
import { PlanService, generatePlanDraft, recipePlanInput } from '@shanjian/core/application/planning/planService';
import { RecipeService } from '@shanjian/core/application/recipes/recipeService';
import { GoalService } from '@shanjian/core/application/goals/goalService';
import { newId } from '@shanjian/core/domain/ids';
import type { PlanEntry } from '@shanjian/core/domain/planning';
it('keeps locked/executed entries intact and reports candidate shortages without relaxing exclusions', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const version = await testRecipe(repository, spaceId); const service = new PlanService(repository, spaceId); const input = recipePlanInput(version, '2026-11-20', 'lunch', 1); const op = newId(); const result = await service.saveEntry(input, op);
    expect(await service.saveEntry(input, op)).toEqual(result); expect(await service.list()).toHaveLength(1);
    await service.setState(result.id, { locked: true }, 1, newId()); await expect(service.replacePlanEntry(result.id, { ...input, servings: 2 }, 2, newId())).rejects.toThrow('LOCKED_EXECUTED');
    await service.setState(result.id, { locked: false }, 2, newId()); const entry = (await service.list())[0]; await repository.putRecord({ ...entry, status: 'executed' } as PlanEntry, { expectedRevision: entry.revision, operationId: newId() });
    await expect(service.replacePlanEntry(result.id, input, 4, newId())).rejects.toThrow('LOCKED_EXECUTED');
    const catalog = await new RecipeService(repository, spaceId).catalog(); const generated = generatePlanDraft({ startDate: '2026-11-21', days: 1, slots: ['lunch'], servings: 1, maxMinutes: null, allowRepeats: true, exclusions: ['番茄'], equipment: [] }, { ...catalog, entries: await service.list() });
    expect(generated.status).toBe('candidate_shortage'); expect(generated.items).toHaveLength(0); expect((await service.list())[0].status).toBe('executed');
  } finally { await close(); }
});
it('copies templates to new dates and snapshots, without copied execution, lock or purchase state', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const version = await testRecipe(repository, spaceId); const service = new PlanService(repository, spaceId); const goals = new GoalService(repository, spaceId);
    await goals.saveGoalVersion({ effectiveDate: '2026-11-01', source: 'Self', reason: 'Initial', metrics: [{ id: 'protein', label: 'Protein', lower: 1, upper: 100, unit: 'g', basis: 'day', scope: 'self' }] }, newId());
    await service.saveEntry(recipePlanInput(version, '2026-11-01', 'dinner', 1), newId()); const original = (await service.list())[0];
    const template = await service.saveTemplate('Week', '2026-11-01', [{ ...original, status: 'executed', locked: true }], newId()); const copied = await service.copyTemplate(template.id, '2026-12-01', 2, newId());
    await service.applyPlanDraft(copied.id, 1, newId()); const next = (await service.list()).find(entry => entry.date === '2026-12-01')!;
    expect(next).toMatchObject({ status: 'planned', locked: false, servings: 2 }); expect(next.goalSnapshotId).not.toBe(original.goalSnapshotId); expect(next.versionRef).toEqual(original.versionRef);
  } finally { await close(); }
});
