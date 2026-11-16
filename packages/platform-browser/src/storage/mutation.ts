import { assertNoSecrets, isOperationReceipt, mutationRevisionKey } from '@shanjian/core/ports/mutation';
import type { MutationWrite, MutationCommand, MutationReceipt, MutationTransaction, MutationPlan, RecoveryCommit } from '@shanjian/core/ports/mutation';
export * from '@shanjian/core/ports/mutation';
import type { IDBPDatabase, IDBPTransaction } from 'idb';
import { canonicalJson, contentHash, isRevisionedRecord, isObject, isProfile, isSpace, sha256 } from '@shanjian/core/domain/types';
import type { AttachmentRecord, JsonValue, RecoveryBackup, Space } from '@shanjian/core/domain/types';
import { newRecord, operationKey, recordKey } from '@shanjian/core/domain/ids';
import type { MutationChange, MutationStore, OperationReceipt, ShanjianDatabase } from './schema';
import { mutationStores } from './schema';
import { hasErrorName, RepositoryError, repositoryError } from '@shanjian/core/ports/errors';
import { readSnapshotTransaction, snapshotRevisions } from './snapshot';

function validateWrite(write: MutationWrite, spaceId: string, recovery = false): void {
  if (write.store === 'operations') throw new RepositoryError('INVALID_RECORD', 'Operation receipts are internal append-only records; raw mutations cannot write them.', write.record.id);
  if (write.store === 'operationHistory' && (!recovery || !isOperationReceipt(write.record))) throw new RepositoryError('INVALID_RECORD', 'Historical receipts may only be imported through validated recovery and are never executable.', write.record.id);
  if (!mutationStores.includes(write.store) || !write.key || !isRevisionedRecord(write.record)) {
    throw new RepositoryError('INVALID_RECORD', 'A mutation requires a known store, key and revisioned record.');
  }
  if (write.record.spaceId !== spaceId) throw new RepositoryError('SPACE_MISMATCH', 'The write belongs to another space.', write.record.id);
  const expectedKey = write.store === 'spaces' ? spaceId : write.store === 'meta' ? 'activeSpace' : recordKey(spaceId, write.record.kind, write.record.id);
  if (write.key !== expectedKey) throw new RepositoryError('INVALID_RECORD', 'The record identity and storage key do not match.', write.record.id);
  if (write.store === 'spaces' && (!isSpace(write.record) || write.record.id !== spaceId)) throw new RepositoryError('INVALID_RECORD', 'A space must use its own space ID.');
  if (write.store === 'meta' && (write.record.kind !== 'activeSpace' || write.record.id !== 'activeSpace')) throw new RepositoryError('INVALID_RECORD', 'Only the activeSpace pointer belongs in meta.');
  if (write.record.kind === 'profile' && (!isProfile(write.record) || write.record.id !== 'profile')) throw new RepositoryError('INVALID_RECORD', 'The profile must have valid fields and the canonical profile ID.', write.record.id);
  const dedicatedKinds: Partial<Record<MutationStore, string>> = { spaces: 'space', meta: 'activeSpace', attachments: 'attachment', backups: 'recoveryBackup', operations: 'operationReceipt', operationHistory: 'operationReceipt' };
  if (dedicatedKinds[write.store] && write.record.kind !== dedicatedKinds[write.store]) throw new RepositoryError('INVALID_RECORD', `Store ${write.store} does not accept ${write.record.kind}.`, write.record.id);
  if (write.store === 'records' && Object.values(dedicatedKinds).includes(write.record.kind)) throw new RepositoryError('INVALID_RECORD', 'This kind belongs in its dedicated store.', write.record.id);
  assertNoSecrets(write.record);
  if (write.store === 'attachments' || write.store === 'backups') {
    if (!('blob' in write.record) || !(write.record.blob instanceof Blob)) throw new RepositoryError('INVALID_RECORD', 'An attachment or backup requires its Blob.', write.record.id);
    if (write.store === 'attachments' && (!isObject(write.record) || typeof write.record.name !== 'string'
      || typeof write.record.mime !== 'string' || !Number.isSafeInteger(write.record.size)
      || write.record.size !== write.record.blob.size || typeof write.record.sha256 !== 'string'
      || !/^[a-f0-9]{64}$/.test(write.record.sha256))) throw new RepositoryError('INVALID_RECORD', 'The attachment name, MIME, size and SHA-256 metadata are required.', write.record.id);
    if (write.store === 'backups' && write.record.blob.size === 0) throw new RepositoryError('INVALID_RECORD', 'A recovery backup cannot be empty.', write.record.id);
  } else {
    // 在打开事务之前拒绝函数、undefined、NaN 等不可恢复的值。
    try { canonicalJson(write.record); }
    catch (cause) { throw new RepositoryError('INVALID_RECORD', 'NON_SERIALIZABLE_RECORD: use JSON-safe fields.', write.record.id, cause); }
  }
}
async function fingerprint(command: MutationCommand, recovery: RecoveryCommit | null): Promise<string> {
  const writes: { store: MutationStore; key: string; record: Record<string, unknown>; preserveRevision: boolean }[] = [];
  for (const write of command.writes) {
    const record: Record<string, unknown> = { ...write.record };
    if ('blob' in record && record.blob instanceof Blob) {
      const blob = record.blob;
      const hash = await sha256(await blob.arrayBuffer());
      if (write.store === 'attachments' && record.sha256 !== hash) throw new RepositoryError('INVALID_RECORD', 'The attachment bytes do not match their SHA-256.', write.record.id);
      record.blob = { sha256: hash, size: blob.size, type: blob.type };
    }
    writes.push({ store: write.store, key: write.key, record, preserveRevision: write.preserveRevision === true });
  }
  return contentHash({ spaceId: command.spaceId, writes, expectedRevisions: command.expectedRevisions, checks: command.checks ?? [],
    result: command.result ?? null, operationType: command.operationType ?? null, intentHash: command.intentHash ?? null, ...(recovery ? { recovery } : {}) });
}

export async function executeMutation<T extends JsonValue>(
  database: IDBPDatabase<ShanjianDatabase>, command: MutationCommand<T>, allowed: readonly MutationStore[] = mutationStores
): Promise<MutationReceipt<T>> {
  return commitMutation(database, command, allowed, null);
}
export async function executeRecoveryMutation<T extends JsonValue>(database: IDBPDatabase<ShanjianDatabase>, command: MutationCommand<T>, recovery: RecoveryCommit): Promise<MutationReceipt<T>> {
  if (!['new-space', 'merge', 'overwrite'].includes(recovery.mode)) throw new RepositoryError('INVALID_RECORD', 'Unknown recovery mode.');
  if (recovery.mode !== 'new-space' && !recovery.backupId) throw new RepositoryError('INVALID_RECORD', 'Merge and overwrite require a pre-recovery backup.');
  if (recovery.backupId && !(command.writes[0]?.store === 'backups' && command.writes[0].record.id === recovery.backupId)) throw new RepositoryError('INVALID_RECORD', 'The recovery backup must be the first write in the same transaction.');
  if (!command.writes.some(write => write.store === 'meta' && write.key === 'activeSpace' && write.record.spaceId === command.spaceId)) throw new RepositoryError('INVALID_RECORD', 'Recovery must switch activeSpace in the same transaction.');
  if (recovery.mode !== 'merge' && (!command.writes.some(write => write.store === 'spaces' && write.key === command.spaceId) || !command.writes.some(write => write.store === 'records' && write.record.kind === 'profile' && write.record.id === 'profile'))) throw new RepositoryError('INVALID_RECORD', 'New-space and overwrite recovery require the target space and profile.');
  const restoredCount = command.writes.filter(write => write.store !== 'meta' && write.store !== 'spaces' && !(write.store === 'backups' && write.record.id === recovery.backupId)).length;
  if (!isObject(command.result) || command.result.spaceId !== command.spaceId || command.result.backupId !== recovery.backupId || command.result.restoredCount !== restoredCount || command.result.archivedReceiptCount !== command.writes.filter(write => write.store === 'operationHistory').length) throw new RepositoryError('INVALID_RECORD', 'The recovery receipt must describe the actual write set.');
  return commitMutation(database, command, mutationStores, recovery);
}
async function commitMutation<T extends JsonValue>(database: IDBPDatabase<ShanjianDatabase>, command: MutationCommand<T>, allowed: readonly MutationStore[], recovery: RecoveryCommit | null): Promise<MutationReceipt<T>> {
  if (!command.spaceId || !command.operationId || !command.writes.length) throw new RepositoryError('INVALID_RECORD', 'spaceId, operationId and a nonempty write set are required.');
  assertNoSecrets(command.result);
  if (command.intentHash !== undefined || command.operationType !== undefined) {
    if (!command.operationType || !command.intentHash || !/^[a-f0-9]{64}$/.test(command.intentHash)) throw new RepositoryError('INVALID_RECORD', 'A domain operation requires its type and SHA-256 intentHash.');
  }
  const addresses = new Set<string>();
  for (const write of command.writes) {
    validateWrite(write, command.spaceId, recovery !== null);
    if (!allowed.includes(write.store)) throw new RepositoryError('INVALID_RECORD', `Store ${write.store} is outside this mutation.`);
    const address = mutationRevisionKey(write.store, write.key);
    if (addresses.has(address)) throw new RepositoryError('INVALID_RECORD', `Duplicate write address ${address}.`);
    addresses.add(address);
    if (!Object.hasOwn(command.expectedRevisions, address)) throw new RepositoryError('INVALID_RECORD', `Missing expectedRevision for ${address}.`);
    const expected = command.expectedRevisions[address];
    if (expected !== null && (!Number.isSafeInteger(expected) || expected < 1)) throw new RepositoryError('INVALID_RECORD', `Invalid expectedRevision for ${address}.`);
  }
  const signature = await fingerprint(command, recovery);
  for (const check of command.checks ?? []) {
    if (String(check.store) === 'operations' || !allowed.includes(check.store) || !mutationStores.includes(check.store) || check.revision !== null && (!Number.isSafeInteger(check.revision) || check.revision < 1)) throw new RepositoryError('INVALID_RECORD', 'Invalid transactional revision check.');
    if (check.store === 'meta' ? check.key !== 'activeSpace' : check.store === 'spaces' ? check.key !== command.spaceId : (() => { try { const identity: unknown = JSON.parse(check.key); return !Array.isArray(identity) || identity.length !== 3 || identity[0] !== command.spaceId; } catch { return true; } })()) throw new RepositoryError('SPACE_MISMATCH', 'The revision check is outside this space.');
  }
  const stores = recovery ? [...mutationStores] : [...new Set<MutationStore>([...command.writes.map(write => write.store), ...(command.checks ?? []).map(check => check.store), 'spaces', 'operations', 'operationHistory'])];
  let transaction: IDBPTransaction<ShanjianDatabase, MutationStore[], 'readwrite'>;
  try { transaction = database.transaction(stores, 'readwrite'); }
  catch (cause) { throw repositoryError(cause, command.operationId); }
  // 立即观察 done，确保显式 abort 和原生 ConstraintError 都不会产生未处理 rejection。
  const completion = transaction.done.then(() => ({ ok: true as const }), error => ({ ok: false as const, error }));
  try {
    const receiptKey = operationKey(command.spaceId, command.operationId);
    const previous = await transaction.objectStore('operations').get(receiptKey);
    if (previous) {
      if (!isOperationReceipt(previous)) throw new RepositoryError('CORRUPT_DATA', 'The stored operation receipt is malformed.', command.operationId);
      if (previous.fingerprint !== signature) throw new RepositoryError('OPERATION_ID_REUSED', 'The operation ID was already used for a different command.', command.operationId);
      const finished = await completion;
      if (!finished.ok) throw finished.error;
      return { status: 'replayed', operationId: command.operationId, changes: previous.changes, result: command.result ?? null };
    }
    const archived = await transaction.objectStore('operationHistory').get(recordKey(command.spaceId, 'operationReceipt', command.operationId));
    if (archived) throw new RepositoryError('OPERATION_ID_REUSED', 'This ID is an archived recovery receipt. Start a new explicit action; archived receipts cannot execute or replay.', command.operationId);
    if (recovery) {
      const current = await readSnapshotTransaction(transaction, command.spaceId);
      if (canonicalJson(snapshotRevisions(current)) !== canonicalJson(recovery.expectedSnapshot)) throw new RepositoryError('REVISION_CONFLICT', 'The target space changed after recovery preview. Review again before restoring.');
      if (recovery.mode === 'new-space' && current.space) throw new RepositoryError('REVISION_CONFLICT', 'The new restore space already exists.');
    }
    const existingSpace = await transaction.objectStore('spaces').get(command.spaceId);
    if (!existingSpace && !command.writes.some(write => write.store === 'spaces' && write.key === command.spaceId)) {
      throw new RepositoryError('SPACE_MISMATCH', 'The local space does not exist.', command.spaceId);
    }
    const changes: MutationChange[] = [];
    for (const check of command.checks ?? []) {
      const current = await transaction.objectStore(check.store).get(check.key);
      if (current && !isRevisionedRecord(current)) throw new RepositoryError('CORRUPT_DATA', 'The checked record is malformed.', check.key);
      if ((current?.revision ?? null) !== check.revision) throw new RepositoryError('REVISION_CONFLICT', 'A dependency changed after preview. Review the difference again.', check.key);
    }
    let cleared = false;
    for (const write of command.writes) {
      if (recovery?.mode === 'overwrite' && !cleared && write.store !== 'backups') {
        // 备份已写入同一事务；仅清理目标空间的数据，失败会连同备份一起回滚。
        for (const name of ['records', 'attachments', 'operations', 'operationHistory'] as const) {
          const keys = await transaction.objectStore(name).index('by-space').getAllKeys(command.spaceId);
          for (const key of keys) await transaction.objectStore(name).delete(key);
        }
        cleared = true;
      }
      const store = transaction.objectStore(write.store);
      const current = await store.get(write.key);
      const expected = command.expectedRevisions[mutationRevisionKey(write.store, write.key)];
      if ((current?.revision ?? null) !== expected) throw new RepositoryError('REVISION_CONFLICT', `Expected revision ${expected}; current revision is ${current?.revision ?? 'missing'}. Refresh the object before retrying.`, write.record.id);
      if (current && (current.kind === 'recipeVersion' || current.kind === 'goalVersion' || current.kind === 'goalSnapshot' || current.kind === 'recoveryBackup' || write.store === 'operationHistory')) {
        throw new RepositoryError('IMMUTABLE_VERSION', 'Historical versions and goal snapshots cannot be overwritten. Create a new version.', current.id);
      }
      const revision = write.preserveRevision ? write.record.revision : (current?.revision ?? 0) + 1;
      if (revision < 1) throw new RepositoryError('INVALID_RECORD', 'A restored revision must be positive.', write.record.id);
      const next = { ...write.record, revision, updatedAt: write.preserveRevision ? write.record.updatedAt : new Date().toISOString() };
      if (write.store === 'spaces') await transaction.objectStore('spaces').put(next as Space, write.key);
      else if (write.store === 'attachments') await transaction.objectStore('attachments').put(next as AttachmentRecord, write.key);
      else if (write.store === 'backups') await transaction.objectStore('backups').put(next as RecoveryBackup, write.key);
      else if (write.store === 'operations') throw new RepositoryError('INVALID_RECORD', 'Only the internal receipt writer may write operations.', write.record.id);
      else if (write.store === 'operationHistory') await transaction.objectStore('operationHistory').put(next as OperationReceipt, write.key);
      else await transaction.objectStore(write.store).put(next, write.key);
      changes.push({ store: write.store, key: write.key, revision });
    }
    const receipt: OperationReceipt = { ...newRecord('operationReceipt', command.spaceId, command.operationId), revision: 1,
      fingerprint: signature, changes, result: command.result ?? null,
      ...(command.intentHash ? { intentHash: command.intentHash, operationType: command.operationType } : {}) };
    await transaction.objectStore('operations').put(receipt, receiptKey);
    const finished = await completion;
    if (!finished.ok) throw finished.error;
    return { status: 'applied', operationId: command.operationId, changes, result: command.result ?? null };
  } catch (error) {
    let cause = error;
    try { transaction.abort(); }
    catch (abortError) {
      // 浏览器已因请求失败终止事务时，abort 会抛 InvalidStateError；原始失败仍向上传递。
      if (!hasErrorName(abortError, 'InvalidStateError')) cause = new AggregateError([error, abortError], 'Mutation and abort both failed.');
    }
    await completion;
    throw repositoryError(cause, command.operationId);
  }
}

export async function runReadWrite<T extends JsonValue>(
  database: IDBPDatabase<ShanjianDatabase>, stores: readonly MutationStore[], operationId: string,
  work: (transaction: MutationTransaction) => MutationPlan<T>
): Promise<T> {
  const plan = work({ stores });
  await executeMutation(database, { ...plan, operationId }, stores);
  return plan.result;
}
