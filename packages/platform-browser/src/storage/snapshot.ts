import type { SpaceSnapshot } from '@shanjian/core/ports/snapshot';
export { snapshotRevisions } from '@shanjian/core/ports/snapshot';
export type { SpaceSnapshot } from '@shanjian/core/ports/snapshot';
import type { IDBPDatabase, IDBPTransaction } from 'idb';
import type { ShanjianDatabase, MutationStore } from './schema';
import { mutationStores } from './schema';
import { isRevisionedRecord, isSpace } from '@shanjian/core/domain/types';
import { RepositoryError } from '@shanjian/core/ports/errors';
export async function readSnapshotTransaction(transaction: IDBPTransaction<ShanjianDatabase, MutationStore[], 'readonly' | 'readwrite'>, spaceId: string): Promise<SpaceSnapshot> {
  const [space, activeSpace, records, attachments, backups, operations, operationHistory] = await Promise.all([
    transaction.objectStore('spaces').get(spaceId), transaction.objectStore('meta').get('activeSpace'), transaction.objectStore('records').index('by-space').getAll(spaceId),
    transaction.objectStore('attachments').index('by-space').getAll(spaceId), transaction.objectStore('backups').index('by-space').getAll(spaceId),
    transaction.objectStore('operations').index('by-space').getAll(spaceId), transaction.objectStore('operationHistory').index('by-space').getAll(spaceId)
  ]);
  if (space && !isSpace(space) || activeSpace && !isRevisionedRecord(activeSpace) || ![...records, ...attachments, ...backups, ...operations, ...operationHistory].every(isRevisionedRecord)) throw new RepositoryError('CORRUPT_DATA', 'The space snapshot contains malformed records.');
  return { space: space ?? null, activeSpace: activeSpace ?? null, records, attachments, backups, operations, operationHistory };
}
export async function readSpaceSnapshot(database: IDBPDatabase<ShanjianDatabase>, spaceId: string): Promise<SpaceSnapshot> {
  const transaction = database.transaction([...mutationStores], 'readonly'); const completion = transaction.done.then(() => null, error => error);
  try { const snapshot = await readSnapshotTransaction(transaction, spaceId); const error = await completion; if (error) throw error; return snapshot; }
  catch (cause) { await completion; throw cause; }
}
