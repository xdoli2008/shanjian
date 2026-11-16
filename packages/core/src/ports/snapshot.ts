import type { AttachmentRecord, RecoveryBackup, RevisionedRecord, Space } from '../domain/types';
import { operationKey, recordKey } from '../domain/ids';
import type { OperationReceipt, MutationStore } from './mutation';
export interface SpaceSnapshot { space: Space | null; activeSpace: RevisionedRecord | null; records: RevisionedRecord[]; attachments: AttachmentRecord[]; backups: RecoveryBackup[]; operations: OperationReceipt[]; operationHistory: OperationReceipt[] }

export function snapshotRevisions(snapshot: SpaceSnapshot): Record<string, number | null> {
  const result: Record<string, number | null> = {};
  const add = (store: MutationStore, key: string, revision: number | null) => { result[JSON.stringify([store, key])] = revision; };
  if (snapshot.space) add('spaces', snapshot.space.id, snapshot.space.revision);
  add('meta', 'activeSpace', snapshot.activeSpace?.revision ?? null);
  for (const store of ['records', 'attachments', 'backups', 'operations', 'operationHistory'] as const) for (const record of snapshot[store]) add(store, store === 'operations' ? operationKey(record.spaceId, record.id) : recordKey(record.spaceId, record.kind, record.id), record.revision);
  return result;
}
