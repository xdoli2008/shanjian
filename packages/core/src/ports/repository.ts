import type { JsonValue, Profile, RecordKind, RevisionedRecord, Space } from '../domain/types';
import type { RepositoryError } from './errors';
import type { MutationCommand, MutationPlan, MutationReceipt, MutationStore, MutationTransaction, RecoveryCommit } from './mutation';
import type { SpaceSnapshot } from './snapshot';

export interface DomainOperation<T extends JsonValue> {
  operationType: string;
  intent: unknown;
  spaceId: string;
  operationId: string;
  build: () => Promise<MutationPlan<T>>;
  parseResult: (value: JsonValue) => T;
}
export interface RepositoryContext {
  activeSpace: RevisionedRecord | null;
  space: Space | null;
  records: (RevisionedRecord | null)[];
}
export type OperationResult<T> = { status: 'applied' | 'replayed'; result: T };

// 平台实现须保留一致读取、原子提交、CAS、幂等回执和恢复前备份；不能降级为逐条 CRUD。
export interface Repository {
  readonly notificationsSupported: boolean;
  connect(): Promise<void>;
  reconnect(): Promise<void>;
  close(): void;
  subscribe(listener: () => void): () => void;
  subscribeProblems(listener: (error: RepositoryError | null) => void): () => void;
  clearNotificationProblem(): void;
  getRecord(spaceId: string, kind: RecordKind, id: string): Promise<RevisionedRecord | null>;
  listRecords(spaceId: string, kind?: RecordKind): Promise<RevisionedRecord[]>;
  putRecord<T extends RevisionedRecord>(record: T, options: { expectedRevision: number | null; operationId: string }): Promise<MutationReceipt>;
  listSpaces(): Promise<Space[]>;
  activeSpace(): Promise<Space | null>;
  activeContext(): Promise<{ space: Space | null; profile: Profile | null }>;
  profile(spaceId: string): Promise<Profile | null>;
  // activeSpace、目标空间及所选记录必须来自同一个只读快照；返回顺序与 references 一致。
  readContext(spaceId: string, references: readonly { kind: RecordKind; id: string }[]): Promise<RepositoryContext>;
  readSpaceSnapshot(spaceId: string): Promise<SpaceSnapshot>;
  executeMutation<T extends JsonValue>(command: MutationCommand<T>): Promise<MutationReceipt<T>>;
  runReadWrite<T extends JsonValue>(stores: readonly MutationStore[], operationId: string, work: (transaction: MutationTransaction) => MutationPlan<T>): Promise<T>;
  performOperation<T extends JsonValue>(request: DomainOperation<T>): Promise<OperationResult<T>>;
  performRecoveryOperation<T extends JsonValue>(request: DomainOperation<T>, recovery: RecoveryCommit): Promise<OperationResult<T>>;
}
