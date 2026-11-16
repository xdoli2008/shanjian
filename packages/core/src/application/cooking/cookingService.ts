import { isObject, isRevisionedRecord } from '../../domain/types';
import type { AttachmentRef } from '../../domain/types';
import { newRecord } from '../../domain/ids';
import { isIsoDate, localDate } from '../../domain/derive';
import { cookingGraphIssues } from '../../domain/cooking';
import { servingUnits } from '../../domain/quantity';
import type { CookingBatch, CookingProgress, CookingProgressRecord, CookingSession } from '../../domain/cooking';
import type { Repository } from '@shanjian/core/ports/repository';
import { factPlan, idResult } from '../factPlan';
import { RecipeService } from '../recipes/recipeService';
import { PlanService } from '../planning/planService';
const nullableId = (value: unknown) => value === null || typeof value === 'string' && value.length > 0;
const versionReference = (value: unknown) => isObject(value) && typeof value.recipeId === 'string' && typeof value.versionId === 'string' && typeof value.contentHash === 'string' && /^[a-f0-9]{64}$/.test(value.contentHash);
export const isCookingBatch = (value: unknown): value is CookingBatch => isRevisionedRecord(value) && value.kind === 'cookingBatch' && isObject(value) && versionReference(value.versionRef) && typeof value.sessionId === 'string' && value.sessionId.length > 0 && nullableId(value.planEntryId) && value.eventType === 'cooked' && typeof value.date === 'string' && isIsoDate(value.date) && typeof value.completedAt === 'string' && Number.isFinite(Date.parse(value.completedAt)) && typeof value.producedServings === 'number' && Number.isFinite(value.producedServings) && value.producedServings > 0 && typeof value.remainingServings === 'number' && value.remainingServings >= 0 && value.remainingServings <= value.producedServings && Array.isArray(value.consumptions) && value.consumptions.every(item => isObject(item) && typeof item.mealRecordId === 'string' && typeof item.servings === 'number' && Number.isFinite(item.servings) && item.servings > 0) && typeof value.originalNote === 'string' && (value.rating === null || typeof value.rating === 'number' && Number.isInteger(value.rating) && value.rating >= 1 && value.rating <= 5) && Array.isArray(value.attachments) && Array.isArray(value.revisions);
export const isCookingSession = (value: unknown): value is CookingSession => isRevisionedRecord(value) && value.kind === 'cookingSession' && isObject(value) && versionReference(value.versionRef) && nullableId(value.planEntryId) && nullableId(value.batchId) && typeof value.targetServings === 'number' && Number.isFinite(value.targetServings) && value.targetServings > 0 && ['active', 'paused', 'completed'].some(status => status === value.status);
export const isCookingProgress = (value: unknown): value is CookingProgressRecord => isRevisionedRecord(value) && value.kind === 'cookingProgress' && isObject(value) && typeof value.sessionId === 'string' && Number.isInteger(value.stepIndex) && Number(value.stepIndex) >= 0 && typeof value.note === 'string' && (value.timer === null || isObject(value.timer) && typeof value.timer.durationMs === 'number' && Number.isFinite(value.timer.durationMs) && value.timer.durationMs >= 0 && typeof value.timer.elapsedMs === 'number' && value.timer.elapsedMs >= 0 && (value.timer.startedAt === null || typeof value.timer.startedAt === 'number' && Number.isFinite(value.timer.startedAt)));
export class CookingService {
  constructor(readonly repository: Repository, readonly spaceId: string) {}
  async state() {
    const records = await this.repository.listRecords(this.spaceId);
    if (records.some(record => record.kind === 'cookingBatch' && !isCookingBatch(record) || record.kind === 'cookingSession' && !isCookingSession(record) || record.kind === 'cookingProgress' && !isCookingProgress(record))) throw new Error('COOKING_DATA_INVALID');
    const batches = records.filter(isCookingBatch); const sessions = records.filter(isCookingSession); const issues = cookingGraphIssues(sessions, batches);
    if (issues.length) throw new Error(`COOKING_DATA_INVALID: ${issues.map(issue => `${issue.id}:${issue.reason}`).join('; ')}`);
    return { batches, sessions, progress: records.filter(isCookingProgress) };
  }
  async startCooking(planEntryId: string | null, recipeVersionId: string, operationId: string, targetServings = 1) {
    if (!Number.isFinite(targetServings) || targetServings <= 0) throw new Error('COOKING_SERVINGS_INVALID');
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'cooking.start@1', intent: { planEntryId, recipeVersionId, targetServings }, parseResult: idResult, build: async () => {
      const version = await new RecipeService(this.repository, this.spaceId).getVersion(recipeVersionId);
      const entry = planEntryId ? (await new PlanService(this.repository, this.spaceId).list()).find(item => item.id === planEntryId) : null;
      if (planEntryId && (!entry || entry.status !== 'planned' || entry.versionRef?.versionId !== version.id)) throw new Error('COOKING_PLAN_VERSION_MISMATCH');
      const session: CookingSession = { ...newRecord('cookingSession', this.spaceId), versionRef: { recipeId: version.recipeId, versionId: version.id, contentHash: version.contentHash }, planEntryId, targetServings, status: 'active', batchId: null };
      const progress: CookingProgressRecord = { ...newRecord('cookingProgress', this.spaceId, session.id), sessionId: session.id, stepIndex: 0, timer: null, note: '' };
      return factPlan(this.spaceId, [session, progress], { id: session.id });
    } }); return result.result;
  }
  async saveCookingProgress(sessionId: string, input: CookingProgress, expectedRevision: number, operationId: string) {
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'cooking.progress@1', intent: { sessionId, input, expectedRevision }, parseResult: idResult, build: async () => {
      const state = await this.state(); const session = state.sessions.find(item => item.id === sessionId); const progress = state.progress.find(item => item.sessionId === sessionId);
      if (!session || !progress || session.status === 'completed') throw new Error('COOKING_SESSION_UNAVAILABLE');
      const version = await new RecipeService(this.repository, this.spaceId).getVersion(session.versionRef.versionId);
      const updated: CookingProgressRecord = { ...progress, stepIndex: input.stepIndex, timer: structuredClone(input.timer), note: input.note };
      if (!isCookingProgress(updated) || input.stepIndex >= Math.max(version.steps.length, 1)) throw new Error('COOKING_PROGRESS_INVALID');
      return factPlan(this.spaceId, [updated], { id: sessionId }, { [progress.id]: expectedRevision });
    } }); return result.result;
  }
  async completeCookingBatch(sessionId: string, producedServings: number, operationId: string) {
    if (!Number.isFinite(producedServings) || producedServings <= 0) throw new Error('COOKING_PRODUCED_SERVINGS_INVALID');
    servingUnits(producedServings);
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'cooking.complete@1', intent: { sessionId, producedServings }, parseResult: idResult, build: async () => {
      const state = await this.state(); const session = state.sessions.find(item => item.id === sessionId); if (!session || session.status === 'completed' || session.batchId !== null) throw new Error('COOKING_SESSION_ALREADY_COMPLETED_OR_MISSING');
      const profile = await this.repository.profile(this.spaceId); if (!profile) throw new Error('LOCAL_PROFILE_REQUIRED');
      const completedAt = new Date().toISOString(); const batch: CookingBatch = { ...newRecord('cookingBatch', this.spaceId), sessionId, eventType: 'cooked', versionRef: session.versionRef, planEntryId: session.planEntryId, date: localDate(profile.timezone, new Date(completedAt)), completedAt, producedServings, remainingServings: producedServings, consumptions: [], originalNote: '', rating: null, attachments: [], revisions: [] };
      return factPlan(this.spaceId, [{ ...session, status: 'completed', batchId: batch.id } as CookingSession, batch], { id: batch.id });
    } }); return result.result;
  }
  async reviseBatch(batchId: string, patch: { producedServings: number; originalNote: string; rating: number | null; attachments?: AttachmentRef[] }, expectedRevision: number, operationId: string) {
    servingUnits(patch.producedServings);
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'cooking.revise-batch@1', intent: { batchId, patch, expectedRevision }, parseResult: idResult, build: async () => {
      const batch = (await this.state()).batches.find(item => item.id === batchId); if (!batch) throw new Error('COOKING_BATCH_MISSING');
      const consumed = batch.consumptions.reduce((sum, item) => sum + servingUnits(item.servings), 0);
      const next: CookingBatch = { ...batch, ...patch, remainingServings: (servingUnits(patch.producedServings) - consumed) / 1000000, revisions: [...batch.revisions, { at: new Date().toISOString(), producedServings: batch.producedServings, originalNote: batch.originalNote, rating: batch.rating, attachments: batch.attachments }] };
      if (!isCookingBatch(next)) throw new Error('BATCH_PRODUCED_BELOW_CONSUMED_OR_INVALID: review linked meals first.');
      return factPlan(this.spaceId, [next], { id: batchId }, { [batchId]: expectedRevision });
    } }); return result.result;
  }
}
