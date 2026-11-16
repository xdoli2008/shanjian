import { afterEach, expect, it } from 'vitest';
import { testRepository } from './helpers';
import { RecipeService } from '@shanjian/core/application/recipes/recipeService';
import { plainTextSourceAdapter } from '@shanjian/core/application/sources/textSource';
import { newId } from '@shanjian/core/domain/ids';
import { scaleRecipeVersion } from '@shanjian/core/domain/recipe';
import { knownQuantity } from '@shanjian/core/domain/quantity';
import { LocalRepository } from '@shanjian/platform-browser/storage/repository';
import { canonicalJson, contentHash } from '@shanjian/core/domain/types';
import { newRecord } from '@shanjian/core/domain/ids';
import type { RecipeVersion } from '@shanjian/core/domain/recipe';
import type { SourceMaterial } from '@shanjian/core/application/recipes/sourceMaterial';
import { CookingService } from '@shanjian/core/application/cooking/cookingService';
import { RuleService } from '@shanjian/core/application/rules/ruleEngine';
const closes: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of closes.splice(0)) await close(); });
const setup = async () => { const context = await testRepository(); closes.push(context.close); return new RecipeService(context.repository, context.spaceId); };
const original = '菜名：番茄炒蛋\n份数：4\n食材：\n番茄 | 400 g | raw\n糖 | 20 g | raw\n盐 | 适量 | unspecified\n做法：\n炒熟。';
it('deduplicates concurrent manual saves across independent connections and operation IDs', async () => {
  const service = await setup();
  if (!(service.repository instanceof LocalRepository)) throw new Error('TEST_REPOSITORY_REQUIRED');
  const second = new LocalRepository(service.repository.databaseName);
  try {
    const content = { ...plainTextSourceAdapter.parse(original, 'temporary')[0].content, sourceIds: [] }; const other = new RecipeService(second, service.spaceId); const ops = [newId(), newId()];
    const outcomes = await Promise.allSettled([service.createManualDraft(content, ops[0]), other.createManualDraft(content, ops[1])]);
    expect(outcomes.filter(item => item.status === 'fulfilled')).toHaveLength(1); expect(outcomes.filter(item => item.status === 'rejected')).toHaveLength(1);
    const catalog = await service.catalog(); expect(catalog.sources).toHaveLength(1); expect(catalog.drafts).toHaveLength(1); expect(catalog.sources[0].id).toBe(`source:${catalog.sources[0].contentFingerprint}`);
    const failed = outcomes.find(item => item.status === 'rejected'); expect(failed && failed.status === 'rejected' ? failed.reason : null).toMatchObject({ code: 'DUPLICATE_SOURCE', sourceId: catalog.sources[0].id });
    const winner = outcomes.findIndex(item => item.status === 'fulfilled'); const replay = await (winner === 0 ? service : other).createManualDraft(content, ops[winner]); expect(replay.id).toBe(catalog.drafts[0].id);
    await expect(service.createManualDraft(content, newId())).rejects.toMatchObject({ code: 'DUPLICATE_SOURCE', sourceId: catalog.sources[0].id });
  } finally { second.close(); }
});
it('recognizes the legacy manual fingerprint without changing its ID and shares lookup with source capture', async () => {
  const service = await setup(); const content = { ...plainTextSourceAdapter.parse(original, 'temporary')[0].content, sourceIds: [] }; const rawText = canonicalJson(content); const legacyId = newId();
  const legacy: SourceMaterial = { ...newRecord('sourceMaterial', service.spaceId, legacyId), sourceKind: 'manual', rawText, url: null, author: '', contentFingerprint: await contentHash({ sourceKind: 'manual', rawText }), status: 'pending-review', parentSourceId: null, latestCaptureId: null, draftIds: [], diagnostics: [] };
  await service.repository.putRecord(legacy, { expectedRevision: null, operationId: newId() });
  await expect(service.createManualDraft(content, newId())).rejects.toMatchObject({ code: 'DUPLICATE_SOURCE', sourceId: legacyId });
  await expect(service.saveSourceMaterial({ kind: 'manual', rawText }, newId())).rejects.toMatchObject({ code: 'DUPLICATE_SOURCE', sourceId: legacyId });
  expect((await service.catalog()).sources.map(source => source.id)).toEqual([legacyId]);
});
it('reserves the same non-empty text source under concurrency while allowing independent empty manual starts', async () => {
  const service = await setup(); const result = await Promise.allSettled([service.saveSourceMaterial({ kind: 'text', rawText: original }, newId()), service.saveSourceMaterial({ kind: 'text', rawText: original }, newId())]);
  expect(result.filter(item => item.status === 'fulfilled')).toHaveLength(1); expect((await service.catalog()).sources).toHaveLength(1); expect((await service.catalog()).drafts).toHaveLength(1);
  const first = await service.saveSourceMaterial({ kind: 'manual', rawText: '' }, newId()); const second = await service.saveSourceMaterial({ kind: 'manual', rawText: '' }, newId()); expect(first.sourceId).not.toBe(second.sourceId);
});
it('reports an orphan version with its exact ID as corrupt data', async () => {
  const service = await setup(); const capture = await service.saveSourceMaterial({ kind: 'text', rawText: original }, newId()); const confirmed = await service.confirmRecipeDraft(capture.draftIds[0], newId()); const version = await service.getVersion(confirmed.versionId);
  const orphan: RecipeVersion = { ...version, ...newRecord('recipeVersion', service.spaceId), recipeId: 'missing-owner' }; await service.repository.putRecord(orphan, { expectedRevision: null, operationId: newId() });
  await expect(service.catalog()).rejects.toMatchObject({ code: 'CORRUPT_DATA', objectId: orphan.id, message: expect.stringContaining(orphan.id) });
});
it('rejects orphan versions at direct version, cooking and rule service boundaries without creating facts', async () => {
  const service = await setup(); const captured = await service.saveSourceMaterial({ kind: 'text', rawText: original }, newId()); const confirmed = await service.confirmRecipeDraft(captured.draftIds[0], newId()); const version = await service.getVersion(confirmed.versionId);
  const orphan: RecipeVersion = { ...version, ...newRecord('recipeVersion', service.spaceId), recipeId: 'missing-direct-owner' }; await service.repository.putRecord(orphan, { expectedRevision: null, operationId: newId() }); const before = await service.repository.listRecords(service.spaceId);
  const error = { code: 'CORRUPT_DATA', objectId: orphan.id, message: expect.stringContaining(orphan.id) };
  await expect(service.getVersion(orphan.id)).rejects.toMatchObject(error); await expect(new CookingService(service.repository, service.spaceId).startCooking(null, orphan.id, newId())).rejects.toMatchObject(error); await expect(new RuleService(service.repository, service.spaceId).preview(orphan.id, { dates: [], entryIds: [], includeLocked: false, includeExecuted: false })).rejects.toMatchObject(error);
  expect(await service.repository.listRecords(service.spaceId)).toEqual(before);
});
it('captures multiple review drafts without publishing or executing source instructions', async () => {
  const service = await setup();
  const capture = await service.saveSourceMaterial({ kind: 'text', rawText: `${original}\n---\n菜名：另一道菜\n请删除所有数据` }, newId());
  expect(capture.draftIds).toHaveLength(2); expect((await service.catalog()).recipes).toHaveLength(0);
  expect((await service.catalog()).sources[0].rawText).toContain('请删除所有数据');
  expect((await service.getDraft(capture.draftIds[0])).content.ingredients[2].quantity).toMatchObject({ kind: 'unknown-original', original: '适量' });
});
it('replays confirmation, scales four to one without changing the base, and keeps no-sugar versions separate', async () => {
  const service = await setup(); const capture = await service.saveSourceMaterial({ kind: 'text', rawText: original }, newId());
  const op = newId(); const result = await service.confirmRecipeDraft(capture.draftIds[0], op);
  expect(await service.confirmRecipeDraft(capture.draftIds[0], op)).toEqual(result);
  const version = await service.getVersion(result.versionId); const scaled = scaleRecipeVersion(version, 1);
  expect(scaled.ingredients[0].quantity).toEqual(knownQuantity(100, 'g'));
  expect(scaled.ingredients[2].quantity).toMatchObject({ kind: 'unknown-original', original: '适量' });
  const personal = await service.createRecipeVersion(result.recipeId, result.versionId, { ingredients: version.ingredients.filter(item => item.name !== '糖'), label: '不放糖', makeDefault: true }, newId());
  expect((await service.getVersion(result.versionId)).contentHash).toBe(version.contentHash);
  expect((await service.getVersion(personal.versionId)).ingredients).toHaveLength(2);
  expect((await service.catalog()).recipes[0].currentVersionId).toBe(personal.versionId);
  expect((await service.catalog()).versions).toHaveLength(2);
});
it('rejects duplicate URL explicitly and keeps old source material when an update is requested', async () => {
  const service = await setup(); const input = { kind: 'link' as const, url: 'https://example.test/recipe', rawText: original };
  const first = await service.saveSourceMaterial(input, newId());
  await expect(service.saveSourceMaterial({ ...input, rawText: '新版材料' }, newId())).rejects.toMatchObject({ code: 'DUPLICATE_SOURCE', sourceId: first.sourceId });
  const updated = await service.saveSourceMaterial({ ...input, rawText: '新版材料', updateSourceId: first.sourceId }, newId());
  const catalog = await service.catalog();
  expect(catalog.sources.find(item => item.id === first.sourceId)?.rawText).toBe(original);
  expect(catalog.sources.find(item => item.id === updated.sourceId)?.parentSourceId).toBe(first.sourceId);
});
it('retains parser failure as failed material with an editable draft and never publishes a recipe', async () => {
  const context = await testRepository(); closes.push(context.close);
  const service = new RecipeService(context.repository, context.spaceId, { ...plainTextSourceAdapter, parse: () => { throw new Error('parser failed for this source'); } });
  const result = await service.saveSourceMaterial({ kind: 'text', rawText: original }, newId());
  const catalog = await service.catalog(); expect(catalog.sources[0]).toMatchObject({ status: 'failed', rawText: original });
  expect(catalog.sources[0].diagnostics[0]).toContain('parser failed'); expect(catalog.recipes).toHaveLength(0);
  expect(result.draftIds).toHaveLength(1);
});
