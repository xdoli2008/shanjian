export type RepositoryErrorCode = 'REVISION_CONFLICT' | 'OPERATION_ID_REUSED' | 'INVALID_RECORD'
  | 'IMMUTABLE_VERSION' | 'SPACE_MISMATCH' | 'QUOTA_EXCEEDED' | 'STORAGE_BLOCKED'
  | 'VERSION_UNSUPPORTED' | 'CONNECTION_CLOSED' | 'STORAGE_FAILED' | 'CORRUPT_DATA' | 'NOTIFICATION_FAILED';

export class RepositoryError extends Error {
  readonly status: 'conflict' | 'failed';
  constructor(readonly code: RepositoryErrorCode, message: string, readonly objectId: string | null = null, cause?: unknown) {
    super(message, { cause });
    this.name = 'RepositoryError';
    this.status = code === 'REVISION_CONFLICT' || code === 'OPERATION_ID_REUSED' ? 'conflict' : 'failed';
  }
}
export function hasErrorName(error: unknown, name: string): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === name;
}
export function repositoryError(error: unknown, objectId: string | null = null): RepositoryError {
  if (error instanceof RepositoryError) return error;
  // DOMException 可能来自另一个 realm，不能靠 instanceof Error 识别其原因。
  const name = typeof error === 'object' && error !== null && 'name' in error && typeof error.name === 'string' ? error.name : '';
  const reason = typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string' ? error.message : String(error);
  const code = name === 'QuotaExceededError' ? 'QUOTA_EXCEEDED'
    : name === 'VersionError' ? 'VERSION_UNSUPPORTED'
    : name === 'InvalidStateError' || name === 'TransactionInactiveError' ? 'CONNECTION_CLOSED' : 'STORAGE_FAILED';
  return new RepositoryError(code, `${name || 'StorageError'}: ${reason}`, objectId, error);
}
