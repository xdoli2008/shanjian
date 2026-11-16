import type { RecordKind, RevisionedRecord, Space } from '../../domain/types';

export interface RecoveryAttachment { id: string; name: string; mime: string; size: number; sha256: string; base64: string }
export interface RecoveryEnvelope {
  format: 'shanjian-recovery';
  schemaVersion: 1;
  exportedAt: string;
  manifest: readonly RecordKind[];
  space: Space;
  entities: RevisionedRecord[];
  attachments: RecoveryAttachment[];
  checksums: Record<string, string>;
  secretFieldsExcluded: ['aiApiKey', 'sessionKey'];
}
export interface RecoveryPreview {
  envelope: RecoveryEnvelope;
  entityCounts: Partial<Record<RecordKind, number>>;
  conflicts: { id: string; kind: RecordKind; reason: string }[];
  errors: { id: string; reason: string }[];
}
export interface RecoveryTargetPreview { sourcePackageChecksum: string; mode: 'new-space' | 'merge' | 'overwrite'; targetSpaceId: string; targetName: string; expectedSnapshot: Record<string, number | null>; conflicts: { id: string; kind: RecordKind; reason: string }[]; duplicateCount: number }
export type RestoreReport = { spaceId: string; backupId: string | null; restoredCount: number; retainedCount: number; archivedReceiptCount: number };
