import { deleteDB } from 'idb';
import { expect, it, vi } from 'vitest';
import { newId, newRecord, recordKey } from '@shanjian/core/domain/ids';
import type { Profile, Space } from '@shanjian/core/domain/types';
import { LocalRepository } from '../repository';
import { mutationRevisionKey } from '../mutation';
import { repositoryError } from '@shanjian/core/ports/errors';

async function seedSpace(repository: LocalRepository): Promise<void> {
  const space: Space = { ...newRecord('space', 'space', 'space'), name: 'test', example: true };
  await repository.executeMutation({ spaceId: 'space', operationId: newId(), writes: [{ store: 'spaces', key: 'space', record: space }], expectedRevisions: { [mutationRevisionKey('spaces', 'space')]: null } });
}
function sampleProfile(): Profile {
  return { ...newRecord('profile', 'space', 'profile'), name: '测试', timezone: 'Asia/Shanghai', currency: 'CNY', householdServings: 1, defaultMassUnit: 'g', defaultVolumeUnit: 'ml', preferences: [], exclusions: [], equipment: [] };
}

it('keeps the code and message of a foreign-realm storage exception', () => {
  const foreignException = { name: 'QuotaExceededError', message: 'storage full' };
  const error = repositoryError(foreignException, 'profile');
  expect(error).toMatchObject({ code: 'QUOTA_EXCEEDED', objectId: 'profile', message: 'QuotaExceededError: storage full', cause: foreignException });
});

it('finds the same committed space after closing and reopening the repository', async () => {
  const name = `repository-test-${newId()}`;
  const repository = new LocalRepository(name);
  const space: Space = { ...newRecord('space', 'space', 'space'), name: '我的餐桌', example: false };
  await repository.executeMutation({ spaceId: 'space', operationId: newId(), writes: [{ store: 'spaces', key: 'space', record: space }], expectedRevisions: { [mutationRevisionKey('spaces', 'space')]: null } });
  repository.close();
  const reopened = new LocalRepository(name);
  expect((await reopened.listSpaces())[0].name).toBe('我的餐桌');
  reopened.close(); await deleteDB(name);
});
it('does not report an already committed write as failed when an observer throws', async () => {
  const repository = new LocalRepository(`observer-test-${newId()}`);
  try {
    await seedSpace(repository);
    const problems = vi.fn(); repository.subscribeProblems(problems);
    repository.subscribe(() => { throw new Error('observer failed'); });
    const receipt = await repository.putRecord(sampleProfile(), { expectedRevision: null, operationId: newId() });
    expect(receipt.status).toBe('applied');
    expect((await repository.profile('space'))?.name).toBe('测试');
    expect(repository.notificationIssue).toMatchObject({ code: 'NOTIFICATION_FAILED', message: expect.stringContaining('write is committed') });
    expect(problems).toHaveBeenCalledWith(expect.objectContaining({ code: 'NOTIFICATION_FAILED' }));
  } finally { repository.close(); await deleteDB(repository.databaseName); }
});
it('reports a broken BroadcastChannel without changing the committed result, and broadcasts runReadWrite', async () => {
  const posted: unknown[] = [];
  let failPost = false;
  class TestChannel {
    onmessage: ((event: MessageEvent) => void) | null = null;
    postMessage(value: unknown) { if (failPost) throw new DOMException('test channel closed', 'InvalidStateError'); posted.push(value); }
    close() { this.onmessage = null; }
  }
  vi.stubGlobal('BroadcastChannel', TestChannel);
  const repository = new LocalRepository(`broadcast-test-${newId()}`);
  try {
    await seedSpace(repository); posted.length = 0;
    const record = sampleProfile(); const key = recordKey('space', 'profile', 'profile');
    const operationId = newId();
    await repository.runReadWrite(['records'], operationId, () => ({ spaceId: 'space', writes: [{ store: 'records', key, record }], expectedRevisions: { [mutationRevisionKey('records', key)]: null }, result: { id: record.id } }));
    expect(posted).toEqual([{ spaceId: 'space', operationId }]);
    failPost = true;
    expect((await repository.putRecord({ ...record, name: '仍然提交' }, { expectedRevision: 1, operationId: newId() })).status).toBe('applied');
    expect((await repository.profile('space'))?.name).toBe('仍然提交');
    expect(repository.notificationIssue?.code).toBe('NOTIFICATION_FAILED');
  } finally { repository.close(); await deleteDB(repository.databaseName); vi.unstubAllGlobals(); }
});
it('never publishes an opening connection after close', async () => {
  const repository = new LocalRepository(`opening-close-${newId()}`);
  const pending = repository.connect(); repository.close();
  await expect(pending).rejects.toMatchObject({ code: 'CONNECTION_CLOSED' });
  await expect(repository.database()).rejects.toMatchObject({ code: 'CONNECTION_CLOSED' });
  await deleteDB(repository.databaseName);
});
it('keeps the new connection when reconnect supersedes a pending open', async () => {
  const repository = new LocalRepository(`opening-reconnect-${newId()}`);
  const pending = repository.connect();
  const oldAttempt = expect(pending).rejects.toMatchObject({ code: 'CONNECTION_CLOSED' });
  const current = repository.reconnect();
  try {
    await oldAttempt; await current;
    expect(await repository.listSpaces()).toEqual([]);
  } finally { repository.close(); await deleteDB(repository.databaseName); }
});
it('does not let a superseded pending read poison the current connection', async () => {
  const repository = new LocalRepository(`reading-reconnect-${newId()}`);
  const oldRead = repository.listSpaces();
  const oldAttempt = expect(oldRead).rejects.toMatchObject({ code: 'CONNECTION_CLOSED' });
  const current = repository.reconnect();
  try {
    await oldAttempt; await current;
    expect(await repository.listSpaces()).toEqual([]);
  } finally { repository.close(); await deleteDB(repository.databaseName); }
});
it('maps a transaction factory failure after a native close into a reconnectable error', async () => {
  const repository = new LocalRepository(`native-close-${newId()}`);
  try {
    await seedSpace(repository);
    (await repository.database()).close();
    await expect(repository.putRecord(sampleProfile(), { expectedRevision: null, operationId: newId() })).rejects.toMatchObject({ code: 'CONNECTION_CLOSED' });
    await repository.reconnect();
    expect(await repository.listSpaces()).toHaveLength(1);
  } finally { repository.close(); await deleteDB(repository.databaseName); }
});
it('keeps a constructor notification failure visible while real local writes continue', async () => {
  class UnsupportedChannel { constructor() { throw new DOMException('test policy blocks this channel', 'SecurityError'); } }
  vi.stubGlobal('BroadcastChannel', UnsupportedChannel);
  const repository = new LocalRepository(`unsupported-broadcast-${newId()}`);
  try {
    const problems = vi.fn(); repository.subscribeProblems(problems);
    await seedSpace(repository);
    expect(repository.notificationsSupported).toBe(false);
    expect(repository.notificationIssue).toMatchObject({ code: 'NOTIFICATION_FAILED', message: expect.stringContaining('SecurityError') });
    expect(await repository.listSpaces()).toHaveLength(1);
    expect(problems).toHaveBeenCalledWith(expect.objectContaining({ code: 'NOTIFICATION_FAILED' }));
  } finally { repository.close(); await deleteDB(repository.databaseName); vi.unstubAllGlobals(); }
});

it('reads authorization scope and selected records from one committed context across connections', async () => {
  const repository = new LocalRepository(`context-test-${newId()}`);
  const writer = new LocalRepository(repository.databaseName);
  try {
    await seedSpace(repository);
    const active = newRecord('activeSpace', 'space', 'activeSpace');
    const profile = sampleProfile();
    const profileKey = recordKey('space', 'profile', 'profile');
    await repository.executeMutation({ spaceId: 'space', operationId: newId(), writes: [
      { store: 'meta', key: 'activeSpace', record: active }, { store: 'records', key: profileKey, record: profile }
    ], expectedRevisions: { [mutationRevisionKey('meta', 'activeSpace')]: null, [mutationRevisionKey('records', profileKey)]: null } });
    const references = [{ kind: 'profile' as const, id: 'profile' }, { kind: 'aiConfigPublic' as const, id: 'missing' }];
    const before = await repository.readContext('space', references);
    const currentSpace = before.space; if (!currentSpace) throw new Error('TEST_SPACE_MISSING');
    const changedSpace: Space = { ...currentSpace, name: 'changed' };
    const changedProfile: Profile = { ...profile, name: 'changed' };
    const write = writer.executeMutation({ spaceId: 'space', operationId: newId(), writes: [
      { store: 'spaces', key: 'space', record: changedSpace },
      { store: 'records', key: profileKey, record: changedProfile }
    ], expectedRevisions: { [mutationRevisionKey('spaces', 'space')]: 1, [mutationRevisionKey('records', profileKey)]: 1 } });
    const during = await repository.readContext('space', references);
    await write;
    expect(before.activeSpace?.spaceId).toBe('space'); expect(before.records).toHaveLength(2); expect(before.records[1]).toBeNull();
    expect(during.space?.revision).toBe(during.records[0]?.revision);
    const after = await repository.readContext('space', references);
    expect(after.space?.name).toBe('changed'); expect(after.records[0]).toMatchObject({ name: 'changed' }); expect(after.space?.revision).toBe(2);
  } finally { repository.close(); writer.close(); await deleteDB(repository.databaseName); }
});

it('rejects corrupt context records instead of authorizing with incomplete data', async () => {
  const repository = new LocalRepository(`context-corrupt-${newId()}`);
  try {
    await seedSpace(repository);
    await (await repository.database()).put('records', { ...sampleProfile(), revision: -1 }, recordKey('space', 'profile', 'profile'));
    await expect(repository.readContext('space', [{ kind: 'profile', id: 'profile' }])).rejects.toMatchObject({ code: 'CORRUPT_DATA', objectId: 'space' });
  } finally { repository.close(); await deleteDB(repository.databaseName); }
});
