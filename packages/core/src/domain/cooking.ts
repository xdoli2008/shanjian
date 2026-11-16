import type { AttachmentRef, ImmutableRecipeVersionRef, RevisionedRecord } from './types';
export interface CookingTimer { durationMs: number; startedAt: number | null; elapsedMs: number }
export interface CookingProgress { stepIndex: number; timer: CookingTimer | null; note: string }
export interface CookingProgressRecord extends RevisionedRecord, CookingProgress { kind: 'cookingProgress'; sessionId: string }
export interface CookingSession extends RevisionedRecord { kind: 'cookingSession'; versionRef: ImmutableRecipeVersionRef; planEntryId: string | null; targetServings: number; status: 'active' | 'paused' | 'completed'; batchId: string | null }
export interface BatchConsumption { mealRecordId: string; servings: number }
export interface CookingBatch extends RevisionedRecord { kind: 'cookingBatch'; sessionId: string; eventType: 'cooked'; versionRef: ImmutableRecipeVersionRef; planEntryId: string | null; date: string; completedAt: string; producedServings: number; remainingServings: number; consumptions: BatchConsumption[]; originalNote: string; rating: number | null; attachments: AttachmentRef[]; revisions: { at: string; producedServings: number; originalNote: string; rating: number | null; attachments?: AttachmentRef[] }[] }
export function cookingGraphIssues(sessions: readonly CookingSession[], batches: readonly CookingBatch[]): { id: string; reason: string }[] {
  const issues: { id: string; reason: string }[] = []; const bySession = new Map(sessions.map(session => [session.id, session])); const byBatch = new Map(batches.map(batch => [batch.id, batch]));
  const sameVersion = (left: ImmutableRecipeVersionRef, right: ImmutableRecipeVersionRef) => left.recipeId === right.recipeId && left.versionId === right.versionId && left.contentHash === right.contentHash;
  for (const session of sessions) {
    if ((session.status === 'completed') !== (session.batchId !== null)) issues.push({ id: session.id, reason: 'COOKING_SESSION_BATCH_STATUS_MISMATCH' });
    if (session.batchId !== null) { const batch = byBatch.get(session.batchId); if (!batch || batch.sessionId !== session.id || batch.planEntryId !== session.planEntryId || !sameVersion(batch.versionRef, session.versionRef)) issues.push({ id: session.id, reason: 'COOKING_SESSION_BATCH_LINK_MISMATCH' }); }
  }
  for (const batch of batches) {
    const session = bySession.get(batch.sessionId);
    if (!session || session.status !== 'completed' || session.batchId !== batch.id) issues.push({ id: batch.id, reason: 'COOKING_BATCH_SESSION_LINK_MISMATCH' });
    if (session && (session.planEntryId !== batch.planEntryId || !sameVersion(session.versionRef, batch.versionRef))) issues.push({ id: batch.id, reason: 'COOKING_BATCH_VERSION_OR_PLAN_MISMATCH' });
  }
  return issues;
}
export function timerRemaining(timer: CookingTimer | null, now: number): number { return timer ? Math.max(0, timer.durationMs - timer.elapsedMs - (timer.startedAt === null ? 0 : Math.max(0, now - timer.startedAt))) : 0; }
