import type { JsonValue, RevisionedRecord } from '../domain/types';
import { recordKey } from '../domain/ids';
import { mutationRevisionKey } from '@shanjian/core/ports/mutation';
import type { MutationPlan, MutationWrite } from '@shanjian/core/ports/mutation';
export function factPlan<T extends JsonValue>(spaceId: string, records: readonly RevisionedRecord[], result: T, expected: Record<string, number | null> = {}): MutationPlan<T> {
  const writes: MutationWrite[] = records.map(record => ({ store: 'records', key: recordKey(spaceId, record.kind, record.id), record }));
  return { spaceId, writes, expectedRevisions: Object.fromEntries(writes.map(write => [mutationRevisionKey('records', write.key),
    Object.hasOwn(expected, write.record.id) ? expected[write.record.id] : write.record.revision || null])), result };
}
export function idResult(value: JsonValue): { id: string } {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || typeof value.id !== 'string') throw new Error('INVALID_ID_RECEIPT');
  return { id: value.id };
}
