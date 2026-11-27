import type { RecordKind, RevisionedRecord } from '../../domain/types';
import { canonicalJson, contentHash, isObject, isProfile, isRevisionedRecord, isSpace } from '../../domain/types';
import { validateGoal } from '../../domain/goal';
import { isQuantity, servingUnits } from '../../domain/quantity';
import { isIsoDate } from '../../domain/derive';
import { healthProfileId, isHealthDay, isHealthProfile } from '../../domain/health';
import { mealSlots } from '../../domain/planning';
import { isPlanEntry } from '../../domain/planning';
import { isRecipe, isRecipeContent, isRecipeDraft, isRecipeVersion, recipeContent, validateRecipeContent } from '../recipes/recipeService';
import { cookingGraphIssues } from '../../domain/cooking';
import { hashRecipeContent } from '../../domain/recipe';
import { isSourceMaterial, normalizeSourceUrl } from '../recipes/sourceMaterial';
import { isGoalVersion } from '../goals/goalService';
import { isGoalSnapshot, isAdjustmentProposal } from '../summary/summaryService';
import { isPlanDraft } from '../planning/planService';
import { boundaryKey, isShoppingCycle, isShoppingFact, isShoppingList } from '../shopping/shoppingService';
import { isCookingBatch, isCookingProgress, isCookingSession } from '../cooking/cookingService';
import { isMealRecord, isMealFormDraft } from '../meals/mealService';
import { isAiDraft, isAiTask } from '../ai/aiService';
import { validateAiConfig } from '../ai/transport';
import { parseRulePack } from '../rules/ruleEngine';
import { isOperationReceipt } from '@shanjian/core/ports/mutation';
import type { RecoveryEnvelope } from './recovery-types';
export const recoveryManifest = [
  'space', 'activeSpace', 'profile', 'sourceMaterial', 'recipe', 'recipeVersion', 'recipeDraft', 'goal', 'goalVersion', 'goalSnapshot', 'planRecord', 'planTemplate',
  'shoppingCycle', 'shoppingList', 'shoppingLine', 'shoppingExistingFact', 'shoppingBoughtFact', 'shoppingManualFact', 'shoppingDeferredFact', 'cookingSession', 'cookingProgress', 'cookingBatch',
  'mealRecord', 'mealRevisionAudit', 'mealRevokeAudit', 'aiConfigPublic', 'aiTask', 'aiDraft', 'sourceManifest', 'rulePack', 'moduleState', 'attachment', 'operationReceipt', 'recoveryBackup'
] as const satisfies readonly RecordKind[];
export const maximumRecoveryBytes = 256 * 1024 * 1024;
export class RecoveryValidationError extends Error {
  constructor(readonly issues: { id: string; reason: string }[]) { super(`RECOVERY_VALIDATION_FAILED: ${issues.map(issue => `${issue.id}: ${issue.reason}`).join('; ')}`); this.name = 'RecoveryValidationError'; }
}
const manifestFields = ['stableId', 'version', 'source', 'license', 'compatibility', 'permissions', 'status', 'rules'];
export async function validateEntities(envelope: RecoveryEnvelope): Promise<void> {
  const issues: { id: string; reason: string }[] = []; const entities = [envelope.space, ...envelope.entities];
  const index = new Map<string, RevisionedRecord>(); const binaries = new Map(envelope.attachments.map(item => [item.id, item]));
  const issue = (id: string, reason: string) => issues.push({ id, reason });
  for (const entity of entities) {
    if (!isRevisionedRecord(entity) || entity.revision < 1 || entity.spaceId !== envelope.space.id || !Number.isFinite(Date.parse(entity.createdAt)) || !Number.isFinite(Date.parse(entity.updatedAt))) { issue(isObject(entity) && typeof entity.id === 'string' ? entity.id : '?', 'INVALID_BASE_RECORD_OR_SPACE'); continue; }
    const key = `${entity.kind}:${entity.id}`; if (index.has(key)) issue(entity.id, 'DUPLICATE_ENTITY'); else index.set(key, entity);
  }
  const requireRef = (kind: RecordKind, id: unknown, owner: string, optional = false) => { if ((id === null || id === undefined) && optional) return; if (typeof id !== 'string' || !index.has(`${kind}:${id}`)) issue(owner, `MISSING_REFERENCE:${kind}:${String(id)}`); };
  const versionRef = (value: unknown, owner: string) => {
    if (!isObject(value) || typeof value.recipeId !== 'string' || typeof value.versionId !== 'string' || typeof value.contentHash !== 'string') { issue(owner, 'RECIPE_REFERENCE_INVALID'); return; }
    requireRef('recipe', value.recipeId, owner); requireRef('recipeVersion', value.versionId, owner); const version = index.get(`recipeVersion:${value.versionId}`);
    if (version && (!isRecipeVersion(version) || version.recipeId !== value.recipeId || version.contentHash !== value.contentHash)) issue(owner, 'RECIPE_REFERENCE_HASH_MISMATCH');
  };
  const contentRefs = (value: unknown, owner: string) => { if (!isRecipeContent(value)) { issue(owner, 'RECIPE_CONTENT_INVALID'); return; } value.sourceIds.forEach(id => requireRef('sourceMaterial', id, owner)); };
  const planItemRefs = (value: unknown, owner: string) => {
    if (!isObject(value) || typeof value.date !== 'string' || !isIsoDate(value.date) || !mealSlots.some(slot => slot === value.slot) || !isQuantity(value.amount) || typeof value.servings !== 'number' || !Number.isFinite(value.servings) || value.servings <= 0) { issue(owner, 'PLAN_ITEM_INVALID'); return; }
    if (value.versionRef !== null) versionRef(value.versionRef, owner); if (value.batchId !== null) requireRef('cookingBatch', value.batchId, owner);
  };
  const mealRefs = (value: unknown, owner: string) => {
    if (!isMealRecord(value)) { issue(owner, 'MEAL_RECORD_INVALID'); return; }
    if (value.status === 'confirmed' && value.revokedAt !== null || value.status === 'revoked' && value.revokedAt === null || !value.items.length) issue(owner, 'MEAL_STATUS_OR_ITEMS_INVALID');
    try { new Intl.DateTimeFormat('en', { timeZone: value.timezone }).format(); } catch { issue(owner, 'MEAL_TIMEZONE_INVALID'); }
    requireRef('goalSnapshot', value.goalSnapshotId, owner, true);
    if (value.goalSnapshotId) { const snapshot = index.get(`goalSnapshot:${value.goalSnapshotId}`); if (snapshot && isGoalSnapshot(snapshot) && snapshot.recordedForDate !== value.date) issue(owner, 'MEAL_GOAL_SNAPSHOT_DATE_MISMATCH'); }
    for (const item of value.items) {
      if (item.versionRef) { versionRef(item.versionRef, owner); if (item.servings.unit !== 'serving') issue(owner, 'RECIPE_SERVING_UNIT_MISMATCH'); }
      requireRef('cookingBatch', item.batchId, owner, true); requireRef('planRecord', item.planEntryId, owner, true);
      if (item.batchId) { const batch = index.get(`cookingBatch:${item.batchId}`); if (batch && isCookingBatch(batch) && (item.versionRef?.versionId !== batch.versionRef.versionId || !['known', 'known-zero'].includes(item.servings.kind))) issue(owner, 'MEAL_BATCH_REFERENCE_MISMATCH'); }
    }
  };
  const attachmentRefs = (value: unknown, owner: string): void => {
    if (Array.isArray(value)) { value.forEach(item => attachmentRefs(item, owner)); return; }
    if (!isObject(value)) return;
    for (const [key, item] of Object.entries(value)) {
      if (key === 'attachments' && Array.isArray(item)) for (const ref of item) {
        if (!isObject(ref) || typeof ref.id !== 'string') { issue(owner, 'ATTACHMENT_REFERENCE_INVALID'); continue; }
        const target = index.get(`attachment:${ref.id}`); if (!target || !isObject(target) || ['name', 'mime', 'size', 'sha256'].some(field => ref[field] !== target[field])) issue(owner, `ATTACHMENT_REFERENCE_MISSING_OR_CHANGED:${ref.id}`);
      }
      else attachmentRefs(item, owner);
    }
  };
  for (const record of entities) {
    if (!isRevisionedRecord(record) || !isObject(record)) continue;
    const id = record.id;
    try {
      switch (record.kind) {
        case 'space': if (!isSpace(record) || record.id !== envelope.space.id) issue(id, 'SPACE_INVALID'); break;
        case 'activeSpace': if (id !== 'activeSpace') issue(id, 'ACTIVE_SPACE_ID_INVALID'); break;
        case 'profile': if (!isProfile(record) || id !== 'profile') issue(id, 'PROFILE_INVALID'); else { new Intl.DateTimeFormat('en', { timeZone: record.timezone }).format(); if (!/^[A-Z]{3}$/.test(record.currency)) issue(id, 'PROFILE_CURRENCY_INVALID'); } break;
        case 'sourceMaterial':
          if (!isSourceMaterial(record)) { issue(id, 'SOURCE_INVALID'); break; }
          if (record.url) normalizeSourceUrl(record.url);
          record.draftIds.forEach(draftId => { requireRef('recipeDraft', draftId, id); const draft = index.get(`recipeDraft:${draftId}`); if (draft && isRecipeDraft(draft) && draft.sourceId !== id) issue(id, 'SOURCE_DRAFT_MISMATCH'); });
          requireRef('sourceMaterial', record.parentSourceId, id, true); requireRef('sourceMaterial', record.latestCaptureId, id, true); if (record.parentSourceId) { const parent = index.get(`sourceMaterial:${record.parentSourceId}`); if (parent && isSourceMaterial(parent) && (parent.parentSourceId !== null || parent.id === id)) issue(id, 'SOURCE_PARENT_CYCLE_OR_DEPTH'); } break;
        case 'recipe': if (!isRecipe(record)) issue(id, 'RECIPE_INVALID'); else { requireRef('recipeVersion', record.currentVersionId, id); const version = index.get(`recipeVersion:${record.currentVersionId}`); if (version && isRecipeVersion(version) && version.recipeId !== id) issue(id, 'DEFAULT_VERSION_OWNER_MISMATCH'); } break;
        case 'recipeVersion':
          if (!isRecipeVersion(record)) { issue(id, 'RECIPE_VERSION_INVALID'); break; } requireRef('recipe', record.recipeId, id); requireRef('recipeVersion', record.basedOnVersionId, id, true); contentRefs(record, id);
          validateRecipeContent(recipeContent(record), true);
          if (await hashRecipeContent(recipeContent(record)) !== record.contentHash) issue(id, 'RECIPE_CONTENT_HASH_MISMATCH');
          if (record.basedOnVersionId) { const base = index.get(`recipeVersion:${record.basedOnVersionId}`); if (base && isRecipeVersion(base) && (base.recipeId !== record.recipeId || base.sequence >= record.sequence)) issue(id, 'RECIPE_VERSION_CHAIN_INVALID'); } break;
        case 'recipeDraft': if (!isRecipeDraft(record)) issue(id, 'RECIPE_DRAFT_INVALID'); else { contentRefs(record.content, id); requireRef('sourceMaterial', record.sourceId, id); requireRef('recipe', record.confirmedRecipeId, id, true); requireRef('recipeVersion', record.confirmedVersionId, id, true); } break;
        case 'goal': if (!Number.isSafeInteger(record.sequence) || Number(record.sequence) < 1) issue(id, 'GOAL_HISTORY_INVALID'); break;
        case 'goalVersion': if (!isGoalVersion(record)) issue(id, 'GOAL_VERSION_INVALID'); else if (record.nutritionEnabled !== false || record.metrics.length) validateGoal(record.metrics); break;
        case 'goalSnapshot': if (!isGoalSnapshot(record)) issue(id, 'GOAL_SNAPSHOT_INVALID'); else { requireRef('goalVersion', record.versionId, id); if (record.nutritionEnabled !== false || record.metrics.length) validateGoal(record.metrics); const version = index.get(`goalVersion:${record.versionId}`); if (version && isGoalVersion(version) && (record.effectiveDate !== version.effectiveDate || record.source !== version.source || canonicalJson(record.metrics) !== canonicalJson(version.metrics) || (record.nutritionEnabled ?? true) !== (version.nutritionEnabled ?? true))) issue(id, 'GOAL_SNAPSHOT_VERSION_MISMATCH'); } break;
        case 'planRecord': if (!isPlanEntry(record)) issue(id, 'PLAN_INVALID'); else { planItemRefs(record, id); requireRef('goalSnapshot', record.goalSnapshotId, id, true); } break;
        case 'planTemplate': if (!isPlanDraft(record)) issue(id, 'PLAN_DRAFT_INVALID'); else record.items.forEach(item => planItemRefs(item, id)); break;
        case 'shoppingCycle': if (!isShoppingCycle(record) || boundaryKey(record.start) >= boundaryKey(record.end)) issue(id, 'SHOPPING_CYCLE_INVALID'); break;
        case 'shoppingList':
          if (!isShoppingList(record)) { issue(id, 'SHOPPING_LIST_INVALID'); break; } requireRef('shoppingCycle', record.cycleId, id);
          if (record.demand.cycleId !== record.cycleId || !Array.isArray(record.demand.coveredEntryIds) || !isObject(record.demand.planRevisions)) { issue(id, 'SHOPPING_DEMAND_INVALID'); break; }
          record.demand.coveredEntryIds.forEach(planId => requireRef('planRecord', planId, id));
          for (const row of record.demand.rows) { if (!isObject(row) || typeof row.key !== 'string' || typeof row.name !== 'string' || !isQuantity(row.quantity) || !Array.isArray(row.sourceRefs) || !Array.isArray(row.conversionProofs)) { issue(id, 'SHOPPING_ROW_INVALID'); continue; } for (const source of row.sourceRefs) { if (!isObject(source) || !isQuantity(source.quantity)) issue(id, 'SHOPPING_SOURCE_INVALID'); else { requireRef('planRecord', source.planId, id); if (source.versionRef) versionRef(source.versionRef, id); } } } break;
        case 'shoppingLine': if (typeof record.cycleId !== 'string' || typeof record.rowKey !== 'string' || !isQuantity(record.quantity)) issue(id, 'SHOPPING_LINE_INVALID'); else requireRef('shoppingCycle', record.cycleId, id); break;
        case 'shoppingExistingFact': case 'shoppingBoughtFact': case 'shoppingManualFact': case 'shoppingDeferredFact': if (!isShoppingFact(record)) issue(id, 'SHOPPING_FACT_INVALID'); else requireRef('shoppingCycle', record.cycleId, id); break;
        case 'cookingSession': if (!isCookingSession(record)) issue(id, 'COOKING_SESSION_INVALID'); else { versionRef(record.versionRef, id); requireRef('planRecord', record.planEntryId, id, true); requireRef('cookingBatch', record.batchId, id, true); } break;
        case 'cookingProgress': if (!isCookingProgress(record)) issue(id, 'COOKING_PROGRESS_INVALID'); else requireRef('cookingSession', record.sessionId, id); break;
        case 'cookingBatch':
          if (!isCookingBatch(record)) { issue(id, 'COOKING_BATCH_INVALID'); break; } versionRef(record.versionRef, id); requireRef('cookingSession', record.sessionId, id); requireRef('planRecord', record.planEntryId, id, true);
          if (new Set(record.consumptions.map(item => item.mealRecordId)).size !== record.consumptions.length) issue(id, 'DUPLICATE_BATCH_CONSUMPTION');
          const consumed = record.consumptions.reduce((sum, item) => { requireRef('mealRecord', item.mealRecordId, id); const meal = index.get(`mealRecord:${item.mealRecordId}`); if (meal && isMealRecord(meal) && (meal.status !== 'confirmed' || meal.items.filter(value => value.batchId === id).reduce((total, value) => total + (value.servings.kind === 'known' || value.servings.kind === 'known-zero' ? servingUnits(value.servings.value) : NaN), 0) !== servingUnits(item.servings))) issue(id, 'BATCH_CONSUMPTION_MEAL_MISMATCH'); return sum + servingUnits(item.servings); }, 0);
          if (servingUnits(record.producedServings) - consumed !== servingUnits(record.remainingServings)) issue(id, 'BATCH_REMAINING_MISMATCH'); break;
        case 'mealRecord': mealRefs(record, id); break;
        case 'mealRevisionAudit': case 'mealRevokeAudit': requireRef('mealRecord', record.mealId, id); mealRefs(record.before, id); mealRefs(record.after, id); break;
        case 'aiConfigPublic': if (typeof record.endpoint !== 'string' || typeof record.model !== 'string') issue(id, 'AI_CONFIG_INVALID'); else validateAiConfig({ endpoint: record.endpoint, model: record.model }); break;
        case 'aiTask': if (!isAiTask(record)) issue(id, 'AI_TASK_INVALID'); else requireRef('aiDraft', record.draftId, id, true); break;
        case 'aiDraft': if (!isAiDraft(record)) issue(id, 'AI_DRAFT_INVALID'); else requireRef('aiTask', record.taskId, id); break;
        case 'sourceManifest': if (['stableId', 'version', 'source', 'license', 'compatibility'].some(key => typeof record[key] !== 'string') || !Array.isArray(record.permissions)) issue(id, 'SOURCE_MANIFEST_INVALID'); break;
        case 'rulePack': parseRulePack(Object.fromEntries(manifestFields.map(key => [key, record[key]]))); break;
        case 'moduleState':
          if (record.moduleType === 'health-day' || id.startsWith('health-day:')) {
            if (!isHealthDay(record)) issue(id, 'HEALTH_DAY_INVALID');
          } else if (record.moduleType === 'health-profile' || id === healthProfileId) {
            if (!isHealthProfile(record)) issue(id, 'HEALTH_PROFILE_INVALID');
          } else if (record.moduleType === 'future-adjustment') {
            if (!isAdjustmentProposal(record)) issue(id, 'ADJUSTMENT_INVALID');
            else {
              requireRef('goalSnapshot', record.historicalGoalSnapshotId, id);
              for (const change of record.changes) { requireRef('planRecord', change.entryId, id); planItemRefs(change.before, id); planItemRefs(change.after, id); }
              record.shoppingDiffs.forEach(diff => requireRef('shoppingCycle', diff.cycleId, id));
            }
          } else if (record.moduleType === 'meal-draft') {
            if (!isMealFormDraft(record)) issue(id, 'MEAL_DRAFT_INVALID');
            else {
              requireRef('mealRecord', record.confirmedRecordId, id, true);
              for (const item of record.input.items) {
                if (item.versionRef) versionRef(item.versionRef, id);
                requireRef('cookingBatch', item.batchId, id, true);
                requireRef('planRecord', item.planEntryId, id, true);
              }
            }
          } else if (Object.hasOwn(record, 'enabled') && typeof record.enabled !== 'boolean') issue(id, 'MODULE_ENABLED_INVALID');
          break;
        case 'attachment': case 'recoveryBackup': {
          if (typeof record.blobRef !== 'string') { issue(id, 'BINARY_REFERENCE_MISSING'); break; } const binary = binaries.get(record.blobRef); if (!binary) { issue(id, 'BINARY_REFERENCE_MISSING'); break; }
          if (record.kind === 'attachment' && (record.name !== binary.name || record.mime !== binary.mime || record.size !== binary.size || record.sha256 !== binary.sha256)) issue(id, 'ATTACHMENT_METADATA_MISMATCH'); break;
        }
        case 'operationReceipt': if (!isOperationReceipt(record)) issue(id, 'OPERATION_HISTORY_INVALID'); break;
      }
      attachmentRefs(record, id);
    } catch (cause) { issue(id, cause instanceof Error ? cause.message : 'ENTITY_VALIDATION_FAILED'); }
  }
  if (!index.has('profile:profile')) issue('profile', 'LOCAL_PROFILE_REQUIRED');
  const records = [...index.values()]; issues.push(...cookingGraphIssues(records.filter(isCookingSession), records.filter(isCookingBatch)));
  for (const record of envelope.entities) if (isMealRecord(record) && record.status === 'confirmed') for (const item of record.items) if (item.batchId && (item.servings.kind === 'known' || item.servings.kind === 'known-zero') && item.servings.value > 0) {
    const batch = index.get(`cookingBatch:${item.batchId}`); if (batch && isCookingBatch(batch) && !batch.consumptions.some(value => value.mealRecordId === record.id)) issue(record.id, 'MEAL_BATCH_CONSUMPTION_MISSING');
  }
  const urls = new Set<string>();
  for (const record of entities) if (isObject(record) && record.kind === 'sourceMaterial' && typeof record.canonicalUrl === 'string') { if (urls.has(record.canonicalUrl)) issue(String(record.id), 'DUPLICATE_CANONICAL_SOURCE_URL'); urls.add(record.canonicalUrl); }
  const usedBinaryIds = new Set(envelope.entities.filter(entity => entity.kind === 'attachment' || entity.kind === 'recoveryBackup').flatMap(entity => isObject(entity) && typeof entity.blobRef === 'string' ? [entity.blobRef] : []));
  for (const binary of envelope.attachments) if (!usedBinaryIds.has(binary.id)) issue(binary.id, 'ORPHAN_BINARY');
  if (issues.length) throw new RecoveryValidationError(issues);
}
export async function sealEnvelope(payload: Omit<RecoveryEnvelope, 'checksums'>): Promise<RecoveryEnvelope> {
  const checksums: Record<string, string> = { space: await contentHash(payload.space) };
  for (const entity of payload.entities) checksums[`entity:${entity.kind}:${entity.id}`] = await contentHash(entity);
  for (const binary of payload.attachments) checksums[`binary:${binary.id}`] = binary.sha256;
  checksums.package = await contentHash({ ...payload, checksums }); return { ...payload, checksums };
}
export async function verifyEnvelopeChecksums(envelope: RecoveryEnvelope): Promise<void> {
  const { checksums, ...payload } = envelope; const sealed = await sealEnvelope(payload);
  if (canonicalJson(checksums) !== canonicalJson(sealed.checksums)) throw new RecoveryValidationError([{ id: 'checksums', reason: 'PACKAGE_OR_ENTITY_HASH_MISMATCH' }]);
}
