import { deleteDB } from 'idb';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { newId, newRecord, operationKey, recordKey } from '@shanjian/core/domain/ids';
import type { Profile, RevisionedRecord, Space } from '@shanjian/core/domain/types';
import { LocalRepository } from '../repository';
import { mutationRevisionKey } from '../mutation';
import type { MutationCommand, MutationWrite } from '../mutation';
import type { RecipeContent, RecipeVersion } from '@shanjian/core/domain/recipe';
import { hashRecipeContent } from '@shanjian/core/domain/recipe';
import { knownQuantity } from '@shanjian/core/domain/quantity';

let repository: LocalRepository;
const spaceId = 'space';
const profile = (): Profile => ({ ...newRecord('profile', spaceId, 'profile'), name: '原称呼', timezone: 'Asia/Shanghai', currency: 'CNY', householdServings: 1,
  defaultMassUnit: 'g', defaultVolumeUnit: 'ml', preferences: [], exclusions: [], equipment: [] });
const address = (record: RevisionedRecord) => recordKey(spaceId, record.kind, record.id);
beforeEach(async () => {
  repository = new LocalRepository(`mutation-test-${newId()}`);
  const space: Space = { ...newRecord('space', spaceId, spaceId), name: 'test', example: true };
  await repository.executeMutation({ spaceId, operationId: newId(), writes: [{ store: 'spaces', key: spaceId, record: space }], expectedRevisions: { [mutationRevisionKey('spaces', spaceId)]: null } });
});
afterEach(async () => { repository.close(); await deleteDB(repository.databaseName); });

it('commits once, replays without incrementing revision, and rejects a reused operation ID with different data', async () => {
  const record = profile();
  const command: MutationCommand = { spaceId, operationId: newId(), writes: [{ store: 'records', key: address(record), record }], expectedRevisions: { [mutationRevisionKey('records', address(record))]: null } };
  expect((await repository.executeMutation(command)).status).toBe('applied');
  expect((await repository.executeMutation(command)).status).toBe('replayed');
  expect((await repository.profile(spaceId))?.revision).toBe(1);
  await expect(repository.executeMutation({ ...command, writes: [{ ...command.writes[0], record: { ...record, name: 'different' } as Profile }] })).rejects.toMatchObject({ code: 'OPERATION_ID_REUSED' });
});
it('lets only one writer with the same expected revision commit', async () => {
  const record = profile(); await repository.putRecord(record, { expectedRevision: null, operationId: newId() });
  const writes = await Promise.allSettled([
    repository.putRecord({ ...record, name: '甲' }, { expectedRevision: 1, operationId: newId() }),
    repository.putRecord({ ...record, name: '乙' }, { expectedRevision: 1, operationId: newId() })
  ]);
  expect(writes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(writes.filter(result => result.status === 'rejected')).toHaveLength(1);
  expect((await repository.profile(spaceId))?.revision).toBe(2);
});
it('rolls back earlier writes and activeSpace after a real unique-index ConstraintError', async () => {
  const record = profile(); await repository.putRecord(record, { expectedRevision: null, operationId: newId() });
  const source = { ...newRecord('sourceMaterial', spaceId, 'source-a'), canonicalUrl: 'https://example.test/recipe' };
  await repository.putRecord(source, { expectedRevision: null, operationId: newId() });
  const collision = { ...source, id: 'source-b' };
  const active = newRecord('activeSpace', spaceId, 'activeSpace');
  const changes: MutationWrite[] = [
    { store: 'records', key: address(record), record: { ...record, name: '不该保留' } as Profile },
    { store: 'meta', key: 'activeSpace', record: active },
    { store: 'records', key: address(collision), record: collision }
  ];
  const expectedRevisions = Object.fromEntries(changes.map(write => [mutationRevisionKey(write.store, write.key), write.key === address(record) ? 1 : null]));
  await expect(repository.executeMutation({ spaceId, operationId: newId(), writes: changes, expectedRevisions })).rejects.toMatchObject({ code: 'STORAGE_FAILED', message: expect.stringContaining('ConstraintError') });
  expect((await repository.profile(spaceId))?.name).toBe('原称呼');
  expect((await repository.profile(spaceId))?.revision).toBe(1);
  expect(await (await repository.database()).get('meta', 'activeSpace')).toBeUndefined();
  expect(await repository.getRecord(spaceId, 'sourceMaterial', 'source-b')).toBeNull();
});
it('rejects credential fields and cross-space writes before committing', async () => {
  const record = profile();
  await expect(repository.putRecord({ ...record, sessionKey: 'synthetic-credential' }, { expectedRevision: null, operationId: newId() })).rejects.toMatchObject({ code: 'INVALID_RECORD' });
  await expect(repository.executeMutation({ spaceId: 'other', operationId: newId(), writes: [{ store: 'records', key: address(record), record }], expectedRevisions: { [mutationRevisionKey('records', address(record))]: null } })).rejects.toMatchObject({ code: 'SPACE_MISMATCH' });
  expect(await repository.profile(spaceId)).toBeNull();
});
it('never overwrites an existing recipe version', async () => {
  const content: RecipeContent = { name: '原版', servings: knownQuantity(1, 'serving'), minutes: null, ingredients: [], steps: [], tags: [], equipment: [], note: '', sourceIds: [], attachments: [] };
  const version: RecipeVersion = { ...newRecord('recipeVersion', spaceId, 'v1'), ...content, recipeId: 'recipe', contentHash: await hashRecipeContent(content), basedOnVersionId: null, sequence: 1, versionKind: 'original', label: '', changeReason: '' };
  await repository.putRecord(version, { expectedRevision: null, operationId: newId() });
  await expect(repository.putRecord({ ...version, name: '覆盖原版' }, { expectedRevision: 1, operationId: newId() })).rejects.toMatchObject({ code: 'IMMUTABLE_VERSION' });
  const stored = await repository.getRecord(spaceId, 'recipeVersion', 'v1');
  expect(stored).toMatchObject({ name: '原版', revision: 1, contentHash: version.contentHash });
});
it('rejects credentials in operation results before either the fact or receipt is written', async () => {
  const record = profile(); const operationId = newId();
  await expect(repository.executeMutation({ spaceId, operationId,
    writes: [{ store: 'records', key: address(record), record }],
    expectedRevisions: { [mutationRevisionKey('records', address(record))]: null }, result: { sessionKey: 'synthetic-test-only' }
  })).rejects.toMatchObject({ code: 'INVALID_RECORD' });
  expect(await repository.profile(spaceId)).toBeNull();
  expect(await (await repository.database()).get('operations', operationKey(spaceId, operationId))).toBeUndefined();
});
it('rejects orphan profiles and kinds in the wrong dedicated store', async () => {
  await expect(repository.putRecord({ ...profile(), id: 'orphan' }, { expectedRevision: null, operationId: newId() })).rejects.toMatchObject({ code: 'INVALID_RECORD' });
  const record = { ...profile(), blob: new Blob(['synthetic']) };
  for (const store of ['attachments', 'backups', 'operations'] as const) {
    const key = store === 'operations' ? operationKey(spaceId, record.id) : address(record);
    await expect(repository.executeMutation({ spaceId, operationId: newId(), writes: [{ store, key, record }], expectedRevisions: { [mutationRevisionKey(store, key)]: null } })).rejects.toMatchObject({ code: 'INVALID_RECORD' });
  }
  expect(await repository.listRecords(spaceId)).toEqual([]);
});
it('replays versioned domain intent even if concurrent builders choose different internal IDs', async () => {
  const operationId = newId();
  const perform = (value: string) => repository.performOperation({
    operationType: 'template.create@1', intent: { value }, spaceId, operationId,
    build: async () => {
      const record = { ...newRecord('planTemplate', spaceId), value };
      const key = address(record);
      return { spaceId, writes: [{ store: 'records', key, record }], expectedRevisions: { [mutationRevisionKey('records', key)]: null }, result: { id: record.id } };
    },
    parseResult: result => {
      if (typeof result !== 'object' || result === null || Array.isArray(result) || typeof result.id !== 'string') throw new Error('INVALID_TEST_RESULT');
      return { id: result.id };
    }
  });
  const [left, right] = await Promise.all([perform('same'), perform('same')]);
  expect([left.status, right.status].sort()).toEqual(['applied', 'replayed']);
  expect(left.result).toEqual(right.result);
  expect(await repository.listRecords(spaceId, 'planTemplate')).toHaveLength(1);
  await expect(perform('different')).rejects.toMatchObject({ code: 'OPERATION_ID_REUSED' });
  const receiptKey = operationKey(spaceId, operationId);
  const originalReceipt = await (await repository.database()).get('operations', receiptKey);
  if (!originalReceipt) throw new Error('MISSING_TEST_RECEIPT');
  const forgedReceipt = { ...originalReceipt, result: { id: 'forged-result' } };
  await expect(repository.executeMutation({ spaceId, operationId: newId(), writes: [{ store: 'operations', key: receiptKey, record: forgedReceipt }],
    expectedRevisions: { [mutationRevisionKey('operations', receiptKey)]: originalReceipt.revision }
  })).rejects.toMatchObject({ code: 'INVALID_RECORD' });
  expect((await perform('same')).result).toEqual(left.result);
});
