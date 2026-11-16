import type { DBSchema } from 'idb';
import type { AttachmentRecord, RecoveryBackup, RevisionedRecord, Space } from '@shanjian/core/domain/types';

export const databaseVersion = 2;
export { mutationStores } from '@shanjian/core/ports/mutation';
export type { MutationStore, MutationChange, OperationReceipt } from '@shanjian/core/ports/mutation';
import type { OperationReceipt } from '@shanjian/core/ports/mutation';
export interface ShanjianDatabase extends DBSchema {
  records: { key: string; value: RevisionedRecord; indexes: { 'by-space': string; 'by-source-url': [string, string] } };
  spaces: { key: string; value: Space };
  meta: { key: string; value: RevisionedRecord };
  attachments: { key: string; value: AttachmentRecord; indexes: { 'by-space': string } };
  backups: { key: string; value: RecoveryBackup; indexes: { 'by-space': string } };
  operations: { key: string; value: OperationReceipt; indexes: { 'by-space': string } };
  operationHistory: { key: string; value: OperationReceipt; indexes: { 'by-space': string } };
}
