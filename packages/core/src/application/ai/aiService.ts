import { newRecord } from '../../domain/ids';
import { canonicalJson, isObject, isRevisionedRecord, isSpace } from '../../domain/types';
import type { AiDraftHandoff, JsonValue, Space } from '../../domain/types';
import type { Repository } from '@shanjian/core/ports/repository';
import { assertNoSecrets } from '@shanjian/core/ports/mutation';
import { factPlan, idResult } from '../factPlan';
import { RepositoryError } from '../../ports/errors';
import { chatTransport, validateAiConfig } from './transport';
import type { AiConfig, AiDraft, AiTask, AiTaskContract, AiTransport, CapabilityReport, SendConsent } from './types';

interface CredentialBinding { value: string; spaceId: string; endpoint: string; recoveryEpoch: string }
let sessionCredential: CredentialBinding | null = null;
const controllers = new Map<string, AbortController>();
const controllerKey = (spaceId: string, taskId: string) => JSON.stringify([spaceId, taskId]);
export function hasSessionCredential(space: Space, config: AiConfig): boolean {
  if (!sessionCredential) return false;
  try { return sessionCredential.spaceId === space.id && sessionCredential.recoveryEpoch === (space.recoveryEpoch ?? 'original') && sessionCredential.endpoint === validateAiConfig(config).endpoint; }
  catch { return false; }
}
export function clearSessionCredential(): void { sessionCredential = null; }
const allowedOutputs: Record<AiTaskHandoffTarget, string[]> = { recipe: ['name', 'servings', 'minutes', 'ingredients', 'steps', 'tags', 'equipment', 'note'], plan: ['date', 'slot', 'versionId', 'servings', 'note'], meal: ['date', 'slot', 'name', 'servings', 'nutrition', 'note'] };
type AiTaskHandoffTarget = AiDraftHandoff['target'];
function validateContract(contract: AiTaskContract, consent: SendConsent): void {
  const targets: Record<string, string> = { 'recipe.rewrite': 'recipe', 'plan.suggest': 'plan', 'meal.estimate': 'meal' };
  if (targets[contract.taskType] !== contract.target || !consent.allowed || !contract.fields.length || contract.fields.some(field => field !== 'text' || !consent.fields.includes(field))
    || Object.keys(contract.input).some(field => !contract.fields.includes(field)) || typeof contract.input.text !== 'string' || !contract.input.text.trim()
    || !contract.allowedFields.length || contract.allowedFields.some(field => !allowedOutputs[contract.target].includes(field))) throw new Error('AI_TASK_OR_FIELD_CONSENT_REJECTED');
  assertNoSecrets(contract);
}
function publicError(cause: unknown, credential: string): string {
  const raw = cause instanceof Error ? `${cause.name}: ${cause.message}` : 'AI_UNKNOWN_FAILURE';
  const secrets = [...new Set([credential, sessionCredential?.value ?? ''].filter(Boolean).flatMap(secret => [secret, JSON.stringify(secret).slice(1, -1)]))].sort((a, b) => b.length - a.length);
  return secrets.reduce((text, secret) => text.split(secret).join('[redacted]'), raw);
}
function containsCredential(value: unknown, credential: string): boolean {
  if (typeof value === 'string') return value.includes(credential);
  if (Array.isArray(value)) return value.some(item => containsCredential(item, credential));
  return isObject(value) && Object.entries(value).some(([key, item]) => key.includes(credential) || containsCredential(item, credential));
}
function publicConfig(record: unknown): AiConfig | null {
  if (record === null || record === undefined) return null;
  if (!isObject(record) || typeof record.endpoint !== 'string' || typeof record.model !== 'string') throw new Error('AI_PUBLIC_CONFIG_INVALID');
  return validateAiConfig({ endpoint: record.endpoint, model: record.model });
}
export function isAiTask(value: unknown): value is AiTask {
  if (!isRevisionedRecord(value) || value.kind !== 'aiTask' || !isObject(value) || !isObject(value.contract)) return false;
  const contract = value.contract;
  return ['recipe.rewrite', 'plan.suggest', 'meal.estimate'].some(type => type === contract.taskType) && ['recipe', 'plan', 'meal'].some(target => target === contract.target)
    && Array.isArray(contract.fields) && contract.fields.length === 1 && contract.fields[0] === 'text' && isObject(contract.input) && typeof contract.input.text === 'string' && Object.keys(contract.input).length === 1
    && Array.isArray(contract.allowedFields) && contract.allowedFields.length > 0 && contract.allowedFields.every(field => typeof field === 'string' && allowedOutputs[contract.target as AiTaskHandoffTarget].includes(field))
    && Array.isArray(contract.sourceRefs) && contract.sourceRefs.every(ref => typeof ref === 'string')
    && typeof value.status === 'string' && ['queued', 'running', 'failed', 'cancelled', 'awaitingReview'].includes(value.status) && Number.isInteger(value.attempt) && Number(value.attempt) >= 0
    && value.costStatus === 'unknown' && (value.error === null || typeof value.error === 'string') && (value.draftId === null || typeof value.draftId === 'string');
}
export function isAiDraft(value: unknown): value is AiDraft {
  return isRevisionedRecord(value) && value.kind === 'aiDraft' && isObject(value) && typeof value.taskId === 'string' && ['recipe', 'plan', 'meal'].some(target => target === value.target)
    && Array.isArray(value.allowedFields) && value.allowedFields.every(field => typeof field === 'string') && isObject(value.payload) && Array.isArray(value.sourceRefs) && value.sourceRefs.every(ref => typeof ref === 'string') && (value.status === 'awaitingReview' || value.status === 'handedOff');
}
function validatePayload(payload: unknown, allowedFields: string[]): asserts payload is { [key: string]: JsonValue } {
  if (!isObject(payload) || !Object.keys(payload).length || Object.keys(payload).some(key => !allowedFields.includes(key))) throw new Error('AI_STRUCTURE_OR_FIELDS_INVALID');
  canonicalJson(payload); assertNoSecrets(payload);
}
export class AiService {
  constructor(readonly repository: Repository, readonly spaceId: string, readonly transport: AiTransport = chatTransport) {}
  async authorizeSessionCredential(config: AiConfig, value: string): Promise<void> {
    const normalized = validateAiConfig(config); const space = await this.repository.activeSpace();
    if (!space || space.id !== this.spaceId) throw new Error('AI_SESSION_CREDENTIAL_SCOPE_MISMATCH: open the intended local space before authorizing.');
    if (!value.trim()) throw new Error('AI_SESSION_CREDENTIAL_REQUIRED');
    sessionCredential = { value: value.trim(), spaceId: space.id, endpoint: normalized.endpoint, recoveryEpoch: space.recoveryEpoch ?? 'original' };
  }
  private async credentialFor(config: AiConfig, expected?: CredentialBinding, exactConfig = false): Promise<CredentialBinding> {
    // 作用域和配置由仓储一致读取，平台读取完成后才允许开始网络请求。
    const { activeSpace: active, space, records } = await this.repository.readContext(this.spaceId, [{ kind: 'aiConfigPublic', id: 'ai-config' }]);
    const stored = publicConfig(records[0]);
    if (!sessionCredential) throw new Error('AI_SESSION_CREDENTIAL_REQUIRED: authorize a key for this space and service.');
    if (!isRevisionedRecord(active) || active.kind !== 'activeSpace' || active.id !== 'activeSpace') throw new RepositoryError('CORRUPT_DATA', 'AI_ACTIVE_SPACE_INVALID', this.spaceId);
    if (!isSpace(space)) throw new RepositoryError('CORRUPT_DATA', 'AI_SPACE_REFERENCE_MISSING', this.spaceId);
    if (active.spaceId !== this.spaceId || space.id !== this.spaceId || !hasSessionCredential(space, config)) { clearSessionCredential(); throw new Error('AI_SESSION_CREDENTIAL_SCOPE_MISMATCH: re-enter the key for this space and service.'); }
    if (!stored || stored.endpoint !== config.endpoint || exactConfig && stored.model !== config.model) throw new Error('AI_REQUEST_CONTEXT_CHANGED: review the current service and retry.');
    if (expected && sessionCredential !== expected) throw new Error('AI_SESSION_CREDENTIAL_CHANGED: review the current authorization and retry.');
    return sessionCredential;
  }
  async config(): Promise<AiConfig | null> {
    return publicConfig(await this.repository.getRecord(this.spaceId, 'aiConfigPublic', 'ai-config'));
  }
  async saveConfig(config: AiConfig, operationId: string) {
    const validated = validateAiConfig(config);
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'ai.config@1', intent: validated, parseResult: idResult, build: async () => {
      const previous = await this.repository.getRecord(this.spaceId, 'aiConfigPublic', 'ai-config');
      const record = { ...(previous ?? newRecord('aiConfigPublic', this.spaceId, 'ai-config')), ...validated };
      return factPlan(this.spaceId, [record], { id: record.id });
    } });
    if (sessionCredential && (sessionCredential.spaceId !== this.spaceId || sessionCredential.endpoint !== validated.endpoint)) clearSessionCredential();
    return result;
  }
  async detectCapabilities(config: AiConfig, signal?: AbortSignal): Promise<CapabilityReport> {
    const normalized = validateAiConfig(config); const credential = await this.credentialFor(normalized);
    const probe = async (structured: boolean) => {
      try {
        const current = await this.credentialFor(normalized, credential);
        if (signal?.aborted) throw signal.reason ?? new Error('AI_DETECTION_CANCELLED');
        if (sessionCredential !== current) throw new Error('AI_SESSION_CREDENTIAL_CHANGED');
        const result = await this.transport(normalized, current.value, { text: structured ? 'Return JSON {"ok":true}.' : 'Reply with OK.', structured }, signal);
        if (signal?.aborted) throw signal.reason ?? new Error('AI_DETECTION_CANCELLED');
        if (structured) { const parsed: unknown = JSON.parse(result); if (!isObject(parsed) || parsed.ok !== true) throw new Error('AI_STRUCTURED_PROBE_INVALID'); }
        else if (!result.trim()) throw new Error('AI_TEXT_PROBE_EMPTY');
        return { status: 'supported' as const, detail: 'A real minimal request succeeded; model behavior may vary by task.' };
      } catch (cause) { return { status: signal?.aborted || cause instanceof Error && cause.name === 'AbortError' ? 'cancelled' as const : 'failed' as const, detail: publicError(cause, credential.value) }; }
    };
    const [text, structured] = await Promise.all([probe(false), probe(true)]);
    return { text, structured, image: { status: 'unsupported', detail: 'This P0 text adapter does not send images.' }, audio: { status: 'unsupported', detail: 'This P0 text adapter does not send audio.' } };
  }
  async createAiTask(contract: AiTaskContract, consent: SendConsent, operationId: string): Promise<{ id: string }> {
    validateContract(contract, consent);
    if (sessionCredential && containsCredential(contract, sessionCredential.value)) throw new Error('AI_INPUT_CONTAINS_SESSION_CREDENTIAL');
    const receipt = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'ai.create-task@1', intent: { contract, consent }, parseResult: idResult,
      build: async () => { const task: AiTask = { ...newRecord('aiTask', this.spaceId), contract: structuredClone(contract), status: 'queued', attempt: 0, error: null, costStatus: 'unknown', draftId: null }; return factPlan(this.spaceId, [task], { id: task.id }); } }); return receipt.result;
  }
  async task(id: string): Promise<AiTask> { const record = await this.repository.getRecord(this.spaceId, 'aiTask', id); if (!isAiTask(record)) throw new Error('AI_TASK_MISSING'); return record; }
  async draft(id: string): Promise<AiDraft> { const record = await this.repository.getRecord(this.spaceId, 'aiDraft', id); if (!isAiDraft(record)) throw new Error('AI_DRAFT_MISSING'); return record; }
  async handoff(id: string): Promise<AiDraftHandoff> {
    const draft = await this.draft(id);
    if (draft.status !== 'handedOff') throw new Error('AI_DRAFT_HANDOFF_NOT_CONFIRMED');
    validatePayload(draft.payload, draft.allowedFields);
    return { schemaVersion: 1, target: draft.target, allowedFields: [...draft.allowedFields], payload: structuredClone(draft.payload), sourceDraftId: draft.id, sourceRefs: [...draft.sourceRefs], reviewStatus: 'awaitingOwner' };
  }
  async jobs(): Promise<{ tasks: AiTask[]; drafts: AiDraft[] }> {
    const records = await this.repository.listRecords(this.spaceId);
    if (records.some(record => record.kind === 'aiTask' && !isAiTask(record) || record.kind === 'aiDraft' && !isAiDraft(record))) throw new Error('AI_HISTORY_INVALID');
    return { tasks: records.filter(isAiTask), drafts: records.filter(isAiDraft) };
  }
  async runAiTask(taskId: string, operationId: string, consent: SendConsent, signal?: AbortSignal): Promise<{ id: string }> {
    const original = await this.task(taskId); validateContract(original.contract, consent);
    const config = await this.config(); if (!config) throw new Error('AI_NOT_CONFIGURED'); const credential = await this.credentialFor(config);
    if (containsCredential(original.contract, credential.value)) throw new Error('AI_INPUT_CONTAINS_SESSION_CREDENTIAL');
    if (original.status !== 'queued') throw new Error('AI_TASK_NOT_QUEUED: Retry failed or interrupted jobs explicitly.');
    const key = controllerKey(this.spaceId, taskId); if (controllers.has(key)) throw new Error('AI_TASK_STILL_RUNNING: cancel first.');
    const controller = new AbortController(); controllers.set(key, controller);
    const abort = () => controller.abort(signal?.reason); signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
    const timer = setTimeout(() => controller.abort(new Error('AI_REQUEST_TIMEOUT_60S')), 60000);
    try {
      if (controller.signal.aborted) throw controller.signal.reason ?? new Error('AI_CANCELLED');
      await this.repository.putRecord({ ...original, status: 'running', attempt: original.attempt + 1 } as AiTask, { expectedRevision: original.revision, operationId: `${operationId}:start` });
      const current = await this.credentialFor(config, credential, true);
      if (controller.signal.aborted) throw controller.signal.reason ?? new Error('AI_CANCELLED');
      if (sessionCredential !== current) throw new Error('AI_SESSION_CREDENTIAL_CHANGED');
      if (containsCredential(original.contract, current.value)) throw new Error('AI_INPUT_CONTAINS_SESSION_CREDENTIAL');
      const output = await this.transport(config, current.value, { text: original.contract.input.text, structured: true, allowedFields: original.contract.allowedFields }, controller.signal);
      if (controller.signal.aborted) throw controller.signal.reason ?? new Error('AI_CANCELLED');
      if (containsCredential(output, credential.value) || sessionCredential && containsCredential(output, sessionCredential.value)) throw new Error('AI_RESPONSE_CONTAINS_SESSION_CREDENTIAL');
      const payload: unknown = JSON.parse(output);
      if (containsCredential(payload, credential.value) || sessionCredential && containsCredential(payload, sessionCredential.value)) throw new Error('AI_RESPONSE_CONTAINS_SESSION_CREDENTIAL');
      validatePayload(payload, original.contract.allowedFields);
      const task = await this.task(taskId); if (task.status !== 'running' || task.revision !== original.revision + 1) throw new Error('AI_TASK_CANCELLED_OR_CHANGED');
      const draft: AiDraft = { ...newRecord('aiDraft', this.spaceId), taskId, target: task.contract.target, allowedFields: task.contract.allowedFields, payload, sourceRefs: task.contract.sourceRefs, status: 'awaitingReview' };
      const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId: `${operationId}:complete`, operationType: 'ai.result@1', intent: { taskId, output: payload }, parseResult: idResult, build: async () => factPlan(this.spaceId, [{ ...task, status: 'awaitingReview', draftId: draft.id } as AiTask, draft], { id: draft.id }) });
      return result.result;
    } catch (cause) {
      const task = await this.task(taskId);
      const timeout = controller.signal.reason instanceof Error && controller.signal.reason.message === 'AI_REQUEST_TIMEOUT_60S';
      const status = controller.signal.aborted && !timeout ? 'cancelled' : 'failed';
      if (task.status === 'running' && task.revision === original.revision + 1) await this.repository.putRecord({ ...task, status, error: publicError(cause, credential.value) } as AiTask, { expectedRevision: task.revision, operationId: `${operationId}:${status}` });
      throw new Error(publicError(cause, credential.value));
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); if (controllers.get(key) === controller) controllers.delete(key); }
  }
  async cancelAiTask(taskId: string, operationId: string): Promise<void> {
    const task = await this.task(taskId); if (!['queued', 'running'].includes(task.status)) throw new Error('AI_TASK_CANNOT_CANCEL');
    await this.repository.putRecord({ ...task, status: 'cancelled', error: 'AI_CANCELLED_BY_USER' } as AiTask, { expectedRevision: task.revision, operationId }); controllers.get(controllerKey(this.spaceId, taskId))?.abort(new Error('AI_CANCELLED_BY_USER'));
  }
  async retryAiTask(taskId: string, operationId: string): Promise<void> {
    const task = await this.task(taskId); if (!['failed', 'cancelled', 'running'].includes(task.status)) throw new Error('AI_TASK_CANNOT_RETRY');
    if (controllers.has(controllerKey(this.spaceId, taskId))) throw new Error('AI_TASK_STILL_RUNNING: cancel first.');
    await this.repository.putRecord({ ...task, status: 'queued', error: null } as AiTask, { expectedRevision: task.revision, operationId });
  }
  async confirmAiDraft(draftId: string, expectedRevision: number, operationId: string): Promise<AiDraftHandoff> {
    const draft = await this.draft(draftId); validatePayload(draft.payload, draft.allowedFields);
    if (draft.status !== 'handedOff') await this.repository.putRecord({ ...draft, status: 'handedOff' } as AiDraft, { expectedRevision, operationId });
    return { schemaVersion: 1, target: draft.target, allowedFields: [...draft.allowedFields], payload: structuredClone(draft.payload), sourceDraftId: draft.id, sourceRefs: [...draft.sourceRefs], reviewStatus: 'awaitingOwner' };
  }
}
