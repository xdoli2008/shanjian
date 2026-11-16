import { expect, it, vi } from 'vitest';
import type { JsonValue } from '@shanjian/core/domain/types';
import type { MutationCommand } from '@shanjian/platform-browser/storage/mutation';
import { testRecipe, testRepository } from './helpers';
import { RecipeService } from '@shanjian/core/application/recipes/recipeService';
import { PlanService, recipePlanInput } from '@shanjian/core/application/planning/planService';
import { boundaryKey, collectShoppingDemand, cycleRanges, deductQuantity, ShoppingService } from '@shanjian/core/application/shopping/shoppingService';
import { knownQuantity } from '@shanjian/core/domain/quantity';
import { newId, newRecord } from '@shanjian/core/domain/ids';
import { addDays } from '@shanjian/core/domain/derive';
import type { ShoppingCycle, ShoppingFrequency } from '@shanjian/core/domain/shopping';
it('closes same-ID cycle/list with independent revisions, rejects old approvals and retains explicit history corrections', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const version = await testRecipe(repository, spaceId); const plans = new PlanService(repository, spaceId); const shopping = new ShoppingService(repository, spaceId); const input = recipePlanInput(version, '2026-11-20', 'lunch', 1); const entry = await plans.saveEntry(input, newId());
    const { ids } = await shopping.createCycles({ start: { date: input.date, slot: 'breakfast' }, end: { date: '2026-11-21', slot: 'breakfast' }, frequency: 'daily', weekdays: [] }, newId()); const id = ids[0];
    let diff = await shopping.preview(id); await shopping.applyShoppingDiff(id, diff, diff.expectedRevision, newId()); const row = diff.rows[0]; const factInput = { kind: 'shoppingBoughtFact' as const, rowKey: row.key, name: row.name, state: row.state, quantity: knownQuantity(1, row.unit), active: true, note: '' }; const factOp = newId(); await shopping.saveFact(id, factInput, factOp);
    diff = await shopping.preview(id); const changed = { ...input, servings: 2 }; const approval = await plans.previewChange(changed, entry.id); expect(approval).toHaveLength(1);
    const prepared = await plans.prepareConfirmedChanges([{ entryId: entry.id, input: changed, expectedRevision: 1 }], approval); const before = await shopping.state(); expect(before.cycles[0].id).toBe(before.lists[0].id); expect(before.cycles[0].revision).not.toBe(before.lists[0].revision);
    const closeOp = newId(); await shopping.closeCycle(id, closeOp); await shopping.closeCycle(id, closeOp); const closed = await shopping.state(); expect(closed.cycles[0].revision).toBe(before.cycles[0].revision + 1); expect(closed.lists[0].revision).toBe(before.lists[0].revision + 1); expect(closed.lists[0].demand).toEqual(before.lists[0].demand);
    await expect(shopping.preview(id)).rejects.toThrow('SHOPPING_CYCLE_CLOSED'); await expect(shopping.applyShoppingDiff(id, diff, diff.expectedRevision, newId())).rejects.toThrow('SHOPPING_CYCLE_CLOSED');
    await expect(plans.replacePlanEntry(entry.id, changed, 1, newId(), approval)).rejects.toThrow('SHOPPING_PREVIEW_REQUIRED_OR_STALE');
    await expect(repository.executeMutation({ ...prepared, operationId: newId() })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' }); expect((await plans.list())[0].servings).toBe(1);
    await expect(shopping.saveFact(id, factInput, newId())).rejects.toThrow('SHOPPING_CYCLE_CLOSED'); const historical = { ...factInput, quantity: knownQuantity(2, row.unit), note: 'Receipt corrected after closing' }; const historyOp = newId();
    await shopping.saveFact(id, historical, historyOp, { historicalCorrection: true }); await shopping.saveFact(id, historical, historyOp, { historicalCorrection: true });
    const corrected = await shopping.state(); await shopping.saveFact(id, factInput, factOp); expect(await shopping.state()).toEqual(corrected); expect(corrected.lists[0].demand).toEqual(before.lists[0].demand); expect(corrected.facts[0].quantity).toEqual(historical.quantity);
    const receipts = (await repository.readSpaceSnapshot(spaceId)).operations; expect(receipts.filter(item => item.operationType === 'shopping.close@1')).toHaveLength(1); expect(receipts.filter(item => item.operationType === 'shopping.historical-fact@1')).toHaveLength(1);
  } finally { await close(); }
});
it('aggregates 2 + 3 before subtracting 1, recomputes without accumulation and retains purchase/manual facts', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const version = await testRecipe(repository, spaceId, '菜名：鸡蛋\n份数：1\n食材：\n鸡蛋 | 1 个 | raw\n做法：\n煮熟。'); const plans = new PlanService(repository, spaceId); const service = new ShoppingService(repository, spaceId);
    await plans.saveEntry(recipePlanInput(version, '2026-11-20', 'lunch', 2), newId()); await plans.saveEntry(recipePlanInput(version, '2026-11-20', 'dinner', 3), newId());
    const { ids } = await service.createCycles({ start: { date: '2026-11-20', slot: 'breakfast' }, end: { date: '2026-11-21', slot: 'breakfast' }, frequency: 'daily', weekdays: [] }, newId()); const cycleId = ids[0];
    let diff = await service.preview(cycleId); const row = diff.rows[0]; expect(row.quantity).toEqual(knownQuantity(5, '个'));
    await service.saveFact(cycleId, { kind: 'shoppingExistingFact', rowKey: row.key, name: row.name, state: row.state, quantity: knownQuantity(1, '个'), active: true, note: '' }, newId());
    diff = await service.preview(cycleId); expect(diff.rows[0].toBuy).toEqual(knownQuantity(4, '个')); await service.applyShoppingDiff(cycleId, diff, diff.expectedRevision, newId());
    diff = await service.preview(cycleId); expect(diff.rows).toHaveLength(1); expect(diff.rows[0].toBuy).toEqual(knownQuantity(4, '个'));
    await service.saveFact(cycleId, { kind: 'shoppingBoughtFact', rowKey: row.key, name: row.name, state: row.state, quantity: knownQuantity(4, '个'), active: true, note: '' }, newId());
    await service.saveFact(cycleId, { kind: 'shoppingManualFact', rowKey: 'manual:milk', name: '牛奶', state: 'unspecified', quantity: knownQuantity(1, 'l'), active: true, note: '' }, newId());
    for (const entry of await plans.list()) await plans.setState(entry.id, { status: 'cancelled' }, entry.revision, newId(), await plans.previewCancellation(entry.id));
    diff = await service.preview(cycleId); expect(diff.rows.find(item => item.name === '鸡蛋')?.status).toBe('bought_pending_arrangement'); expect(diff.rows.some(item => item.name === '牛奶' && item.manual)).toBe(true);
    await service.applyShoppingDiff(cycleId, diff, diff.expectedRevision, newId()); expect((await service.state()).facts.filter(fact => fact.active)).toHaveLength(3);
  } finally { await close(); }
});
it('partitions daily, 2-day, 3-day and fixed weekday cycles with each meal covered exactly once', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const version = await testRecipe(repository, spaceId); const service = new PlanService(repository, spaceId);
    for (let day = 0; day < 8; day += 1) await service.saveEntry(recipePlanInput(version, addDays('2026-11-16', day), 'lunch', 1), newId());
    const entries = await service.list(); const catalog = await new RecipeService(repository, spaceId).catalog();
    for (const frequency of ['daily', 'every-2-days', 'every-3-days', 'weekly-fixed-day'] as ShoppingFrequency[]) {
      const ranges = cycleRanges({ date: '2026-11-16', slot: 'breakfast' }, { date: '2026-11-24', slot: 'breakfast' }, frequency, [1, 4]); const covered: string[] = [];
      for (const range of ranges) { const cycle: ShoppingCycle = { ...newRecord('shoppingCycle', spaceId), ...range, purchaseDate: range.start.date, frequency, weekdays: [1, 4], closed: false }; covered.push(...collectShoppingDemand(entries, cycle, catalog).coveredEntryIds); }
      expect(covered).toHaveLength(8); expect(new Set(covered).size).toBe(8); expect(boundaryKey(ranges.at(-1)!.end)).toBe('2026-11-24:0');
    }
  } finally { await close(); }
});
it('does not merge raw/cooked or count/mass without proof, and never treats unknown existing stock as zero', () => {
  const demand = knownQuantity(5, '个'); expect(deductQuantity(demand, { kind: 'unknown-original', unit: '个', original: '不知道' }).kind).toBe('insufficient-data'); expect(deductQuantity(demand, knownQuantity(1, 'g')).kind).toBe('insufficient-data');
});
it('keeps raw, cooked, dry and incompatible unit demands as separate procurement rows', async () => {
  const { repository, spaceId, close } = await testRepository();
  try { const version = await testRecipe(repository, spaceId, '菜名：状态核对\n份数：1\n食材：\n大米 | 100 g | raw\n大米 | 200 g | cooked\n大米 | 50 g | dry\n大米 | 1 个 | raw\n做法：\n分别核对。'); const plan = new PlanService(repository, spaceId); await plan.saveEntry(recipePlanInput(version, '2026-11-20', 'lunch', 1), newId()); const cycle: ShoppingCycle = { ...newRecord('shoppingCycle', spaceId), start: { date: '2026-11-20', slot: 'breakfast' }, end: { date: '2026-11-21', slot: 'breakfast' }, purchaseDate: '2026-11-20', frequency: 'daily', weekdays: [], closed: false }; const demand = collectShoppingDemand(await plan.list(), cycle, await new RecipeService(repository, spaceId).catalog()); expect(demand.rows).toHaveLength(4); expect(demand.rows.map(row => [row.state, row.quantity])).toEqual(expect.arrayContaining([['raw', knownQuantity(100, 'g')], ['cooked', knownQuantity(200, 'g')], ['dry', knownQuantity(50, 'g')], ['raw', knownQuantity(1, '个')]])); } finally { await close(); }
});
it('requires shopping approval and rolls back plan/list changes together after a native mid-write failure', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const version = await testRecipe(repository, spaceId); const plans = new PlanService(repository, spaceId); const shopping = new ShoppingService(repository, spaceId);
    const result = await plans.saveEntry(recipePlanInput(version, '2026-11-25', 'lunch', 1), newId()); const entry = (await plans.list())[0]; const { ids } = await shopping.createCycles({ start: { date: '2026-11-25', slot: 'breakfast' }, end: { date: '2026-11-26', slot: 'breakfast' }, frequency: 'daily', weekdays: [] }, newId());
    const first = await shopping.preview(ids[0]); await shopping.applyShoppingDiff(ids[0], first, first.expectedRevision, newId());
    const changed = { ...recipePlanInput(version, entry.date, entry.slot, 2) };
    await expect(plans.replacePlanEntry(result.id, changed, entry.revision, newId())).rejects.toThrow('SHOPPING_PREVIEW_REQUIRED');
    const source = (await new RecipeService(repository, spaceId).catalog()).sources[0]; const canonicalUrl = 'https://example.test/unique-native-failure'; await repository.putRecord({ ...source, canonicalUrl }, { expectedRevision: source.revision, operationId: newId() });
    const approval = await plans.previewChange(changed, entry.id); const before = await repository.listRecords(spaceId); const execute = repository.executeMutation.bind(repository);
    const hook = vi.spyOn(repository, 'executeMutation').mockImplementation(async <T extends JsonValue>(command: MutationCommand<T>) => execute({ ...command, writes: command.writes.map(write => write.record.kind === 'shoppingList' ? { ...write, record: { ...write.record, canonicalUrl } } : write) }));
    await expect(plans.replacePlanEntry(entry.id, changed, entry.revision, newId(), approval)).rejects.toMatchObject({ code: 'STORAGE_FAILED', message: expect.stringContaining('ConstraintError') }); hook.mockRestore(); expect(await repository.listRecords(spaceId)).toEqual(before);
    await plans.replacePlanEntry(entry.id, changed, entry.revision, newId(), approval); expect((await plans.list())[0].servings).toBe(2); expect((await shopping.state()).lists[0].demand.planRevisions[entry.id]).toBe(2);
  } finally { vi.restoreAllMocks(); await close(); }
});
