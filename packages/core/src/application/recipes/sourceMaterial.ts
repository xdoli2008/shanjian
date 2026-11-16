import type { RecipeContent } from '../../domain/recipe';
import type { RevisionedRecord } from '../../domain/types';
import { contentHash, isObject, isRevisionedRecord } from '../../domain/types';
import { RepositoryError } from '../../ports/errors';

export interface SourceMaterial extends RevisionedRecord {
  kind: 'sourceMaterial';
  sourceKind: 'link' | 'text' | 'manual';
  rawText: string;
  url: string | null;
  canonicalUrl?: string;
  author: string;
  contentFingerprint: string;
  status: 'pending-review' | 'confirmed' | 'failed';
  parentSourceId: string | null;
  latestCaptureId: string | null;
  draftIds: string[];
  diagnostics: string[];
}
export interface RecipeDraft extends RevisionedRecord {
  kind: 'recipeDraft';
  content: RecipeContent;
  sourceId: string;
  diagnostics: string[];
  status: 'awaitingReview' | 'confirmed';
  confirmedRecipeId: string | null;
  confirmedVersionId: string | null;
}
export interface SourceInput { kind: 'link' | 'text' | 'manual'; url?: string; rawText: string; author?: string; updateSourceId?: string }
export interface SourceFingerprintInput { kind: SourceInput['kind']; url: string | null; rawText: string; author: string }
export const fingerprintSource = (input: SourceFingerprintInput): Promise<string> => contentHash(input);
export function matchesSource(source: SourceMaterial, fingerprint: string, input: SourceFingerprintInput): boolean {
  if (source.contentFingerprint === fingerprint) return true;
  // 兼容旧手动 fingerprint 算法；保留原 ID，不迁移或合并已保存材料。
  return source.sourceKind === input.kind && source.rawText === input.rawText && source.author === input.author
    && (source.url ? normalizeSourceUrl(source.url) : null) === input.url;
}
export type SourceCaptureResult = { outcome: 'created' | 'duplicate' | 'updated'; sourceId: string; draftIds: string[] };
export class DuplicateSourceError extends Error {
  readonly code = 'DUPLICATE_SOURCE';
  constructor(readonly sourceId: string, cause?: unknown) { super('This source is already collected. Open it or explicitly save a material update.', { cause }); this.name = 'DuplicateSourceError'; }
}
const stringList = (value: unknown) => Array.isArray(value) && value.every(item => typeof item === 'string');
export function isSourceMaterial(value: unknown): value is SourceMaterial {
  return isRevisionedRecord(value) && value.kind === 'sourceMaterial' && isObject(value)
    && typeof value.sourceKind === 'string' && ['link', 'text', 'manual'].includes(value.sourceKind) && typeof value.rawText === 'string'
    && (value.url === null || typeof value.url === 'string') && typeof value.author === 'string'
    && typeof value.contentFingerprint === 'string' && typeof value.status === 'string' && ['pending-review', 'confirmed', 'failed'].includes(value.status)
    && (value.parentSourceId === null || typeof value.parentSourceId === 'string')
    && (value.latestCaptureId === null || typeof value.latestCaptureId === 'string')
    && stringList(value.draftIds) && stringList(value.diagnostics)
    && (value.canonicalUrl === undefined || typeof value.canonicalUrl === 'string');
}
export function normalizeSourceUrl(input: string): string {
  let url: URL;
  try { url = new URL(input); } catch (cause) { throw new RepositoryError('INVALID_RECORD', 'INVALID_SOURCE_URL: use a complete http or https URL.', null, cause); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new RepositoryError('INVALID_RECORD', 'INVALID_SOURCE_URL: credentials and executable URL schemes are not allowed.');
  return url.href;
}
