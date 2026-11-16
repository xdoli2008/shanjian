export type Locale = 'zh-CN' | 'en';
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export type QuantityState =
  | { kind: 'known-zero'; value: 0; unit: string }
  | { kind: 'known'; value: number; unit: string }
  | { kind: 'interval'; lower: number; upper: number; unit: string }
  | { kind: 'unknown-original'; original: string; unit: string }
  | { kind: 'not-recorded'; unit: string }
  | { kind: 'insufficient-data'; unit: string; missingReasons: string[] };
export type CommonQuantity = QuantityState;
export type DataCompleteness = 'complete' | 'partial' | 'unknown' | 'not-recorded';

export const recordKinds = [
  'space', 'activeSpace', 'profile', 'sourceMaterial', 'recipe', 'recipeVersion', 'recipeDraft',
  'goal', 'goalVersion', 'goalSnapshot', 'planRecord', 'planTemplate', 'shoppingCycle',
  'shoppingList', 'shoppingLine', 'shoppingExistingFact', 'shoppingBoughtFact',
  'shoppingManualFact', 'shoppingDeferredFact', 'cookingSession', 'cookingProgress',
  'cookingBatch', 'mealRecord', 'mealRevisionAudit', 'mealRevokeAudit', 'aiConfigPublic',
  'aiTask', 'aiDraft', 'sourceManifest', 'rulePack', 'moduleState', 'attachment',
  'operationReceipt', 'recoveryBackup'
] as const;
export type RecordKind = typeof recordKinds[number];

export interface RevisionedRecord {
  id: string;
  spaceId: string;
  kind: RecordKind;
  revision: number;
  createdAt: string;
  updatedAt: string;
}
export interface Space extends RevisionedRecord {
  kind: 'space';
  recoveryEpoch?: string;
  name: string;
  example: boolean;
}
export interface Profile extends RevisionedRecord {
  kind: 'profile';
  name: string;
  timezone: string;
  currency: string;
  householdServings: number;
  defaultMassUnit: 'g' | 'kg';
  defaultVolumeUnit: 'ml' | 'l';
  preferences: string[];
  exclusions: string[];
  equipment: string[];
}
export interface ActiveSpace extends RevisionedRecord { kind: 'activeSpace' }
export interface EntityRef { kind: RecordKind; id: string }
export interface ImmutableRecipeVersionRef { recipeId: string; versionId: string; contentHash: string }

// 这些基础接口只约束事实身份；各业务模块补充自己的字段与校验。
export interface PlanRecord extends RevisionedRecord { kind: 'planRecord'; date: string }
export interface CookBatch extends RevisionedRecord { kind: 'cookingBatch' }
export interface MealRecord extends RevisionedRecord {
  kind: 'mealRecord';
  date: string;
  status: 'confirmed' | 'revoked';
  revokedAt: string | null;
}
export type ValidEvent = MealRecord & { status: 'confirmed'; revokedAt: null };
export function isValidEvent(record: MealRecord): record is ValidEvent {
  return record.status === 'confirmed' && record.revokedAt === null;
}
export interface AttachmentRef { id: string; name: string; mime: string; size: number; sha256: string }
export interface AttachmentRecord extends RevisionedRecord, AttachmentRef { kind: 'attachment'; blob: Blob }
export interface RecoveryBackup extends RevisionedRecord { kind: 'recoveryBackup'; blob: Blob }

export interface AiDraftHandoff {
  schemaVersion: 1;
  target: 'recipe' | 'plan' | 'meal';
  allowedFields: string[];
  payload: { [key: string]: JsonValue };
  sourceDraftId: string;
  sourceRefs: string[];
  reviewStatus: 'awaitingOwner';
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function isRecordKind(value: unknown): value is RecordKind {
  return typeof value === 'string' && recordKinds.some(kind => kind === value);
}
export function isRevisionedRecord(value: unknown): value is RevisionedRecord {
  return isObject(value) && typeof value.id === 'string' && value.id.length > 0
    && typeof value.spaceId === 'string' && value.spaceId.length > 0 && isRecordKind(value.kind)
    && Number.isSafeInteger(value.revision) && Number(value.revision) >= 0
    && typeof value.createdAt === 'string' && typeof value.updatedAt === 'string';
}
export function isSpace(value: unknown): value is Space {
  return isRevisionedRecord(value) && value.kind === 'space' && isObject(value)
    && typeof value.name === 'string' && typeof value.example === 'boolean';
}
export function isProfile(value: unknown): value is Profile {
  if (!isRevisionedRecord(value) || value.kind !== 'profile' || !isObject(value)) return false;
  const stringList = (input: unknown): input is string[] => Array.isArray(input) && input.every(item => typeof item === 'string');
  return typeof value.name === 'string' && typeof value.timezone === 'string'
    && typeof value.currency === 'string' && typeof value.householdServings === 'number'
    && Number.isFinite(value.householdServings) && value.householdServings > 0
    && (value.defaultMassUnit === 'g' || value.defaultMassUnit === 'kg')
    && (value.defaultVolumeUnit === 'ml' || value.defaultVolumeUnit === 'l')
    && stringList(value.preferences) && stringList(value.exclusions) && stringList(value.equipment);
}
export function canonicalJson(value: unknown): string {
  const sort = (input: unknown): JsonValue => {
    if (input === null || typeof input === 'string' || typeof input === 'boolean') return input;
    if (typeof input === 'number' && Number.isFinite(input)) return input;
    if (Array.isArray(input)) return input.map(sort);
    if (isObject(input) && Object.getPrototypeOf(input) === Object.prototype) {
      return Object.fromEntries(Object.keys(input).sort().map(key => [key, sort(input[key])]));
    }
    throw new Error('NON_SERIALIZABLE_VALUE');
  };
  return JSON.stringify(sort(value));
}
export async function sha256(bytes: BufferSource): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
export async function contentHash(value: unknown): Promise<string> {
  return sha256(new TextEncoder().encode(canonicalJson(value)));
}
