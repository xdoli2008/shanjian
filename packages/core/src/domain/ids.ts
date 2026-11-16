import type { RecordKind, RevisionedRecord } from './types';

export const newId = (): string => crypto.randomUUID();
export function newRecord<K extends RecordKind>(kind: K, spaceId: string, id = newId()): RevisionedRecord & { kind: K } {
  const timestamp = new Date().toISOString();
  return { id, spaceId, kind, revision: 0, createdAt: timestamp, updatedAt: timestamp };
}
export const recordKey = (spaceId: string, kind: RecordKind, id: string): string => JSON.stringify([spaceId, kind, id]);
export const operationKey = (spaceId: string, operationId: string): string => JSON.stringify([spaceId, operationId]);
