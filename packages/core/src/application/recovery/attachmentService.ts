import type { AttachmentRecord, AttachmentRef } from '../../domain/types';
import { sha256 } from '../../domain/types';
import { newRecord, recordKey } from '../../domain/ids';
import type { Repository } from '@shanjian/core/ports/repository';
import { mutationRevisionKey } from '@shanjian/core/ports/mutation';
import { idResult } from '../factPlan';
export async function saveAttachment(repository: Repository, spaceId: string, file: File, operationId: string): Promise<AttachmentRef> {
  const hash = await sha256(await file.arrayBuffer());
  const receipt = await repository.performOperation({ spaceId, operationId, operationType: 'attachment.save@1', intent: { name: file.name, mime: file.type, size: file.size, sha256: hash }, parseResult: idResult, build: async () => {
    const record: AttachmentRecord = { ...newRecord('attachment', spaceId), name: file.name, mime: file.type, size: file.size, sha256: hash, blob: file };
    const key = recordKey(spaceId, 'attachment', record.id); return { spaceId, writes: [{ store: 'attachments', key, record }], expectedRevisions: { [mutationRevisionKey('attachments', key)]: null }, result: { id: record.id } };
  } }); return { id: receipt.result.id, name: file.name, mime: file.type, size: file.size, sha256: hash };
}
