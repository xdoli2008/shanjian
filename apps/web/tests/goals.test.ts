import { expect, it } from 'vitest';
import { testRepository } from './helpers';
import { GoalService, snapshotGoalForFact } from '@shanjian/core/application/goals/goalService';
import { newId } from '@shanjian/core/domain/ids';
it('retains historical snapshots across future and same-day goal versions, validates dates, units and ranges', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const service = new GoalService(repository, spaceId);
    const base = { effectiveDate: '2026-11-01', source: 'User chosen reference', reason: 'Initial', metrics: [{ id: 'energy', label: 'Energy', lower: 1000, upper: 1500, unit: 'kcal', basis: 'day' as const, scope: 'self' }] };
    await service.saveGoalVersion(base, newId()); const old = (await service.getGoalForDate('2026-11-15'))!; const snapshot = snapshotGoalForFact(old, '2026-11-15');
    await repository.putRecord(snapshot, { expectedRevision: null, operationId: newId() });
    await service.saveGoalVersion({ ...base, effectiveDate: '2026-12-01', reason: 'Future', metrics: [{ ...base.metrics[0], upper: 2000 }] }, newId());
    expect((await service.getGoalForDate('2026-11-15'))?.id).toBe(old.id);
    expect((await service.getGoalForDate('2026-12-01'))?.metrics[0].upper).toBe(2000);
    expect(await service.getGoalForDate('2026-01-01')).toBeNull();
    await service.saveGoalVersion({ ...base, reason: 'Same-day revision' }, newId()); expect((await service.getGoalForDate('2026-11-15'))?.sequence).toBe(3);
    expect(await repository.getRecord(spaceId, 'goalSnapshot', snapshot.id)).toMatchObject({ versionId: old.id, metrics: base.metrics });
    for (const invalid of [{ ...base, source: '' }, { ...base, effectiveDate: '2026-02-30' }, { ...base, metrics: [{ ...base.metrics[0], lower: 2000 }] }, { ...base, metrics: [{ ...base.metrics[0], unit: 'g' }] }]) await expect(service.saveGoalVersion(invalid, newId())).rejects.toThrow();
  } finally { await close(); }
});
it('can turn nutrition off without inventing a numeric goal or altering past snapshots', async () => {
  const { repository, spaceId, close } = await testRepository();
  try { const service = new GoalService(repository, spaceId); const result = await service.saveGoalVersion({ effectiveDate: '2026-11-20', source: 'Personal choice', reason: 'Disable references', nutritionEnabled: false, metrics: [] }, newId()); const version = (await service.getGoalForDate('2026-11-20'))!; expect(version.id).toBe(result.id); expect(snapshotGoalForFact(version, '2026-11-20')).toMatchObject({ nutritionEnabled: false, metrics: [] }); await expect(service.saveGoalVersion({ effectiveDate: '2026-11-20', source: 'Personal choice', reason: 'Enable references', nutritionEnabled: true, metrics: [] }, newId())).rejects.toThrow(); } finally { await close(); }
});
