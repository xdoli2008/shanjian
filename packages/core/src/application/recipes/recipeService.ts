import { newId, newRecord, recordKey } from '../../domain/ids';
import { canonicalJson, isObject, isRevisionedRecord } from '../../domain/types';
import type { AiDraftHandoff, JsonValue, RevisionedRecord } from '../../domain/types';
import { isQuantity } from '../../domain/quantity';
import { hashRecipeContent } from '../../domain/recipe';
import type { Ingredient, Recipe, RecipeContent, RecipeVersion } from '../../domain/recipe';
import { emptyRecipeContent, plainTextSourceAdapter } from '../sources/textSource';
import type { TextSourceAdapter } from '../sources/textSource';
import type { Repository } from '@shanjian/core/ports/repository';
import { hasErrorName, RepositoryError } from '../../ports/errors';
import { mutationRevisionKey } from '@shanjian/core/ports/mutation';
import type { MutationCheck, MutationWrite } from '@shanjian/core/ports/mutation';
import { DuplicateSourceError, fingerprintSource, isSourceMaterial, matchesSource, normalizeSourceUrl } from './sourceMaterial';
import type { RecipeDraft, SourceCaptureResult, SourceInput, SourceMaterial } from './sourceMaterial';

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
export const recipeContentKeys = ['name', 'servings', 'minutes', 'ingredients', 'steps', 'tags', 'equipment', 'note', 'sourceIds', 'attachments'] as const;
export function isIngredient(value: unknown): value is Ingredient {
  return isObject(value) && typeof value.id === 'string' && typeof value.name === 'string' && isQuantity(value.quantity)
    && ['raw', 'cooked', 'dry', 'unspecified'].some(state => value.state === state)
    && isObject(value.nutrition) && Object.values(value.nutrition).every(isQuantity);
}
export function isRecipeContent(value: unknown): value is RecipeContent {
  return isObject(value) && typeof value.name === 'string' && isQuantity(value.servings)
    && (value.minutes === null || (typeof value.minutes === 'number' && Number.isFinite(value.minutes) && value.minutes >= 0))
    && Array.isArray(value.ingredients) && value.ingredients.every(isIngredient) && strings(value.steps)
    && strings(value.tags) && strings(value.equipment) && typeof value.note === 'string' && strings(value.sourceIds)
    && Array.isArray(value.attachments) && value.attachments.every(attachment => isObject(attachment)
      && typeof attachment.id === 'string' && typeof attachment.name === 'string' && typeof attachment.mime === 'string'
      && typeof attachment.size === 'number' && attachment.size >= 0 && typeof attachment.sha256 === 'string');
}
export function isRecipe(value: unknown): value is Recipe {
  return isRevisionedRecord(value) && value.kind === 'recipe' && isObject(value) && typeof value.name === 'string'
    && typeof value.currentVersionId === 'string' && typeof value.archived === 'boolean' && typeof value.favorite === 'boolean';
}
export function isRecipeVersion(value: unknown): value is RecipeVersion {
  return isRevisionedRecord(value) && value.kind === 'recipeVersion' && isRecipeContent(value) && isObject(value)
    && typeof value.recipeId === 'string' && typeof value.contentHash === 'string' && /^[a-f0-9]{64}$/.test(value.contentHash)
    && (value.basedOnVersionId === null || typeof value.basedOnVersionId === 'string')
    && Number.isSafeInteger(value.sequence) && Number(value.sequence) > 0
    && (value.versionKind === 'original' || value.versionKind === 'personal') && typeof value.label === 'string' && typeof value.changeReason === 'string';
}
export function isRecipeDraft(value: unknown): value is RecipeDraft {
  return isRevisionedRecord(value) && value.kind === 'recipeDraft' && isObject(value) && isRecipeContent(value.content)
    && typeof value.sourceId === 'string' && strings(value.diagnostics) && (value.status === 'awaitingReview' || value.status === 'confirmed')
    && (value.confirmedRecipeId === null || typeof value.confirmedRecipeId === 'string')
    && (value.confirmedVersionId === null || typeof value.confirmedVersionId === 'string');
}
export function validateRecipeContent(content: RecipeContent, confirm = false): void {
  if (!isRecipeContent(content)) throw new RepositoryError('INVALID_RECORD', 'INVALID_RECIPE_CONTENT: check quantities, units, ingredients and steps.');
  if (content.servings.kind === 'known-zero' || (content.servings.kind === 'interval' && content.servings.lower <= 0)) throw new RepositoryError('INVALID_RECORD', 'BASE_SERVINGS_MUST_BE_POSITIVE');
  if (content.ingredients.some(item => !item.name.trim())) throw new RepositoryError('INVALID_RECORD', 'INGREDIENT_NAME_REQUIRED');
  if (new Set(content.ingredients.map(item => item.id)).size !== content.ingredients.length) throw new RepositoryError('INVALID_RECORD', 'DUPLICATE_INGREDIENT_ID');
  if (confirm && !content.name.trim()) throw new RepositoryError('INVALID_RECORD', 'RECIPE_NAME_REQUIRED');
}
export function recipeContent(version: RecipeContent): RecipeContent {
  return { name: version.name, servings: structuredClone(version.servings), minutes: version.minutes,
    ingredients: structuredClone(version.ingredients), steps: [...version.steps], tags: [...version.tags], equipment: [...version.equipment],
    note: version.note, sourceIds: [...version.sourceIds], attachments: structuredClone(version.attachments) };
}
export function applyRecipeHandoff(content: RecipeContent, handoff: AiDraftHandoff): RecipeContent {
  if (handoff.schemaVersion !== 1 || handoff.target !== 'recipe' || handoff.reviewStatus !== 'awaitingOwner') throw new RepositoryError('INVALID_RECORD', 'INVALID_RECIPE_HANDOFF');
  for (const key of Object.keys(handoff.payload)) {
    if (!recipeContentKeys.some(allowed => allowed === key) || !handoff.allowedFields.includes(key)) throw new RepositoryError('INVALID_RECORD', `AI_FIELD_NOT_ALLOWED: ${key}`);
  }
  const merged: unknown = { ...content, ...handoff.payload };
  if (!isRecipeContent(merged)) throw new RepositoryError('INVALID_RECORD', 'AI_RECIPE_REQUIRES_REVIEW: malformed quantities or fields.');
  return merged;
}
export interface RecipeCatalog { recipes: Recipe[]; versions: RecipeVersion[]; sources: SourceMaterial[]; drafts: RecipeDraft[] }
export type VersionResult = { recipeId: string; versionId: string };
export type RecipePatch = Partial<RecipeContent> & { label?: string; changeReason?: string; makeDefault?: boolean };
const parseVersionResult = (value: JsonValue): VersionResult => {
  if (!isObject(value) || typeof value.recipeId !== 'string' || typeof value.versionId !== 'string') throw new RepositoryError('CORRUPT_DATA', 'INVALID_VERSION_RECEIPT');
  return { recipeId: value.recipeId, versionId: value.versionId };
};
const parseCaptureResult = (value: JsonValue): SourceCaptureResult => {
  if (!isObject(value) || !['created', 'updated', 'duplicate'].some(outcome => outcome === value.outcome)
    || typeof value.sourceId !== 'string' || !strings(value.draftIds)) throw new RepositoryError('CORRUPT_DATA', 'INVALID_SOURCE_RECEIPT');
  return { outcome: value.outcome as SourceCaptureResult['outcome'], sourceId: value.sourceId, draftIds: value.draftIds };
};
const parseIdResult = (value: JsonValue): { id: string } => {
  if (!isObject(value) || typeof value.id !== 'string') throw new RepositoryError('CORRUPT_DATA', 'INVALID_RECORD_RECEIPT');
  return { id: value.id };
};
const asWrites = (records: RevisionedRecord[]): MutationWrite[] => records.map(record => ({ store: 'records', key: recordKey(record.spaceId, record.kind, record.id), record }));
const expectations = (writes: MutationWrite[], revisions: (number | null)[]) => Object.fromEntries(writes.map((write, index) => [mutationRevisionKey(write.store, write.key), revisions[index]]));

export class RecipeService {
  constructor(readonly repository: Repository, readonly spaceId: string, readonly adapter: TextSourceAdapter = plainTextSourceAdapter) {}
  async catalog(): Promise<RecipeCatalog> {
    const records = await this.repository.listRecords(this.spaceId);
    const collect = <T extends RevisionedRecord>(kind: T['kind'], guard: (value: unknown) => value is T): T[] => records.filter(record => record.kind === kind).map(record => {
      if (!guard(record)) throw new RepositoryError('CORRUPT_DATA', `Malformed ${kind}.`, record.id);
      return record;
    });
    const catalog = { recipes: collect('recipe', isRecipe), versions: collect('recipeVersion', isRecipeVersion),
      sources: collect('sourceMaterial', isSourceMaterial), drafts: collect('recipeDraft', isRecipeDraft) };
    const owners = new Set(catalog.recipes.map(recipe => recipe.id)); const versions = new Map(catalog.versions.map(version => [version.id, version]));
    for (const recipe of catalog.recipes) if (versions.get(recipe.currentVersionId)?.recipeId !== recipe.id) throw new RepositoryError('CORRUPT_DATA', 'The default recipe version is missing.', recipe.id);
    for (const version of catalog.versions) if (!owners.has(version.recipeId)) throw new RepositoryError('CORRUPT_DATA', `CORRUPT_DATA: RecipeVersion ${version.id} is missing owner ${version.recipeId}. Export data and review recovery references.`, version.id);
    return catalog;
  }
  async getVersion(versionId: string): Promise<RecipeVersion> {
    const value = await this.repository.getRecord(this.spaceId, 'recipeVersion', versionId);
    if (!isRecipeVersion(value)) throw new RepositoryError('CORRUPT_DATA', 'RECIPE_VERSION_NOT_AVAILABLE', versionId);
    const owner = await this.repository.getRecord(this.spaceId, 'recipe', value.recipeId);
    if (!isRecipe(owner)) throw new RepositoryError('CORRUPT_DATA', `CORRUPT_DATA: RecipeVersion ${value.id} is missing owner ${value.recipeId}. Export data and review recovery references.`, value.id);
    return value;
  }
  async getDraft(draftId: string): Promise<RecipeDraft> {
    const value = await this.repository.getRecord(this.spaceId, 'recipeDraft', draftId);
    if (!isRecipeDraft(value)) throw new RepositoryError('CORRUPT_DATA', 'RECIPE_DRAFT_NOT_AVAILABLE', draftId);
    return value;
  }
  async saveSourceMaterial(input: SourceInput, operationId: string): Promise<SourceCaptureResult> {
    if (!['link', 'text', 'manual'].includes(input.kind) || typeof input.rawText !== 'string') throw new RepositoryError('INVALID_RECORD', 'INVALID_SOURCE_INPUT');
    const url = input.kind === 'link' ? normalizeSourceUrl(input.url ?? '') : null;
    if (input.kind === 'text' && !input.rawText.trim()) throw new RepositoryError('INVALID_RECORD', 'SOURCE_TEXT_REQUIRED');
    const intent = { kind: input.kind, url: input.url ?? null, rawText: input.rawText, author: input.author ?? '', updateSourceId: input.updateSourceId ?? null };
    const fingerprintInput = { kind: input.kind, url, rawText: input.rawText, author: input.author ?? '' }; const fingerprint = await fingerprintSource(fingerprintInput);
    const sourceId = input.kind === 'manual' && !input.rawText.trim() ? newId() : `source:${fingerprint}`;
    try {
      const receipt = await this.repository.performOperation<SourceCaptureResult>({ operationType: 'source.capture@1', intent, spaceId: this.spaceId, operationId, parseResult: parseCaptureResult,
        build: async () => {
          const records = await this.repository.listRecords(this.spaceId);
          const module = records.find(record => record.kind === 'moduleState' && record.id === this.adapter.manifest.stableId);
          if (module && (!isObject(module) || typeof module.enabled !== 'boolean')) throw new RepositoryError('CORRUPT_DATA', 'INVALID_SOURCE_MODULE_STATE', module.id);
          if (this.adapter.manifest.status === 'disabled' || (module && isObject(module) && module.enabled === false)) throw new RepositoryError('INVALID_RECORD', 'SOURCE_MODULE_DISABLED', this.adapter.manifest.stableId);
          const sources = records.filter(record => record.kind === 'sourceMaterial').map(record => {
            if (!isSourceMaterial(record)) throw new RepositoryError('CORRUPT_DATA', 'INVALID_SOURCE_MATERIAL', record.id);
            return record;
          });
          const parent = input.updateSourceId ? sources.find(source => source.id === input.updateSourceId) : null;
          if (input.updateSourceId && (!parent || parent.parentSourceId !== null || (url && parent.canonicalUrl !== url))) throw new RepositoryError('INVALID_RECORD', 'SOURCE_UPDATE_TARGET_MISMATCH', input.updateSourceId);
          const duplicate = sources.find(source => matchesSource(source, fingerprint, fingerprintInput) && (input.kind !== 'manual' || input.rawText.trim()))
            ?? (!parent && url ? sources.find(source => source.canonicalUrl === url) : undefined);
          if (duplicate) throw new DuplicateSourceError(duplicate.parentSourceId ?? duplicate.id);
          let parsed;
          let parseFailure: string | null = null;
          try { parsed = this.adapter.parse(input.rawText, sourceId); }
          catch (cause) {
            parseFailure = cause instanceof Error ? cause.message : String(cause);
            parsed = [{ content: { ...emptyRecipeContent(), sourceIds: [sourceId] }, diagnostics: [`parse-failed:${parseFailure}`] }];
          }
          const drafts: RecipeDraft[] = parsed.map(item => ({ ...newRecord('recipeDraft', this.spaceId), content: item.content, sourceId,
            diagnostics: item.diagnostics, status: 'awaitingReview', confirmedRecipeId: null, confirmedVersionId: null }));
          const diagnostics = [...new Set(drafts.flatMap(draft => draft.diagnostics))];
          const source: SourceMaterial = { ...newRecord('sourceMaterial', this.spaceId, sourceId), sourceKind: input.kind,
            rawText: input.rawText, url: input.kind === 'link' ? input.url ?? null : null, ...(url && !parent ? { canonicalUrl: url } : {}), author: input.author ?? '', contentFingerprint: fingerprint,
            status: parseFailure || (input.kind === 'text' && drafts.every(draft => !draft.content.ingredients.length && !draft.content.steps.length)) ? 'failed' : 'pending-review',
            parentSourceId: parent?.id ?? null, latestCaptureId: null, draftIds: drafts.map(draft => draft.id), diagnostics };
          const writes = asWrites([source, ...drafts, ...(parent ? [{ ...parent, latestCaptureId: source.id }] : [])]);
          return { spaceId: this.spaceId, writes, expectedRevisions: expectations(writes, [null, ...drafts.map(() => null), ...(parent ? [parent.revision] : [])]),
            result: { outcome: parent ? 'updated' : 'created', sourceId, draftIds: source.draftIds } };
        }
      });
      return receipt.result;
    } catch (cause) {
      if (cause instanceof RepositoryError && cause.code === 'REVISION_CONFLICT') {
        const winner = await this.repository.getRecord(this.spaceId, 'sourceMaterial', sourceId);
        if (isSourceMaterial(winner) && matchesSource(winner, fingerprint, fingerprintInput)) throw new DuplicateSourceError(winner.parentSourceId ?? winner.id, cause);
      }
      if (url && cause instanceof RepositoryError && hasErrorName(cause.cause, 'ConstraintError')) {
        const duplicate = (await this.catalog()).sources.find(source => source.canonicalUrl === url);
        if (duplicate) throw new DuplicateSourceError(duplicate.id, cause);
      }
      throw cause;
    }
  }
  async createManualDraft(content: RecipeContent, operationId: string): Promise<{ id: string }> {
    validateRecipeContent(content);
    const rawText = canonicalJson(content); const fingerprintInput = { kind: 'manual' as const, url: null, rawText, author: '' }; const fingerprint = await fingerprintSource(fingerprintInput); const sourceId = `source:${fingerprint}`;
    try {
      const receipt = await this.repository.performOperation({ operationType: 'recipe.manual-draft@1', intent: content, spaceId: this.spaceId, operationId, parseResult: parseIdResult,
      build: async () => {
        const sources = await this.repository.listRecords(this.spaceId, 'sourceMaterial');
        const duplicate = sources.find(source => { if (!isSourceMaterial(source)) throw new RepositoryError('CORRUPT_DATA', 'INVALID_SOURCE_MATERIAL', source.id); return matchesSource(source, fingerprint, fingerprintInput); });
        if (duplicate) throw new DuplicateSourceError(duplicate.id);
        const id = newId();
        const source: SourceMaterial = { ...newRecord('sourceMaterial', this.spaceId, sourceId), sourceKind: 'manual', rawText, url: null, author: '',
          contentFingerprint: fingerprint, status: 'pending-review', parentSourceId: null, latestCaptureId: null, draftIds: [id], diagnostics: [] };
        const draft: RecipeDraft = { ...newRecord('recipeDraft', this.spaceId, id), content: { ...structuredClone(content), sourceIds: [...new Set([...content.sourceIds, sourceId])] },
          sourceId, diagnostics: [], status: 'awaitingReview', confirmedRecipeId: null, confirmedVersionId: null };
        const writes = asWrites([source, draft]);
        return { spaceId: this.spaceId, writes, expectedRevisions: expectations(writes, [null, null]), result: { id } };
      }
    });
      return receipt.result;
    } catch (cause) {
      if (cause instanceof RepositoryError && cause.code === 'REVISION_CONFLICT') {
        const winner = await this.repository.getRecord(this.spaceId, 'sourceMaterial', sourceId);
        if (isSourceMaterial(winner) && matchesSource(winner, fingerprint, fingerprintInput)) throw new DuplicateSourceError(winner.id, cause);
      }
      throw cause;
    }
  }
  async saveDraft(draftId: string, content: RecipeContent, expectedRevision: number, operationId: string): Promise<{ id: string }> {
    validateRecipeContent(content);
    const receipt = await this.repository.performOperation({ operationType: 'recipe.save-draft@1', intent: { draftId, content, expectedRevision }, spaceId: this.spaceId, operationId, parseResult: parseIdResult,
      build: async () => {
        const draft = await this.getDraft(draftId);
        if (draft.status !== 'awaitingReview') throw new RepositoryError('IMMUTABLE_VERSION', 'A confirmed draft cannot be edited. Create a personal version.', draftId);
        const updated: RecipeDraft = { ...draft, content };
        const writes = asWrites([updated]);
        return { spaceId: this.spaceId, writes, expectedRevisions: expectations(writes, [expectedRevision]), result: { id: draftId } };
      }
    });
    return receipt.result;
  }
  async confirmRecipeDraft(draftId: string, operationId: string, handoff?: AiDraftHandoff, options: { content?: RecipeContent; expectedRevision?: number; targetRecipeId?: string; label?: string; changeReason?: string; makeDefault?: boolean } = {}): Promise<VersionResult> {
    const intent = { draftId, handoff: handoff ?? null, content: options.content ?? null, expectedRevision: options.expectedRevision ?? null,
      targetRecipeId: options.targetRecipeId ?? null, label: options.label ?? '', changeReason: options.changeReason ?? '', makeDefault: options.makeDefault ?? false };
    const receipt = await this.repository.performOperation({ operationType: 'recipe.confirm-draft@1', intent, spaceId: this.spaceId, operationId, parseResult: parseVersionResult,
      build: async () => {
        const catalog = await this.catalog(); const draft = catalog.drafts.find(item => item.id === draftId);
        if (!draft) throw new RepositoryError('INVALID_RECORD', 'RECIPE_DRAFT_NOT_AVAILABLE', draftId);
        if (draft.status === 'confirmed') throw new RepositoryError('INVALID_RECORD', `DRAFT_ALREADY_CONFIRMED:${draft.confirmedVersionId}`, draftId);
        const content = handoff ? applyRecipeHandoff(options.content ?? draft.content, handoff) : recipeContent(options.content ?? draft.content);
        validateRecipeContent(content, true);
        if (content.sourceIds.some(id => !catalog.sources.some(source => source.id === id))) throw new RepositoryError('INVALID_RECORD', 'RECIPE_SOURCE_REFERENCE_MISSING', draftId);
        const source = catalog.sources.find(item => item.id === draft.sourceId);
        if (!source) throw new RepositoryError('CORRUPT_DATA', 'SOURCE_MATERIAL_MISSING', draft.sourceId);
        const existing = options.targetRecipeId ? catalog.recipes.find(item => item.id === options.targetRecipeId) : null;
        if (options.targetRecipeId && !existing) throw new RepositoryError('INVALID_RECORD', 'TARGET_RECIPE_NOT_AVAILABLE', options.targetRecipeId);
        const recipeId = existing?.id ?? newId(); const versionId = newId();
        const version: RecipeVersion = { ...newRecord('recipeVersion', this.spaceId, versionId), ...content, recipeId,
          basedOnVersionId: existing?.currentVersionId ?? null, contentHash: await hashRecipeContent(content), sequence: catalog.versions.filter(item => item.recipeId === recipeId).length + 1,
          versionKind: existing ? 'personal' : 'original', label: options.label ?? '', changeReason: options.changeReason ?? '' };
        const recipe: Recipe = existing ? { ...existing, ...(options.makeDefault ? { currentVersionId: versionId, name: version.name } : {}) }
          : { ...newRecord('recipe', this.spaceId, recipeId), name: version.name, currentVersionId: versionId, archived: false, favorite: false };
        const confirmed: RecipeDraft = { ...draft, content, status: 'confirmed', confirmedRecipeId: recipeId, confirmedVersionId: versionId };
        const allConfirmed = source.draftIds.every(id => id === draft.id || catalog.drafts.find(item => item.id === id)?.status === 'confirmed');
        const material: SourceMaterial = { ...source, status: allConfirmed ? 'confirmed' : 'pending-review' };
        const writes = asWrites([recipe, version, confirmed, material]);
        return { spaceId: this.spaceId, writes, expectedRevisions: expectations(writes, [existing?.revision ?? null, null, options.expectedRevision ?? draft.revision, source.revision]), result: { recipeId, versionId } };
      }
    });
    return receipt.result;
  }
  async createRecipeVersion(recipeId: string, baseVersionId: string, patch: RecipePatch, operationId: string, options: { checks?: readonly MutationCheck[] } = {}): Promise<VersionResult> {
    const checks = structuredClone(options.checks ?? []);
    const receipt = await this.repository.performOperation({ operationType: 'recipe.create-version@1', intent: { recipeId, baseVersionId, patch, ...(checks.length ? { checks } : {}) }, spaceId: this.spaceId, operationId, parseResult: parseVersionResult,
      build: async () => {
        const catalog = await this.catalog(); const recipe = catalog.recipes.find(item => item.id === recipeId);
        const base = catalog.versions.find(item => item.id === baseVersionId && item.recipeId === recipeId);
        if (!recipe || !base) throw new RepositoryError('INVALID_RECORD', 'BASE_RECIPE_VERSION_MISSING', baseVersionId);
        const content = recipeContent(base);
        for (const key of recipeContentKeys) if (Object.hasOwn(patch, key)) Object.assign(content, { [key]: patch[key] });
        validateRecipeContent(content, true);
        if (content.sourceIds.some(id => !catalog.sources.some(source => source.id === id))) throw new RepositoryError('INVALID_RECORD', 'RECIPE_SOURCE_REFERENCE_MISSING', recipeId);
        const versionId = newId();
        const version: RecipeVersion = { ...newRecord('recipeVersion', this.spaceId, versionId), ...content, recipeId, basedOnVersionId: base.id,
          contentHash: await hashRecipeContent(content), sequence: catalog.versions.filter(item => item.recipeId === recipeId).length + 1,
          versionKind: 'personal', label: patch.label ?? '', changeReason: patch.changeReason ?? '' };
        const header = { ...recipe, ...(patch.makeDefault ? { currentVersionId: versionId, name: version.name } : {}) };
        const writes = asWrites([header, version]);
        return { spaceId: this.spaceId, writes, expectedRevisions: expectations(writes, [recipe.revision, null]), checks, result: { recipeId, versionId } };
      }
    });
    return receipt.result;
  }
  async updateRecipeFlags(recipeId: string, patch: { favorite?: boolean; archived?: boolean; currentVersionId?: string }, expectedRevision: number, operationId: string): Promise<{ id: string }> {
    const receipt = await this.repository.performOperation({ operationType: 'recipe.update-header@1', intent: { recipeId, patch, expectedRevision }, spaceId: this.spaceId, operationId, parseResult: parseIdResult,
      build: async () => {
        const catalog = await this.catalog(); const recipe = catalog.recipes.find(item => item.id === recipeId);
        if (!recipe) throw new RepositoryError('INVALID_RECORD', 'RECIPE_NOT_AVAILABLE', recipeId);
        const selected = patch.currentVersionId ? catalog.versions.find(item => item.id === patch.currentVersionId && item.recipeId === recipeId) : null;
        if (patch.currentVersionId && !selected) throw new RepositoryError('INVALID_RECORD', 'DEFAULT_VERSION_MISMATCH', patch.currentVersionId);
        const record = { ...recipe, ...patch, ...(selected ? { name: selected.name } : {}) };
        const writes = asWrites([record]);
        return { spaceId: this.spaceId, writes, expectedRevisions: expectations(writes, [expectedRevision]), result: { id: recipeId } };
      }
    });
    return receipt.result;
  }
}
