import { canonicalJson, isRevisionedRecord, isObject } from '../domain/types';
import type { JsonValue, RevisionedRecord } from '../domain/types';
import { RepositoryError } from './errors';

export const mutationStores = ['records', 'spaces', 'meta', 'attachments', 'backups', 'operations', 'operationHistory'] as const;
export type MutationStore = typeof mutationStores[number];
export interface MutationChange { store: MutationStore; key: string; revision: number }
export interface OperationReceipt extends RevisionedRecord {
  kind: 'operationReceipt';
  fingerprint: string;
  changes: MutationChange[];
  result: JsonValue;
  operationType?: string;
  intentHash?: string;
}

export interface MutationWrite { store: MutationStore; key: string; record: RevisionedRecord; preserveRevision?: boolean }
export interface MutationCheck { store: Exclude<MutationStore, 'operations'>; key: string; revision: number | null }
export interface MutationCommand<T extends JsonValue = JsonValue> {
  spaceId: string;
  operationId: string;
  writes: readonly MutationWrite[];
  expectedRevisions: Readonly<Record<string, number | null>>;
  checks?: readonly MutationCheck[];
  result?: T;
  operationType?: string;
  intentHash?: string;
}
export interface MutationReceipt<T extends JsonValue = JsonValue> {
  status: 'applied' | 'replayed';
  operationId: string;
  changes: MutationChange[];
  result: T | null;
}
export interface MutationTransaction { stores: readonly MutationStore[] }
export interface RecoveryCommit { mode: 'new-space' | 'merge' | 'overwrite'; expectedSnapshot: Record<string, number | null>; backupId: string | null }
export type MutationPlan<T extends JsonValue> = Omit<MutationCommand<T>, 'operationId' | 'result'> & { result: T };
export const mutationRevisionKey = (store: MutationStore, key: string): string => JSON.stringify([store, key]);

const forbiddenFields = new Set(['apikey', 'aiapikey', 'sessionkey', 'authorization', 'accesstoken', 'refreshtoken', 'clientsecret', 'password']);
export function assertNoSecrets(value: unknown): void {
  if (Array.isArray(value)) { value.forEach(assertNoSecrets); return; }
  if (value instanceof Blob) return;
  if (isObject(value)) {
    for (const [key, field] of Object.entries(value)) {
      if (forbiddenFields.has(key.replace(/[-_]/g, '').toLowerCase())) throw new RepositoryError('INVALID_RECORD', `Credential field ${key} must remain in session memory.`);
      assertNoSecrets(field);
    }
  }
}
export function isOperationReceipt(value: unknown): value is OperationReceipt {
  if (!isRevisionedRecord(value) || value.kind !== 'operationReceipt' || !isObject(value)
    || typeof value.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.fingerprint)
    || !Array.isArray(value.changes) || !Object.hasOwn(value, 'result')) return false;
  if (!value.changes.every(change => isObject(change) && mutationStores.some(store => store === change.store)
    && typeof change.key === 'string' && Number.isSafeInteger(change.revision) && Number(change.revision) >= 1)) return false;
  if (value.intentHash !== undefined || value.operationType !== undefined) {
    if (typeof value.intentHash !== 'string' || !/^[a-f0-9]{64}$/.test(value.intentHash)
      || typeof value.operationType !== 'string' || !value.operationType) return false;
  }
  try { assertNoSecrets(value.result); canonicalJson(value.result); return true; }
  catch { return false; }
}
