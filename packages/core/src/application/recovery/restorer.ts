import type { AttachmentRecord, JsonValue, RecoveryBackup, RevisionedRecord, Space } from '../../domain/types';
import { canonicalJson, isObject, isSpace } from '../../domain/types';
import { newId, newRecord, recordKey } from '../../domain/ids';
import type { Repository } from '@shanjian/core/ports/repository';
import { snapshotRevisions } from '@shanjian/core/ports/snapshot';
import { mutationRevisionKey } from '@shanjian/core/ports/mutation';
import type { MutationWrite } from '@shanjian/core/ports/mutation';
import { decodeAttachment } from './attachment';
import type { RecoveryEnvelope, RecoveryPreview, RecoveryTargetPreview, RestoreReport } from './recovery-types';
import { envelopeBlob, envelopeFromSnapshot, revalidateRecoveryEnvelope, remapRecord } from './serializer';
import { recoveryManifest, RecoveryValidationError, validateEntities } from './manifest';
const identity = (record: RevisionedRecord) => `${record.kind}:${record.id}`;
const comparable = (record: RevisionedRecord): string => {
  const { revision: _revision, createdAt: _createdAt, updatedAt: _updatedAt, ...body } = record;
  if (record.kind === 'operationReceipt' && isObject(record)) return String(record.fingerprint);
  return canonicalJson(body);
};
export async function inspectRecoveryTarget(repository: Repository, preview: RecoveryPreview, mode: 'new-space' | 'merge' | 'overwrite', selectedSpaceId?: string): Promise<RecoveryTargetPreview> {
  const targetSpaceId = mode === 'new-space' ? newId() : selectedSpaceId; if (!targetSpaceId) throw new Error('RECOVERY_TARGET_REQUIRED');
  const snapshot = await repository.readSpaceSnapshot(targetSpaceId);
  if (mode !== 'new-space' && !snapshot.space) throw new Error('RECOVERY_TARGET_MISSING');
  const conflicts: RecoveryTargetPreview['conflicts'] = []; let duplicateCount = 0;
  if (snapshot.space) {
    const current = await envelopeFromSnapshot(snapshot); const existing = new Map(current.entities.map(record => [identity(record), record]));
    for (const original of preview.envelope.entities.filter(record => record.kind !== 'activeSpace')) {
      const incoming = remapRecord(original, targetSpaceId, preview.envelope.space.id); const found = existing.get(identity(incoming));
      if (found) { if (comparable(found) === comparable(incoming)) duplicateCount += 1; else conflicts.push({ id: incoming.id, kind: incoming.kind, reason: 'Same identity has different content; choose an explicit policy or a new space.' }); }
    }
  }
  return { sourcePackageChecksum: preview.envelope.checksums.package, mode, targetSpaceId, targetName: snapshot.space?.name ?? `${preview.envelope.space.name} · restored`, expectedSnapshot: snapshotRevisions(snapshot), conflicts, duplicateCount };
}
function parseRestoreReport(value: JsonValue): RestoreReport {
  if (!isObject(value) || typeof value.spaceId !== 'string' || !(value.backupId === null || typeof value.backupId === 'string') || typeof value.restoredCount !== 'number' || typeof value.retainedCount !== 'number' || typeof value.archivedReceiptCount !== 'number') throw new Error('RECOVERY_RECEIPT_INVALID');
  return { spaceId: value.spaceId, backupId: value.backupId, restoredCount: value.restoredCount, retainedCount: value.retainedCount, archivedReceiptCount: value.archivedReceiptCount };
}
export async function restoreRecoveryPackage(repository: Repository, preview: RecoveryPreview, mode: 'new-space' | 'merge' | 'overwrite', operationId: string,
  options: { target: RecoveryTargetPreview; confirmed: boolean; conflictPolicy: 'reject' | 'keep-existing' }): Promise<RestoreReport> {
  const envelope = structuredClone(preview.envelope); const confirmation = structuredClone(options);
  if (confirmation.confirmed !== true || !['new-space', 'merge', 'overwrite'].includes(mode)) throw new Error('RECOVERY_PREVIEW_CONFIRMATION_REQUIRED');
  await revalidateRecoveryEnvelope(envelope); const targetSpaceId = confirmation.target.targetSpaceId; const backupId = mode === 'new-space' ? null : `pre-restore:${operationId}`;
  if (confirmation.target.sourcePackageChecksum !== envelope.checksums.package || confirmation.target.mode !== mode) throw new Error('RECOVERY_PREVIEW_SOURCE_OR_MODE_MISMATCH: preview this package and restore mode again.');
  if (envelope.entities.some(record => record.kind === 'operationReceipt' && record.id === operationId)) throw new Error('RECOVERY_OPERATION_ID_COLLIDES_WITH_IMPORTED_HISTORY');
  const request = { spaceId: targetSpaceId, operationId, operationType: 'recovery.restore@1', intent: { checksum: envelope.checksums.package, mode, target: confirmation.target, conflictPolicy: confirmation.conflictPolicy }, parseResult: parseRestoreReport,
    build: async () => {
      const snapshot = await repository.readSpaceSnapshot(targetSpaceId);
      if (canonicalJson(snapshotRevisions(snapshot)) !== canonicalJson(confirmation.target.expectedSnapshot)) throw new Error('RECOVERY_TARGET_CHANGED_REVIEW_AGAIN');
      const current = snapshot.space ? await envelopeFromSnapshot(snapshot) : null;
      const mapped = envelope.entities.filter(record => record.kind !== 'activeSpace').map(record => remapRecord(record, targetSpaceId, envelope.space.id));
      const old = new Map(current?.entities.filter(record => record.kind !== 'activeSpace').map(record => [identity(record), record]));
      const selected: RevisionedRecord[] = []; let retainedCount = 0;
      for (const record of mapped) {
        const found = old.get(identity(record));
        if (found && (mode === 'merge' || record.kind === 'recoveryBackup')) {
          if (comparable(found) === comparable(record) || confirmation.conflictPolicy === 'keep-existing') { retainedCount += 1; continue; }
          throw new RecoveryValidationError([{ id: record.id, reason: 'DUPLICATE_CONFLICT_REQUIRES_REVIEW' }]);
        }
        selected.push(record);
      }
      const space: Space = mode === 'merge' && snapshot.space ? { ...snapshot.space, recoveryEpoch: operationId, revision: snapshot.space.revision + 1 } : { ...envelope.space, id: targetSpaceId, spaceId: targetSpaceId, name: confirmation.target.targetName, recoveryEpoch: operationId,
        revision: snapshot.space ? Math.max(envelope.space.revision, snapshot.space.revision + 1) : envelope.space.revision };
      const binaries = new Map((current?.attachments ?? []).map(binary => [binary.id, binary]));
      const selectedBinaryIds = new Set(selected.flatMap(record => isObject(record) && typeof record.blobRef === 'string' ? [record.blobRef] : []));
      for (const binary of envelope.attachments) if (selectedBinaryIds.has(binary.id)) binaries.set(binary.id, binary);
      // 合并后的完整图再次校验；保留重复项不能掩盖版本 hash 或缺失引用。
      const combinedEntities = mode === 'merge' ? [...(current?.entities.filter(record => record.kind !== 'activeSpace') ?? []), ...selected]
        : [...selected, ...(current?.entities.filter(record => record.kind === 'recoveryBackup' && !selected.some(item => identity(item) === identity(record))) ?? [])];
      const used = new Set(combinedEntities.flatMap(record => isObject(record) && typeof record.blobRef === 'string' ? [record.blobRef] : []));
      const combined: RecoveryEnvelope = { ...envelope, space, manifest: recoveryManifest, entities: combinedEntities, attachments: [...binaries.values()].filter(binary => used.has(binary.id)) };
      await validateEntities(combined);
      const writes: MutationWrite[] = []; const expectedRevisions: Record<string, number | null> = {};
      const add = (store: MutationWrite['store'], key: string, record: RevisionedRecord, expected: number | null, preserveRevision = true) => { writes.push({ store, key, record, preserveRevision }); expectedRevisions[mutationRevisionKey(store, key)] = expected; };
      if (backupId) {
        // 恢复前快照不嵌套旧快照；旧 backups store 原样保留，普通完整包仍包含全部快照。
        const before = envelopeBlob(await envelopeFromSnapshot(snapshot, false));
        const backup: RecoveryBackup = { ...newRecord('recoveryBackup', targetSpaceId, backupId), blob: before };
        add('backups', recordKey(targetSpaceId, 'recoveryBackup', backupId), backup, null, false);
      }
      add('spaces', targetSpaceId, space, snapshot.space?.revision ?? null);
      for (const original of selected) {
        let record = original; let store: MutationWrite['store'] = 'records';
        const previous = old.get(identity(original));
        if (mode === 'overwrite' && previous) record = { ...record, revision: Math.max(record.revision, previous.revision + 1) };
        if (record.kind === 'attachment' || record.kind === 'recoveryBackup') {
          if (!isObject(record) || typeof record.blobRef !== 'string') throw new Error('RECOVERY_BINARY_REFERENCE_MISSING'); const binary = binaries.get(record.blobRef); if (!binary) throw new Error('RECOVERY_BINARY_MISSING');
          const { blobRef: _blobRef, ...metadata } = record; const blob = await decodeAttachment(binary); record = { ...metadata, blob } as AttachmentRecord | RecoveryBackup; store = record.kind === 'attachment' ? 'attachments' : 'backups';
        } else if (record.kind === 'operationReceipt') { record = { ...record, archiveOnly: true, sourceSpaceId: envelope.space.id } as RevisionedRecord; store = 'operationHistory'; }
        add(store, recordKey(targetSpaceId, record.kind, record.id), record, null);
      }
      const active = { ...(snapshot.activeSpace ?? newRecord('activeSpace', targetSpaceId, 'activeSpace')), spaceId: targetSpaceId };
      add('meta', 'activeSpace', active, snapshot.activeSpace?.revision ?? null, false);
      const report = { spaceId: targetSpaceId, backupId, restoredCount: selected.length, retainedCount, archivedReceiptCount: selected.filter(record => record.kind === 'operationReceipt').length };
      return { spaceId: targetSpaceId, writes, expectedRevisions, result: report };
    }
  };
  const receipt = await repository.performRecoveryOperation(request, { mode, expectedSnapshot: confirmation.target.expectedSnapshot, backupId }); return receipt.result;
}
export async function activateSpace(repository: Repository, spaceId: string, operationId: string): Promise<void> {
  const snapshot = await repository.readSpaceSnapshot(spaceId); if (!isSpace(snapshot.space)) throw new Error('LOCAL_SPACE_MISSING');
  const active = { ...(snapshot.activeSpace ?? newRecord('activeSpace', spaceId, 'activeSpace')), spaceId };
  await repository.executeMutation({ spaceId, operationId, writes: [{ store: 'meta', key: 'activeSpace', record: active }], expectedRevisions: { [mutationRevisionKey('meta', 'activeSpace')]: snapshot.activeSpace?.revision ?? null } });
}
