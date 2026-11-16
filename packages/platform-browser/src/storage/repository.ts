import type { IDBPDatabase } from 'idb';
import { contentHash, isProfile, isRevisionedRecord, isSpace } from '@shanjian/core/domain/types';
import type { JsonValue, Profile, RecordKind, RevisionedRecord, Space } from '@shanjian/core/domain/types';
import { operationKey, recordKey } from '@shanjian/core/domain/ids';
import { openShanjianDb } from './db';
import { RepositoryError, repositoryError } from '@shanjian/core/ports/errors';
import { createBroadcast } from './broadcast';
import type { ShanjianDatabase, MutationStore } from './schema';
import { assertNoSecrets, executeMutation, executeRecoveryMutation, isOperationReceipt, mutationRevisionKey } from './mutation';
import type { MutationCommand, MutationPlan, MutationReceipt, MutationTransaction, RecoveryCommit } from './mutation';
import { readSpaceSnapshot } from './snapshot';
import type { DomainOperation, Repository, RepositoryContext } from '@shanjian/core/ports/repository';

export type SaveReceipt<T extends JsonValue = JsonValue> = MutationReceipt<T>;
export class LocalRepository implements Repository {
  private connection: IDBPDatabase<ShanjianDatabase> | null = null;
  private opening: { generation: number; promise: Promise<IDBPDatabase<ShanjianDatabase>> } | null = null;
  private generation = 0;
  private problem: RepositoryError | null = null;
  private disposed = false;
  private notificationProblem: RepositoryError | null = null;
  private observerFailure: unknown = null;
  private readonly listeners = new Set<() => void>();
  private readonly problemListeners = new Set<(error: RepositoryError | null) => void>();
  private readonly channel: BroadcastChannel | null;
  readonly notificationsSupported: boolean;
  constructor(readonly databaseName = 'shanjian-local-v1') {
    try { this.channel = createBroadcast(() => this.notifyChange(null)); }
    catch (cause) {
      this.channel = null;
      this.notificationProblem = new RepositoryError('NOTIFICATION_FAILED', `Cross-tab notifications are unavailable: ${repositoryError(cause).message}`, null, cause);
    }
    this.notificationsSupported = this.channel !== null;
  }

  async connect(): Promise<void> {
    if (this.disposed) throw new RepositoryError('CONNECTION_CLOSED', 'This repository has been closed. Create a new connection.');
    if (this.connection && !this.problem) return;
    let attempt = this.opening;
    if (!attempt) {
      const generation = this.generation;
      attempt = { generation, promise: openShanjianDb(this.databaseName, error => {
        if (generation !== this.generation || this.disposed) return;
        this.problem = error;
        this.publishProblem();
      }) };
      this.opening = attempt;
    }
    try {
      const connection = await attempt.promise;
      if (this.disposed || attempt.generation !== this.generation) {
        connection.close();
        throw new RepositoryError('CONNECTION_CLOSED', 'This opening attempt was closed or superseded before it completed.');
      }
      this.connection = connection;
      if (this.opening === attempt) this.opening = null;
      this.problem = null;
      this.publishProblem();
    } catch (error) {
      if (this.opening === attempt) this.opening = null;
      throw repositoryError(error);
    }
  }
  async database(): Promise<IDBPDatabase<ShanjianDatabase>> {
    if (this.problem) throw this.problem;
    if (!this.connection) await this.connect();
    if (!this.connection) throw new RepositoryError('CONNECTION_CLOSED', 'The database has not opened.');
    return this.connection;
  }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  subscribeProblems(listener: (error: RepositoryError | null) => void): () => void {
    this.problemListeners.add(listener);
    this.publishProblem();
    return () => this.problemListeners.delete(listener);
  }
  get notificationIssue(): RepositoryError | null { return this.notificationProblem; }
  get lastProblemObserverFailure(): unknown { return this.observerFailure; }
  clearNotificationProblem(): void { this.notificationProblem = null; this.publishProblem(); }
  private publishProblem(): void {
    for (const listener of this.problemListeners) {
      try { listener(this.problem ?? this.notificationProblem); }
      catch (cause) {
        // 问题观察器自身损坏不能反转已提交结果；只记录固定诊断，不打印业务数据或凭据。
        this.observerFailure = cause;
        console.error('SHANJIAN_PROBLEM_OBSERVER_FAILED');
      }
    }
  }
  private notifyChange(committed: { spaceId: string; operationId: string } | null): void {
    if (this.disposed) return;
    const failures: unknown[] = [];
    for (const listener of this.listeners) {
      try { listener(); } catch (cause) { failures.push(cause); }
    }
    if (committed && this.channel) {
      try { this.channel.postMessage(committed); } catch (cause) { failures.push(cause); }
    }
    if (failures.length) {
      const detail = failures.map(cause => repositoryError(cause).message).join('; ');
      this.notificationProblem = new RepositoryError('NOTIFICATION_FAILED', `${committed ? 'The write is committed. ' : ''}Change notification failed: ${detail}. Refresh other tabs.`, committed?.operationId ?? null, new AggregateError(failures));
      this.publishProblem();
    } else if (this.notificationProblem && committed && this.channel) {
      this.notificationProblem = null; this.publishProblem();
    }
  }
  close(): void {
    this.disposed = true;
    this.generation += 1;
    this.problem = new RepositoryError('CONNECTION_CLOSED', 'This repository has been closed.');
    this.connection?.close(); this.connection = null; this.opening = null; this.channel?.close();
  }
  async reconnect(): Promise<void> {
    if (this.disposed) throw new RepositoryError('CONNECTION_CLOSED', 'This repository has been closed. Create a new connection.');
    this.generation += 1;
    this.connection?.close(); this.connection = null; this.opening = null; this.problem = null;
    await this.connect();
  }
  async executeMutation<T extends JsonValue>(command: MutationCommand<T>): Promise<MutationReceipt<T>> {
    const receipt = await this.withDatabase(database => executeMutation(database, command), command.operationId);
    this.notifyChange({ spaceId: command.spaceId, operationId: command.operationId });
    return receipt;
  }
  async runReadWrite<T extends JsonValue>(stores: readonly MutationStore[], operationId: string, work: (transaction: MutationTransaction) => MutationPlan<T>): Promise<T> {
    const plan = work({ stores });
    const receipt = await this.withDatabase(database => executeMutation(database, { ...plan, operationId }, stores), operationId);
    this.notifyChange({ spaceId: plan.spaceId, operationId: receipt.operationId });
    return plan.result;
  }
  async readSpaceSnapshot(spaceId: string) { return this.withDatabase(database => readSpaceSnapshot(database, spaceId), spaceId); }
  async performOperation<T extends JsonValue>(request: DomainOperation<T>) { return this.perform(request, command => this.executeMutation(command)); }
  async performRecoveryOperation<T extends JsonValue>(request: DomainOperation<T>, recovery: RecoveryCommit) {
    return this.perform(request, async command => {
      const receipt = await this.withDatabase(database => executeRecoveryMutation(database, command, recovery), command.operationId);
      this.notifyChange({ spaceId: command.spaceId, operationId: command.operationId }); return receipt;
    });
  }
  private async perform<T extends JsonValue>(request: DomainOperation<T>, commit: (command: MutationCommand<T>) => Promise<MutationReceipt<T>>): Promise<{ status: 'applied' | 'replayed'; result: T }> {
    if (!request.operationType.trim()) throw new RepositoryError('INVALID_RECORD', 'A versioned operation type is required.');
    assertNoSecrets(request.intent);
    const intentHash = await contentHash({ operationType: request.operationType, intent: request.intent });
    const replay = async (): Promise<{ status: 'replayed'; result: T } | null> => {
      const previous = await this.withDatabase(database => database.get('operations', operationKey(request.spaceId, request.operationId)), request.operationId);
      if (!previous) return null;
      if (!isOperationReceipt(previous)) throw new RepositoryError('CORRUPT_DATA', 'The domain operation receipt is malformed.', request.operationId);
      if (previous.operationType !== request.operationType || previous.intentHash !== intentHash) throw new RepositoryError('OPERATION_ID_REUSED', 'The operation ID belongs to another type or intent.', request.operationId);
      return { status: 'replayed', result: request.parseResult(previous.result) };
    };
    const previous = await replay();
    if (previous) { this.notifyChange({ spaceId: request.spaceId, operationId: request.operationId }); return previous; }
    const spaceBefore = await this.withDatabase(database => database.get('spaces', request.spaceId), request.spaceId);
    if (spaceBefore && !isSpace(spaceBefore)) throw new RepositoryError('CORRUPT_DATA', 'The operation space is malformed.', request.spaceId);
    const plan = await request.build();
    if (plan.spaceId !== request.spaceId) throw new RepositoryError('SPACE_MISMATCH', 'The builder returned another space.');
    assertNoSecrets(plan.result);
    const result = request.parseResult(plan.result);
    try {
      const receipt = await commit({ ...plan, checks: [...(plan.checks ?? []), { store: 'spaces', key: request.spaceId, revision: spaceBefore?.revision ?? null }], result, operationId: request.operationId, operationType: request.operationType, intentHash });
      return { status: receipt.status, result };
    } catch (cause) {
      // 并发构造可能生成不同内部 ID；只在已提交的业务意图完全一致时重放真实回执。
      if (cause instanceof RepositoryError && cause.code === 'OPERATION_ID_REUSED') {
        const committed = await replay();
        if (committed) { this.notifyChange({ spaceId: request.spaceId, operationId: request.operationId }); return committed; }
      }
      throw cause;
    }
  }
  private async withDatabase<T>(work: (database: IDBPDatabase<ShanjianDatabase>) => Promise<T>, objectId: string | null = null): Promise<T> {
    const generation = this.generation;
    try { return await work(await this.database()); }
    catch (cause) {
      const error = repositoryError(cause, objectId);
      if (error.code === 'CONNECTION_CLOSED' && generation === this.generation && !this.disposed) { this.problem = error; this.publishProblem(); }
      throw error;
    }
  }
  async getRecord(spaceId: string, kind: RecordKind, id: string): Promise<RevisionedRecord | null> {
    const value = await this.withDatabase(database => database.get('records', recordKey(spaceId, kind, id)), id);
    if (value !== undefined && !isRevisionedRecord(value)) throw new RepositoryError('CORRUPT_DATA', 'The stored record is malformed. Export data before attempting recovery.', id);
    return value ?? null;
  }
  async listRecords(spaceId: string, kind?: RecordKind): Promise<RevisionedRecord[]> {
    const values = await this.withDatabase(database => database.getAllFromIndex('records', 'by-space', spaceId), spaceId);
    if (!values.every(isRevisionedRecord)) throw new RepositoryError('CORRUPT_DATA', 'A stored record is malformed.');
    return values.filter(value => !kind || value.kind === kind);
  }
  async putRecord<T extends RevisionedRecord>(record: T, options: { expectedRevision: number | null; operationId: string }): Promise<SaveReceipt> {
    const key = recordKey(record.spaceId, record.kind, record.id);
    return this.executeMutation({ spaceId: record.spaceId, operationId: options.operationId,
      writes: [{ store: 'records', key, record }], expectedRevisions: { [mutationRevisionKey('records', key)]: options.expectedRevision } });
  }
  async listSpaces(): Promise<Space[]> {
    const spaces = await this.withDatabase(database => database.getAll('spaces'));
    if (!spaces.every(isSpace)) throw new RepositoryError('CORRUPT_DATA', 'A local space is malformed.');
    return spaces;
  }
  async activeSpace(): Promise<Space | null> {
    return (await this.activeContext()).space;
  }
  async activeContext(): Promise<{ space: Space | null; profile: Profile | null }> {
    return this.withDatabase(async database => {
      const transaction = database.transaction(['meta', 'spaces', 'records'], 'readonly');
      const completion = transaction.done.then(() => null, cause => repositoryError(cause));
      try {
        const active = await transaction.objectStore('meta').get('activeSpace');
        if (!active) { const failure = await completion; if (failure) throw failure; return { space: null, profile: null }; }
        if (!isRevisionedRecord(active) || active.kind !== 'activeSpace' || active.id !== 'activeSpace') throw new RepositoryError('CORRUPT_DATA', 'The activeSpace pointer is malformed.');
        const space = await transaction.objectStore('spaces').get(active.spaceId);
        if (!isSpace(space)) throw new RepositoryError('CORRUPT_DATA', 'The active space reference is missing.', active.spaceId);
        const profile = await transaction.objectStore('records').get(recordKey(space.id, 'profile', 'profile'));
        if (profile !== undefined && !isProfile(profile)) throw new RepositoryError('CORRUPT_DATA', 'The local profile is malformed.', 'profile');
        const failure = await completion;
        if (failure) throw failure;
        return { space, profile: profile ?? null };
      } catch (cause) { await completion; throw cause; }
    });
  }
  async profile(spaceId: string): Promise<Profile | null> {
    const value = await this.getRecord(spaceId, 'profile', 'profile');
    if (value === null) return null;
    if (!isProfile(value)) throw new RepositoryError('CORRUPT_DATA', 'The local profile is malformed.', value.id);
    return value;
  }
  async readContext(spaceId: string, references: readonly { kind: RecordKind; id: string }[]): Promise<RepositoryContext> {
    return this.withDatabase(async database => {
      const transaction = database.transaction(['meta', 'spaces', 'records'], 'readonly');
      const completion = transaction.done.then(() => null, cause => repositoryError(cause, spaceId));
      try {
        const [activeSpace, space, records] = await Promise.all([
          transaction.objectStore('meta').get('activeSpace'), transaction.objectStore('spaces').get(spaceId),
          Promise.all(references.map(reference => transaction.objectStore('records').get(recordKey(spaceId, reference.kind, reference.id))))
        ]);
        const failure = await completion; if (failure) throw failure;
        if (activeSpace && (!isRevisionedRecord(activeSpace) || activeSpace.kind !== 'activeSpace' || activeSpace.id !== 'activeSpace')
          || space && !isSpace(space) || records.some(record => record !== undefined && !isRevisionedRecord(record))) {
          throw new RepositoryError('CORRUPT_DATA', 'The context contains malformed space or record data.', spaceId);
        }
        return { activeSpace: activeSpace ?? null, space: space ?? null, records: records.map(record => record ?? null) };
      } catch (cause) { await completion; throw cause; }
    }, spaceId);
  }
}
