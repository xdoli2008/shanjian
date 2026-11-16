import { canonicalJson, isObject, isRevisionedRecord, isSpace } from '../../domain/types';
import type { RevisionedRecord, Space } from '../../domain/types';
import { assertNoSecrets } from '@shanjian/core/ports/mutation';
import type { Repository } from '@shanjian/core/ports/repository';
import type { SpaceSnapshot } from '@shanjian/core/ports/snapshot';
import { encodeAttachment, decodeAttachment } from './attachment';
import type { RecoveryAttachment, RecoveryEnvelope, RecoveryPreview } from './recovery-types';
import { maximumRecoveryBytes, recoveryManifest, RecoveryValidationError, sealEnvelope, validateEntities, verifyEnvelopeChecksums } from './manifest';
export async function envelopeFromSnapshot(snapshot: SpaceSnapshot, includeBackups = true): Promise<RecoveryEnvelope> {
  if (!snapshot.space) throw new Error('RECOVERY_SPACE_MISSING');
  const attachments: RecoveryAttachment[] = []; const entities: RevisionedRecord[] = [...snapshot.records, ...snapshot.operations, ...snapshot.operationHistory];
  if (snapshot.activeSpace?.spaceId === snapshot.space.id) entities.push(snapshot.activeSpace);
  for (const record of [...snapshot.attachments, ...(includeBackups ? snapshot.backups : [])]) {
    const blobId = record.kind === 'attachment' ? record.id : `backup:${record.id}`;
    const binary = await encodeAttachment(blobId, record.kind === 'attachment' ? record.name : `${record.id}.json`, record.blob); attachments.push(binary);
    const { blob: _blob, ...metadata } = record; const serialized: RevisionedRecord & { blobRef: string } = { ...metadata, blobRef: blobId }; entities.push(serialized);
  }
  const envelope = await sealEnvelope({ format: 'shanjian-recovery', schemaVersion: 1, manifest: recoveryManifest, exportedAt: new Date().toISOString(), space: snapshot.space,
    entities: entities.sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`)), attachments: attachments.sort((a, b) => a.id.localeCompare(b.id)), secretFieldsExcluded: ['aiApiKey', 'sessionKey'] });
  assertNoSecrets(envelope); await validateEntities(envelope); return envelope;
}
export const envelopeBlob = (envelope: RecoveryEnvelope): Blob => new Blob([canonicalJson(envelope)], { type: 'application/json;charset=utf-8' });
export async function exportRecoveryPackage(repository: Repository, spaceId: string, options: { includeAttachments: true; excludeSecrets: true }): Promise<Blob> {
  if (!options.includeAttachments || !options.excludeSecrets) throw new Error('RECOVERY_REQUIRES_ALL_ATTACHMENTS_AND_EXCLUDED_SECRETS');
  const blob = envelopeBlob(await envelopeFromSnapshot(await repository.readSpaceSnapshot(spaceId))); if (blob.size > maximumRecoveryBytes) throw new Error('RECOVERY_PACKAGE_EXCEEDS_256_MIB'); return blob;
}
export async function parseRecoveryPackage(file: Blob): Promise<RecoveryPreview> {
  if (file.size === 0 || file.size > maximumRecoveryBytes) return invalid('file', 'FILE_EMPTY_OR_EXCEEDS_256_MIB');
  let value: unknown; try { value = JSON.parse(await file.text()); } catch (cause) { throw new Error('RECOVERY_JSON_INVALID: choose a complete UTF-8 JSON recovery file.', { cause }); }
  const envelope = await revalidateRecoveryEnvelope(value);
  const entityCounts = Object.fromEntries(recoveryManifest.map(kind => [kind, (kind === 'space' ? 1 : 0) + envelope.entities.filter(entity => entity.kind === kind).length]));
  return { envelope, entityCounts, conflicts: [], errors: [] };
}
const invalid = (id: string, reason: string): never => { throw new RecoveryValidationError([{ id, reason }]); };
export async function revalidateRecoveryEnvelope(value: unknown): Promise<RecoveryEnvelope> {
  assertNoSecrets(value);
  if (!isObject(value) || value.format !== 'shanjian-recovery' || value.schemaVersion !== 1) return invalid('format', 'FORMAT_OR_SCHEMA_UNSUPPORTED');
  const keys = ['format', 'schemaVersion', 'exportedAt', 'manifest', 'space', 'entities', 'attachments', 'checksums', 'secretFieldsExcluded'];
  if (Object.keys(value).some(key => !keys.includes(key)) || keys.some(key => !Object.hasOwn(value, key)) || !isSpace(value.space) || value.space.id !== value.space.spaceId || typeof value.exportedAt !== 'string' || !Number.isFinite(Date.parse(value.exportedAt))) return invalid('header', 'INVALID_HEADER');
  const manifest = value.manifest;
  if (!Array.isArray(manifest) || manifest.length !== recoveryManifest.length || new Set(manifest).size !== recoveryManifest.length || recoveryManifest.some(kind => !manifest.includes(kind))) return invalid('manifest', 'COMPLETE_STATIC_MANIFEST_REQUIRED');
  if (!Array.isArray(value.entities) || value.entities.length > 50000 || !value.entities.every(isRevisionedRecord) || !Array.isArray(value.attachments) || value.attachments.length > 10000 || !isObject(value.checksums) || Object.values(value.checksums).some(hash => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))
    || canonicalJson(value.secretFieldsExcluded) !== canonicalJson(['aiApiKey', 'sessionKey'])) return invalid('body', 'ENTITY_BINARY_CHECKSUM_OR_SECRET_MANIFEST_INVALID');
  if (new Blob([canonicalJson(value)]).size > maximumRecoveryBytes) return invalid('file', 'FILE_EMPTY_OR_EXCEEDS_256_MIB');
  const attachmentIds = new Set<string>();
  for (const binary of value.attachments) {
    if (!isObject(binary) || typeof binary.id !== 'string' || !binary.id || typeof binary.name !== 'string' || typeof binary.mime !== 'string' || typeof binary.base64 !== 'string' || typeof binary.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(binary.sha256) || !Number.isSafeInteger(binary.size) || Number(binary.size) < 0 || Number(binary.size) > maximumRecoveryBytes) return invalid('attachment', 'BINARY_MANIFEST_INVALID');
    if (attachmentIds.has(binary.id)) return invalid(binary.id, 'DUPLICATE_BINARY'); attachmentIds.add(binary.id);
    await decodeAttachment(binary as unknown as RecoveryAttachment);
  }
  const envelope = value as unknown as RecoveryEnvelope;
  await verifyEnvelopeChecksums(envelope); await validateEntities(envelope);
  return envelope;
}
export function remapRecord(record: RevisionedRecord, targetSpaceId: string, sourceSpaceId: string): RevisionedRecord {
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([key, field]) => {
      if (key === 'spaceId' && field === sourceSpaceId) return [key, targetSpaceId];
      if (key === 'key' && typeof field === 'string' && field.startsWith('[')) {
        let parsed: unknown; try { parsed = JSON.parse(field); } catch { return [key, field]; }
        if (Array.isArray(parsed) && parsed[0] === sourceSpaceId) return [key, JSON.stringify([targetSpaceId, ...parsed.slice(1)])];
      }
      return [key, visit(field)];
    }));
  };
  const next = visit(record); if (!isRevisionedRecord(next)) throw new Error('RECOVERY_REMAP_INVALID');
  if (next.kind === 'space') return { ...next, id: targetSpaceId } as Space;
  return next;
}
