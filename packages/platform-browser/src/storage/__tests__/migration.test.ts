import { deleteDB, openDB } from 'idb';
import { expect, it } from 'vitest';
import { newId, newRecord, recordKey } from '@shanjian/core/domain/ids';
import type { Profile, Space } from '@shanjian/core/domain/types';
import type { ShanjianDatabase } from '../schema';
import { LocalRepository } from '../repository';
import { databaseVersion } from '../schema';

it('rejects a newer schema without deleting its data', async () => {
  const name = `future-schema-${newId()}`;
  const future = await openDB(name, databaseVersion + 1, { upgrade(database) { database.createObjectStore('future'); } });
  await future.put('future', 'keep-me', 'record'); future.close();
  const repository = new LocalRepository(name);
  await expect(repository.connect()).rejects.toMatchObject({ code: 'VERSION_UNSUPPORTED' });
  repository.close();
  const unchanged = await openDB(name);
  expect(await unchanged.get('future', 'record')).toBe('keep-me');
  unchanged.close(); await deleteDB(name);
});
it('adds history storage when upgrading version 1 without resetting existing profile facts', async () => {
  const name = `v1-upgrade-${newId()}`; const spaceId = newId();
  const old = await openDB<ShanjianDatabase>(name, 1, { upgrade(database) {
    const records = database.createObjectStore('records'); records.createIndex('by-space', 'spaceId'); records.createIndex('by-source-url', ['spaceId', 'canonicalUrl'], { unique: true }); database.createObjectStore('spaces'); database.createObjectStore('meta'); for (const store of ['attachments', 'backups', 'operations'] as const) database.createObjectStore(store).createIndex('by-space', 'spaceId');
  } });
  const space: Space = { ...newRecord('space', spaceId, spaceId), revision: 1, name: 'v1 data', example: false }; const profile: Profile = { ...newRecord('profile', spaceId, 'profile'), revision: 3, name: '保留 v1 档案', timezone: 'Asia/Shanghai', currency: 'CNY', householdServings: 1, defaultMassUnit: 'g', defaultVolumeUnit: 'ml', preferences: [], exclusions: [], equipment: [] };
  await old.put('spaces', space, spaceId); await old.put('records', profile, recordKey(spaceId, 'profile', 'profile')); old.close();
  const repository = new LocalRepository(name); expect(await repository.profile(spaceId)).toEqual(profile); expect((await repository.readSpaceSnapshot(spaceId)).operationHistory).toEqual([]); repository.close(); await deleteDB(name);
});
