import { afterEach, expect, it, vi } from 'vitest';
import { testRecipe, testRepository } from './helpers';
import { newId, newRecord, recordKey } from '@shanjian/core/domain/ids';
import { canonicalJson, contentHash, isObject, recordKinds, sha256 } from '@shanjian/core/domain/types';
import type { AttachmentRecord, Profile, RecoveryBackup } from '@shanjian/core/domain/types';
import { executeRecoveryMutation, mutationRevisionKey } from '@shanjian/platform-browser/storage/mutation';
import { snapshotRevisions } from '@shanjian/platform-browser/storage/snapshot';
import { exportRecoveryPackage, parseRecoveryPackage, envelopeBlob, envelopeFromSnapshot } from '@shanjian/core/application/recovery/serializer';
import { inspectRecoveryTarget, restoreRecoveryPackage } from '@shanjian/core/application/recovery/restorer';
import { recoveryManifest, sealEnvelope } from '@shanjian/core/application/recovery/manifest';
import { isRecipeVersion, recipeContent, RecipeService } from '@shanjian/core/application/recipes/recipeService';
import { hashRecipeContent } from '@shanjian/core/domain/recipe';
import { isCookingBatch, isCookingSession } from '@shanjian/core/application/cooking/cookingService';
import type { CookingBatch } from '@shanjian/core/domain/cooking';
import type { SourceMaterial } from '@shanjian/core/application/recipes/sourceMaterial';
import type { RecoveryEnvelope } from '@shanjian/core/application/recovery/recovery-types';
import { GoalService } from '@shanjian/core/application/goals/goalService';
import { PlanService, recipePlanInput } from '@shanjian/core/application/planning/planService';
import { ShoppingService } from '@shanjian/core/application/shopping/shoppingService';
import { CookingService } from '@shanjian/core/application/cooking/cookingService';
import { MealService } from '@shanjian/core/application/meals/mealService';
import { knownQuantity } from '@shanjian/core/domain/quantity';
import type { MealInput } from '@shanjian/core/domain/meal';
import { AiService, clearSessionCredential } from '@shanjian/core/application/ai/aiService';
import { plainTextSourceAdapter } from '@shanjian/core/application/sources/textSource';
import { RuleService } from '@shanjian/core/application/rules/ruleEngine';
const closes: (() => Promise<void>)[] = [];
afterEach(async () => { clearSessionCredential(); vi.restoreAllMocks(); for (const close of closes.splice(0)) await close(); });
async function fixture() {
  const context = await testRepository(); closes.push(context.close); const { repository, spaceId } = context;
  const base = await testRecipe(repository, spaceId); const blob = new Blob(['附件原始字节 / original bytes'], { type: 'text/plain' }); const attachment: AttachmentRecord = { ...newRecord('attachment', spaceId), name: 'note.txt', mime: blob.type, size: blob.size, sha256: await sha256(await blob.arrayBuffer()), blob };
  const key = recordKey(spaceId, 'attachment', attachment.id); await repository.executeMutation({ spaceId, operationId: newId(), writes: [{ store: 'attachments', key, record: attachment }], expectedRevisions: { [mutationRevisionKey('attachments', key)]: null } });
  const recipes = new RecipeService(repository, spaceId); const versionResult = await recipes.createRecipeVersion(base.recipeId, base.id, { attachments: [{ id: attachment.id, name: attachment.name, mime: attachment.mime, size: attachment.size, sha256: attachment.sha256 }] }, newId()); const version = await recipes.getVersion(versionResult.versionId);
  await new GoalService(repository, spaceId).saveGoalVersion({ effectiveDate: '2026-01-01', source: 'User reference', reason: 'Initial', metrics: [{ id: 'protein', label: 'Protein', lower: 10, upper: 50, unit: 'g', basis: 'day', scope: 'self' }] }, newId());
  const plans = new PlanService(repository, spaceId); await plans.saveEntry(recipePlanInput(version, '2026-11-20', 'lunch', 1), newId()); await plans.saveTemplate('Week template', '2026-11-20', await plans.list(), newId());
  const shopping = new ShoppingService(repository, spaceId); const cycles = await shopping.createCycles({ start: { date: '2026-11-20', slot: 'breakfast' }, end: { date: '2026-11-21', slot: 'breakfast' }, frequency: 'daily', weekdays: [] }, newId()); const cycleId = cycles.ids[0]; const diff = await shopping.preview(cycleId); await shopping.applyShoppingDiff(cycleId, diff, diff.expectedRevision, newId()); const row = diff.rows[0];
  for (const kind of ['shoppingExistingFact', 'shoppingBoughtFact', 'shoppingManualFact', 'shoppingDeferredFact'] as const) await shopping.saveFact(cycleId, { kind, rowKey: kind === 'shoppingManualFact' ? 'manual:fixture' : row.key, name: row.name, state: row.state, quantity: knownQuantity(1, row.unit), active: true, note: 'Fixture' }, newId());
  await repository.putRecord({ ...newRecord('shoppingLine', spaceId), cycleId, rowKey: row.key, quantity: row.quantity }, { expectedRevision: null, operationId: newId() });
  const cooking = new CookingService(repository, spaceId); const session = await cooking.startCooking(null, version.id, newId(), 2); const batch = await cooking.completeCookingBatch(session.id, 2, newId());
  const input: MealInput = { date: '2026-11-20', eatenAt: '2026-11-20T04:00:00.000Z', timezone: 'Asia/Shanghai', slot: 'lunch', items: [{ id: newId(), itemKind: 'leftover', name: version.name, versionRef: { recipeId: version.recipeId, versionId: version.id, contentHash: version.contentHash }, batchId: batch.id, planEntryId: null, servings: knownQuantity(1, 'serving'), nutritionMode: 'recipe', nutrition: {}, nutritionBasis: 'total', nutritionSource: '' }], originalNote: '原始笔记', rating: 4, attachments: [], manualDateConfirmed: false, duplicateAcknowledged: false };
  const meals = new MealService(repository, spaceId); const meal = await meals.recordMeal(input, newId()); await meals.reviseMeal(meal.id, { ...input, originalNote: '修订笔记' }, 1, newId()); await meals.revokeMeal(meal.id, 2, newId());
  const ai = new AiService(repository, spaceId, async () => '{"note":"Pending review"}'); const aiConfig = { endpoint: 'https://example.test/v1', model: 'protocol-fixture' }; await ai.saveConfig(aiConfig, newId()); await ai.authorizeSessionCredential(aiConfig, 'synthetic-not-a-real-credential'); const task = await ai.createAiTask({ taskType: 'recipe.rewrite', target: 'recipe', fields: ['text'], allowedFields: ['note'], input: { text: 'User selected text' }, sourceRefs: [] }, { allowed: true, fields: ['text'] }, newId()); await ai.runAiTask(task.id, newId(), { allowed: true, fields: ['text'] });
  await repository.putRecord({ ...newRecord('sourceManifest', spaceId), ...plainTextSourceAdapter.manifest }, { expectedRevision: null, operationId: newId() });
  const rules = new RuleService(repository, spaceId); await rules.add({ stableId: 'fixture-rule', version: '1.0.0', source: 'Self', license: 'User-provided', compatibility: 'shanjian-rules@1', permissions: ['read-recipe'], status: 'enabled', rules: [{ id: 'omit', condition: { field: 'ingredient.name', operator: 'contains', operand: '糖', sourceRef: 'Own preference' }, action: { operator: 'omit-ingredient', ingredientRef: '', operand: '' } }] }, newId());
  const backup: RecoveryBackup = { ...newRecord('recoveryBackup', spaceId), blob: envelopeBlob(await envelopeFromSnapshot(await repository.readSpaceSnapshot(spaceId), false)) }; const backupKey = recordKey(spaceId, 'recoveryBackup', backup.id); await repository.executeMutation({ spaceId, operationId: newId(), writes: [{ store: 'backups', key: backupKey, record: backup }], expectedRevisions: { [mutationRevisionKey('backups', backupKey)]: null } });
  return { ...context, attachment, version, blob: await exportRecoveryPackage(repository, spaceId, { includeAttachments: true, excludeSecrets: true }) };
}
it('rejects correctly checksummed session/batch mismatches at both parse and restore boundaries without writing', async () => {
  const { repository, spaceId, blob } = await fixture(); const preview = await parseRecoveryPackage(blob); const before = snapshotRevisions(await repository.readSpaceSnapshot(spaceId)); const spaces = await repository.listSpaces();
  const mutations: ((envelope: RecoveryEnvelope) => void)[] = [
    envelope => { const session = envelope.entities.find(isCookingSession)!; session.status = 'active'; },
    envelope => { const session = envelope.entities.find(isCookingSession)!; session.batchId = null; },
    envelope => { const batch = envelope.entities.find(isCookingBatch)!; batch.sessionId = 'another-session'; },
    envelope => { const batch = envelope.entities.find(isCookingBatch)!; const version = envelope.entities.filter(isRecipeVersion).find(version => version.id !== batch.versionRef.versionId)!; batch.versionRef = { recipeId: version.recipeId, versionId: version.id, contentHash: version.contentHash }; },
    envelope => { const batch = envelope.entities.find(isCookingBatch)!; batch.planEntryId = envelope.entities.find(record => record.kind === 'planRecord')!.id; },
    envelope => { const batch = envelope.entities.find(isCookingBatch)!; const duplicate: CookingBatch = { ...structuredClone(batch), id: newId() }; envelope.entities.push(duplicate); }
  ];
  for (const mutate of mutations) {
    const changed = structuredClone(preview.envelope); mutate(changed); const { checksums: _checksums, ...payload } = changed; const sealed = await sealEnvelope(payload);
    await expect(parseRecoveryPackage(envelopeBlob(sealed))).rejects.toThrow('COOKING_');
    const badPreview = { ...preview, envelope: sealed }; const target = await inspectRecoveryTarget(repository, badPreview, 'new-space');
    await expect(restoreRecoveryPackage(repository, badPreview, 'new-space', newId(), { target, confirmed: true, conflictPolicy: 'reject' })).rejects.toThrow('COOKING_');
  }
  expect(snapshotRevisions(await repository.readSpaceSnapshot(spaceId))).toEqual(before); expect(await repository.listSpaces()).toEqual(spaces);
});
it('rejects a semantically invalid confirmed recipe even with correct content and package hashes, but keeps incomplete drafts', async () => {
  const { repository, spaceId, blob, version } = await fixture(); const preview = await parseRecoveryPackage(blob); const changed = structuredClone(preview.envelope); const invalid = changed.entities.filter(isRecipeVersion).find(record => record.id === version.id)!;
  invalid.servings = knownQuantity(0, 'serving'); invalid.contentHash = await hashRecipeContent(recipeContent(invalid));
  const updateRefs = (value: unknown): void => { if (Array.isArray(value)) { value.forEach(updateRefs); return; } if (!isObject(value)) return; if (value.versionId === invalid.id && typeof value.contentHash === 'string') value.contentHash = invalid.contentHash; Object.values(value).forEach(updateRefs); }; updateRefs(changed.entities);
  const { checksums: _checksums, ...payload } = changed; await expect(parseRecoveryPackage(envelopeBlob(await sealEnvelope(payload)))).rejects.toThrow('BASE_SERVINGS_MUST_BE_POSITIVE');
  await new RecipeService(repository, spaceId).saveSourceMaterial({ kind: 'text', rawText: '菜名：待核对零份量\n份数：0\n做法：\n先核对。' }, newId());
  const valid = await parseRecoveryPackage(await exportRecoveryPackage(repository, spaceId, { includeAttachments: true, excludeSecrets: true })); expect(valid.entityCounts.recipeDraft).toBeGreaterThan(preview.entityCounts.recipeDraft!);
});
it('snapshots the envelope and all confirmation DTOs before asynchronous revalidation', async () => {
  const { repository, blob, version } = await fixture(); const preview = await parseRecoveryPackage(blob); expect(Object.hasOwn(preview, 'canonical')).toBe(false);
  const target = await inspectRecoveryTarget(repository, preview, 'new-space'); const expectedId = target.targetSpaceId; const options = { target, confirmed: true, conflictPolicy: 'reject' as const };
  const pending = restoreRecoveryPackage(repository, preview, 'new-space', newId(), options);
  preview.envelope.space.name = 'Changed after confirmation'; target.targetSpaceId = 'changed-target'; target.expectedSnapshot['changed'] = 999; options.confirmed = false;
  const result = await pending; expect(result.spaceId).toBe(expectedId); expect((await repository.activeSpace())?.id).toBe(expectedId); expect((await new RecipeService(repository, expectedId).getVersion(version.id)).contentHash).toBe(version.contentHash);
});
it('advances merge generation and exactly one target space revision, invalidating old snapshots and keys', async () => {
  const { repository, spaceId, blob } = await fixture(); const preview = await parseRecoveryPackage(blob); const before = await repository.readSpaceSnapshot(spaceId); const beforeSpace = before.space!; const oldTarget = await inspectRecoveryTarget(repository, preview, 'merge', spaceId); const operationId = newId();
  const profile = await repository.profile(spaceId); const transport = vi.fn(async () => 'OK'); const ai = new AiService(repository, spaceId, transport); const config = (await ai.config())!; await ai.authorizeSessionCredential(config, 'synthetic-merge-key');
  await restoreRecoveryPackage(repository, preview, 'merge', operationId, { target: oldTarget, confirmed: true, conflictPolicy: 'keep-existing' }); const after = await repository.readSpaceSnapshot(spaceId);
  expect(after.space!.revision).toBe(beforeSpace.revision + 1); expect(after.space!.recoveryEpoch).toBe(operationId); expect(await repository.profile(spaceId)).toEqual(profile);
  await expect(ai.detectCapabilities(config)).rejects.toThrow('SCOPE_MISMATCH'); expect(transport).not.toHaveBeenCalled();
  await expect(restoreRecoveryPackage(repository, preview, 'merge', newId(), { target: oldTarget, confirmed: true, conflictPolicy: 'keep-existing' })).rejects.toThrow('TARGET_CHANGED');
});
it('preserves distinct legacy source record IDs and their exact references through new-space restore', async () => {
  const { repository, spaceId, blob, version } = await fixture(); const preview = await parseRecoveryPackage(blob); const source = preview.envelope.entities.find(record => record.kind === 'sourceMaterial') as SourceMaterial; const secondId = newId();
  const second: SourceMaterial = { ...source, ...newRecord('sourceMaterial', spaceId, secondId), draftIds: [] }; await repository.putRecord(second, { expectedRevision: null, operationId: newId() });
  const recipes = new RecipeService(repository, spaceId); const next = await recipes.createRecipeVersion(version.recipeId, version.id, { sourceIds: [source.id, secondId] }, newId());
  const complete = await parseRecoveryPackage(await exportRecoveryPackage(repository, spaceId, { includeAttachments: true, excludeSecrets: true })); const target = await inspectRecoveryTarget(repository, complete, 'new-space');
  const result = await restoreRecoveryPackage(repository, complete, 'new-space', newId(), { target, confirmed: true, conflictPolicy: 'reject' }); const catalog = await new RecipeService(repository, result.spaceId).catalog();
  expect(catalog.sources.map(record => record.id)).toEqual(expect.arrayContaining([source.id, secondId])); expect(catalog.versions.find(record => record.id === next.versionId)!.sourceIds).toEqual([source.id, secondId]); expect(catalog.sources.find(record => record.id === secondId)!.rawText).toBe(source.rawText);
});
it('exports the complete manifest and restores a real graph and byte-identical attachment into a new space', async () => {
  const { repository, spaceId, blob, attachment, version } = await fixture(); const text = await blob.text(); expect(text).not.toContain('synthetic-not-a-real-credential'); const preview = await parseRecoveryPackage(blob);
  expect([...recoveryManifest]).toEqual([...recordKinds]); for (const kind of recoveryManifest) expect(preview.entityCounts[kind]).toBeGreaterThan(0);
  const target = await inspectRecoveryTarget(repository, preview, 'new-space'); const operationId = newId(); const options = { target, confirmed: true, conflictPolicy: 'reject' as const }; const result = await restoreRecoveryPackage(repository, preview, 'new-space', operationId, options);
  expect(await restoreRecoveryPackage(repository, preview, 'new-space', operationId, options)).toEqual(result); expect((await repository.activeSpace())?.id).toBe(target.targetSpaceId); expect(result.spaceId).not.toBe(spaceId);
  expect((await new RecipeService(repository, result.spaceId).getVersion(version.id)).contentHash).toBe(version.contentHash); const after = await repository.readSpaceSnapshot(result.spaceId); expect(await sha256(await after.attachments[0].blob.arrayBuffer())).toBe(attachment.sha256); expect(after.operationHistory.length).toBe(preview.entityCounts.operationReceipt); expect(after.operations).toHaveLength(1);
  const again = await parseRecoveryPackage(await exportRecoveryPackage(repository, result.spaceId, { includeAttachments: true, excludeSecrets: true })); expect(again.entityCounts.recipeVersion).toBe(preview.entityCounts.recipeVersion); expect(again.entityCounts.mealRecord).toBe(preview.entityCounts.mealRecord); expect(again.entityCounts.recoveryBackup).toBe(preview.entityCounts.recoveryBackup);
  const oldId = after.operationHistory[0].id; await expect(repository.putRecord({ ...newRecord('moduleState', result.spaceId), value: 'must not write' }, { expectedRevision: null, operationId: oldId })).rejects.toMatchObject({ code: 'OPERATION_ID_REUSED' });
});
it('rejects half files, unsupported schema, wrong bytes/hashes, duplicates and missing refs before writing', async () => {
  const { repository, spaceId, blob } = await fixture(); const preview = await parseRecoveryPackage(blob); const before = snapshotRevisions(await repository.readSpaceSnapshot(spaceId));
  await expect(parseRecoveryPackage(new Blob(['{"format":']))).rejects.toThrow('RECOVERY_JSON_INVALID'); await expect(parseRecoveryPackage(new Blob([JSON.stringify({ ...preview.envelope, schemaVersion: 2 })]))).rejects.toThrow('SCHEMA_UNSUPPORTED');
  const wrong = structuredClone(preview.envelope); const profile = wrong.entities.find(record => record.kind === 'profile'); if (!profile || !isObject(profile)) throw new Error('fixture'); profile.name = 'altered'; await expect(parseRecoveryPackage(envelopeBlob(wrong))).rejects.toThrow('HASH_MISMATCH');
  const missing = structuredClone(preview.envelope); missing.entities = missing.entities.filter(record => record.kind !== 'sourceMaterial'); const { checksums: _checksums, ...payload } = missing; await expect(parseRecoveryPackage(envelopeBlob(await sealEnvelope(payload)))).rejects.toThrow('MISSING_REFERENCE');
  const duplicate = structuredClone(preview.envelope); duplicate.entities.push(duplicate.entities[0]); const { checksums: _oldChecksums, ...duplicatePayload } = duplicate; await expect(parseRecoveryPackage(envelopeBlob(await sealEnvelope(duplicatePayload)))).rejects.toThrow('DUPLICATE_ENTITY');
  const binary = structuredClone(preview.envelope); binary.attachments[0].base64 = btoa('bad bytes'); await expect(parseRecoveryPackage(envelopeBlob(binary))).rejects.toThrow('BINARY_HASH_OR_SIZE');
  await expect(parseRecoveryPackage(new Blob([JSON.stringify({ ...preview.envelope, sessionKey: 'synthetic-key' })]))).rejects.toThrow('sessionKey'); expect(snapshotRevisions(await repository.readSpaceSnapshot(spaceId))).toEqual(before);
  expect(await contentHash({ z: 1, a: '中文' })).toBe(await sha256(new TextEncoder().encode(canonicalJson({ a: '中文', z: 1 }))));
});
it('backs up and overwrites atomically, rolling back backup and mid-store quota failures and stale previews', async () => {
  const { repository, spaceId, blob, attachment } = await fixture(); const preview = await parseRecoveryPackage(blob); const oldProfile = (await repository.profile(spaceId))!;
  await repository.putRecord({ ...oldProfile, name: 'Keep until successful overwrite' } as Profile, { expectedRevision: oldProfile.revision, operationId: newId() });
  let target = await inspectRecoveryTarget(repository, preview, 'overwrite', spaceId); expect(target.conflicts.some(item => item.id === 'profile')).toBe(true); await repository.putRecord({ ...oldProfile, name: 'Newer target' } as Profile, { expectedRevision: 2, operationId: newId() });
  await expect(restoreRecoveryPackage(repository, preview, 'overwrite', newId(), { target, confirmed: true, conflictPolicy: 'reject' })).rejects.toThrow('TARGET_CHANGED');
  target = await inspectRecoveryTarget(repository, preview, 'overwrite', spaceId); const before = await repository.readSpaceSnapshot(spaceId); const originalPut = IDBObjectStore.prototype.put;
  for (const failStore of ['backups', 'attachments']) {
    const hook = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) { if (this.name === failStore) throw new DOMException(`Synthetic quota failure at ${failStore}`, 'QuotaExceededError'); return originalPut.call(this, value, key); });
    await expect(restoreRecoveryPackage(repository, preview, 'overwrite', newId(), { target, confirmed: true, conflictPolicy: 'reject' })).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' }); hook.mockRestore(); expect(snapshotRevisions(await repository.readSpaceSnapshot(spaceId))).toEqual(snapshotRevisions(before)); expect((await repository.profile(spaceId))?.name).toBe('Newer target');
  }
  const restored = await restoreRecoveryPackage(repository, preview, 'overwrite', newId(), { target, confirmed: true, conflictPolicy: 'reject' }); expect(restored.backupId).not.toBeNull(); const after = await repository.readSpaceSnapshot(spaceId); expect(after.backups.length).toBe(before.backups.length + 1); expect((await repository.profile(spaceId))?.name).toBe('Test'); expect((await repository.profile(spaceId))!.revision).toBeGreaterThan(before.records.find(record => record.kind === 'profile')!.revision); expect(after.space!.recoveryEpoch).not.toBe(before.space!.recoveryEpoch); expect(await sha256(await after.attachments.find(record => record.id === attachment.id)!.blob.arrayBuffer())).toBe(attachment.sha256);
  await expect(repository.putRecord({ ...oldProfile, name: 'stale tab must not overwrite the restore' } as Profile, { expectedRevision: oldProfile.revision, operationId: newId() })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  const backup = after.backups.find(record => record.id === restored.backupId)!; const backupPreview = await parseRecoveryPackage(backup.blob); expect(backupPreview.envelope.entities.find(record => record.kind === 'profile')).toMatchObject({ name: 'Newer target' });
});
it('keeps the chosen existing binary during merge and binds confirmation to the exact package and mode', async () => {
  const { repository, spaceId, close } = await testRepository(); closes.push(close);
  const first = new Blob(['first original bytes'], { type: 'text/plain' }); const id = newId(); const record: AttachmentRecord = { ...newRecord('attachment', spaceId, id), name: 'same-id.txt', mime: first.type, size: first.size, sha256: await sha256(await first.arrayBuffer()), blob: first };
  const key = recordKey(spaceId, 'attachment', id); await repository.executeMutation({ spaceId, operationId: newId(), writes: [{ store: 'attachments', key, record }], expectedRevisions: { [mutationRevisionKey('attachments', key)]: null } });
  const preview = await parseRecoveryPackage(await exportRecoveryPackage(repository, spaceId, { includeAttachments: true, excludeSecrets: true }));
  const second = new Blob(['current content chosen by user'], { type: 'text/plain' }); const hash = await sha256(await second.arrayBuffer()); await repository.executeMutation({ spaceId, operationId: newId(), writes: [{ store: 'attachments', key, record: { ...record, blob: second, sha256: hash, size: second.size } as AttachmentRecord }], expectedRevisions: { [mutationRevisionKey('attachments', key)]: 1 } });
  const target = await inspectRecoveryTarget(repository, preview, 'merge', spaceId); const result = await restoreRecoveryPackage(repository, preview, 'merge', newId(), { target, confirmed: true, conflictPolicy: 'keep-existing' }); expect(result.retainedCount).toBeGreaterThan(0); expect((await repository.readSpaceSnapshot(spaceId)).attachments[0].sha256).toBe(hash);
  const other = structuredClone(preview.envelope); other.space.name = 'Another package'; const { checksums: _checksums, ...payload } = other; const changed = await parseRecoveryPackage(envelopeBlob(await sealEnvelope(payload))); const newTarget = await inspectRecoveryTarget(repository, preview, 'new-space'); const before = snapshotRevisions(await repository.readSpaceSnapshot(spaceId));
  await expect(restoreRecoveryPackage(repository, changed, 'new-space', newId(), { target: newTarget, confirmed: true, conflictPolicy: 'reject' })).rejects.toThrow('PREVIEW_SOURCE_OR_MODE_MISMATCH');
  await expect(restoreRecoveryPackage(repository, preview, 'overwrite', newId(), { target: newTarget, confirmed: true, conflictPolicy: 'reject' })).rejects.toThrow('PREVIEW_SOURCE_OR_MODE_MISMATCH'); expect(snapshotRevisions(await repository.readSpaceSnapshot(spaceId))).toEqual(before);
});
it('rejects a backup-only low-level recovery command instead of committing a false success receipt', async () => {
  const context = await testRepository(); closes.push(context.close); const { repository, spaceId } = context; const before = await repository.readSpaceSnapshot(spaceId); const backup: RecoveryBackup = { ...newRecord('recoveryBackup', spaceId), blob: new Blob(['synthetic test bytes']) }; const key = recordKey(spaceId, 'recoveryBackup', backup.id);
  await expect(executeRecoveryMutation(await repository.database(), { spaceId, operationId: newId(), writes: [{ store: 'backups', key, record: backup }], expectedRevisions: { [mutationRevisionKey('backups', key)]: null }, result: { spaceId, backupId: backup.id, restoredCount: 0, retainedCount: 0, archivedReceiptCount: 0 } }, { mode: 'overwrite', expectedSnapshot: snapshotRevisions(before), backupId: backup.id })).rejects.toMatchObject({ code: 'INVALID_RECORD' }); expect(snapshotRevisions(await repository.readSpaceSnapshot(spaceId))).toEqual(snapshotRevisions(before));
});
