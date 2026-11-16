import { afterEach, expect, it, vi } from 'vitest';
import { AiService, clearSessionCredential, hasSessionCredential } from '@shanjian/core/application/ai/aiService';
import type { AiTaskContract, AiTransport } from '@shanjian/core/application/ai/types';
import { testRepository } from './helpers';
import { newId, newRecord } from '@shanjian/core/domain/ids';
import type { AiTask } from '@shanjian/core/application/ai/types';
import type { Space } from '@shanjian/core/domain/types';
import { activateSpace } from '@shanjian/core/application/recovery/restorer';
const closes: (() => Promise<void>)[] = [];
afterEach(async () => { clearSessionCredential(); vi.restoreAllMocks(); for (const close of closes.splice(0)) await close(); });
const contract: AiTaskContract = { taskType: 'recipe.rewrite', target: 'recipe', fields: ['text'], allowedFields: ['note'], input: { text: 'User-selected text only' }, sourceRefs: [] };
const consent = { allowed: true, fields: ['text'] };
const config = { endpoint: 'https://example.test/v1', model: 'test' };
const authorize = async (service: AiService, key: string) => { await service.saveConfig(config, newId()); await service.authorizeSessionCredential(config, key); };
const setup = async (transport: AiTransport) => { const context = await testRepository(); closes.push(context.close); return { ...context, service: new AiService(context.repository, context.spaceId, transport) }; };
it.each(['endpoint', 'space', 'epoch', 'key', 'clear', 'cancel'] as const)('does not send when %s changes during the running-state commit', async change => {
  const transport = vi.fn<AiTransport>(async () => '{"note":"Never sent after invalidation"}'); const { service, repository, spaceId } = await setup(transport); await authorize(service, 'synthetic-start-key');
  const task = await service.createAiTask(contract, consent, newId()); const operationId = newId(); const put = repository.putRecord.bind(repository);
  vi.spyOn(repository, 'putRecord').mockImplementation(async (record, options) => {
    const result = await put(record, options); if (options.operationId !== `${operationId}:start`) return result;
    if (change === 'endpoint') await service.saveConfig({ ...config, endpoint: 'https://example.test/changed-v1' }, newId());
    if (change === 'space') { const id = newId(); const space: Space = { ...newRecord('space', id, id), name: 'Other scope', example: true }; await repository.executeMutation({ spaceId: id, operationId: newId(), writes: [{ store: 'spaces', key: id, record: space }], expectedRevisions: { [JSON.stringify(['spaces', id])]: null } }); await activateSpace(repository, id, newId()); }
    if (change === 'epoch') { const space = (await repository.activeSpace())!; const restored: Space = { ...space, recoveryEpoch: newId() }; await repository.executeMutation({ spaceId, operationId: newId(), writes: [{ store: 'spaces', key: spaceId, record: restored }], expectedRevisions: { [JSON.stringify(['spaces', spaceId])]: space.revision } }); }
    if (change === 'key') await service.authorizeSessionCredential(config, 'synthetic-rotated-key');
    if (change === 'clear') clearSessionCredential();
    if (change === 'cancel') await service.cancelAiTask(task.id, newId());
    return result;
  });
  await expect(service.runAiTask(task.id, operationId, consent)).rejects.toThrow(/CREDENTIAL|CONTEXT|CANCELLED/); expect(transport).not.toHaveBeenCalled(); expect((await service.task(task.id)).status).not.toBe('running'); expect((await service.jobs()).drafts).toHaveLength(0);
});
it.each(['synthetic"quote', 'synthetic\\slash', 'synthetic\ncontrol'])('rejects raw special-character credential %j in selected text and references', async key => {
  const transport = vi.fn<AiTransport>(); const { service } = await setup(transport); await authorize(service, key);
  await expect(service.createAiTask({ ...contract, input: { text: `Selected ${key}` } }, consent, newId())).rejects.toThrow('INPUT_CONTAINS_SESSION_CREDENTIAL');
  await expect(service.createAiTask({ ...contract, sourceRefs: [`source:${key}`] }, consent, newId())).rejects.toThrow('INPUT_CONTAINS_SESSION_CREDENTIAL'); expect((await service.jobs()).tasks).toHaveLength(0); expect(transport).not.toHaveBeenCalled();
});
it.each(['synthetic"quote', 'synthetic\\slash', 'synthetic\ncontrol'])('rechecks a special-character key authorized after queuing: %j', async key => {
  const transport = vi.fn<AiTransport>(); const { service } = await setup(transport); const task = await service.createAiTask({ ...contract, input: { text: `Selected ${key}` } }, consent, newId()); await authorize(service, key);
  await expect(service.runAiTask(task.id, newId(), consent)).rejects.toThrow('INPUT_CONTAINS_SESSION_CREDENTIAL'); expect((await service.task(task.id)).status).toBe('queued'); expect(transport).not.toHaveBeenCalled();
});
it.each(['synthetic"quote', 'synthetic\\slash', 'synthetic\ncontrol'])('rejects escaped output and redacts escaped provider errors for %j', async key => {
  const transport = vi.fn<AiTransport>(async () => JSON.stringify({ note: key })); const { service } = await setup(transport); await authorize(service, key); const first = await service.createAiTask(contract, consent, newId());
  await expect(service.runAiTask(first.id, newId(), consent)).rejects.toThrow('RESPONSE_CONTAINS_SESSION_CREDENTIAL'); expect((await service.jobs()).drafts).toHaveLength(0);
  transport.mockRejectedValue(new Error(`PROVIDER_REJECTED: ${JSON.stringify({ echoed: key })}`)); const second = await service.createAiTask(contract, consent, newId()); await expect(service.runAiTask(second.id, newId(), consent)).rejects.toThrow('[redacted]');
  const message = (await service.task(second.id)).error; expect(message).toContain('PROVIDER_REJECTED'); expect(message).not.toContain(key); expect(message).not.toContain(JSON.stringify(key).slice(1, -1)); expect((await service.jobs()).drafts).toHaveLength(0);
});
it('does not replace an existing startup controller with a second concurrent run', async () => {
  const transport = vi.fn<AiTransport>(async () => '{"note":"One request"}'); const { service, repository } = await setup(transport); await authorize(service, 'synthetic-key'); const task = await service.createAiTask(contract, consent, newId()); const operationId = newId(); const put = repository.putRecord.bind(repository);
  let entered!: () => void; let release!: () => void; const waiting = new Promise<void>(resolve => { entered = resolve; }); const barrier = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(repository, 'putRecord').mockImplementation(async (record, options) => { if (options.operationId === `${operationId}:start`) { entered(); await barrier; } return put(record, options); });
  const first = service.runAiTask(task.id, operationId, consent); await waiting;
  try { await expect(service.runAiTask(task.id, newId(), consent)).rejects.toThrow('AI_TASK_STILL_RUNNING'); expect(transport).not.toHaveBeenCalled(); } finally { release(); await first; }
  expect(transport).toHaveBeenCalledOnce();
});
it('revalidates a capability request after its credential is revoked by another probe', async () => {
  const transport = vi.fn<AiTransport>(async () => { clearSessionCredential(); return 'OK'; }); const { service } = await setup(transport); await authorize(service, 'synthetic-probe-key'); const report = await service.detectCapabilities(config);
  expect(transport).toHaveBeenCalledOnce(); expect([report.text.status, report.structured.status]).toContain('failed');
});
it('binds a key to the full normalized endpoint and rejects changed endpoints before any request', async () => {
  const transport = vi.fn<AiTransport>(async () => 'OK'); const { service, repository } = await setup(transport);
  await service.saveConfig(config, newId()); await service.authorizeSessionCredential({ ...config, endpoint: 'https://EXAMPLE.test/v1/' }, 'synthetic-key');
  expect(hasSessionCredential((await repository.activeSpace())!, config)).toBe(true);
  await expect(service.detectCapabilities({ ...config, endpoint: 'https://example.test/other-v1' })).rejects.toThrow('SCOPE_MISMATCH');
  expect(transport).not.toHaveBeenCalled();
  await service.authorizeSessionCredential(config, 'synthetic-key'); await service.saveConfig({ ...config, endpoint: 'https://other.test/v1' }, newId());
  const task = await service.createAiTask(contract, consent, newId()); await expect(service.runAiTask(task.id, newId(), consent)).rejects.toThrow('CREDENTIAL_REQUIRED'); expect(transport).not.toHaveBeenCalled();
});
it('rejects a key after the active space or recovery epoch changes', async () => {
  const transport = vi.fn<AiTransport>(async () => 'OK'); const { service, repository, spaceId } = await setup(transport); await authorize(service, 'synthetic-key');
  const first = (await repository.activeSpace())!; const otherId = newId(); const other: Space = { ...newRecord('space', otherId, otherId), name: 'Other', example: true };
  await repository.executeMutation({ spaceId: otherId, operationId: newId(), writes: [{ store: 'spaces', key: otherId, record: other }], expectedRevisions: { [JSON.stringify(['spaces', otherId])]: null } });
  await activateSpace(repository, otherId, newId()); await expect(service.detectCapabilities(config)).rejects.toThrow('SCOPE_MISMATCH'); expect(transport).not.toHaveBeenCalled();
  await activateSpace(repository, spaceId, newId()); await service.authorizeSessionCredential(config, 'synthetic-key');
  const restored: Space = { ...first, recoveryEpoch: 'restored-generation' }; await repository.executeMutation({ spaceId, operationId: newId(), writes: [{ store: 'spaces', key: spaceId, record: restored }], expectedRevisions: { [JSON.stringify(['spaces', spaceId])]: first.revision } });
  await expect(service.detectCapabilities(config)).rejects.toThrow('SCOPE_MISMATCH'); expect(transport).not.toHaveBeenCalled();
});
it('rechecks queued text against a credential configured later without changing the input or sending it', async () => {
  const transport = vi.fn<AiTransport>(); const { service } = await setup(transport);
  const input = { ...contract, input: { text: 'User text includes later-synthetic-secret' } }; const task = await service.createAiTask(input, consent, newId());
  await authorize(service, 'later-synthetic-secret'); await expect(service.runAiTask(task.id, newId(), consent)).rejects.toThrow('INPUT_CONTAINS_SESSION_CREDENTIAL');
  expect(await service.task(task.id)).toMatchObject({ status: 'queued', contract: input }); expect(transport).not.toHaveBeenCalled();
});
it('reports explicitly aborted probes as cancelled and starts no transport for an already aborted signal', async () => {
  const transport = vi.fn<AiTransport>(); const { service } = await setup(transport); await authorize(service, 'synthetic-key');
  const controller = new AbortController(); controller.abort(new Error('AI_DETECTION_CANCELLED')); const report = await service.detectCapabilities(config, controller.signal);
  expect(report.text.status).toBe('cancelled'); expect(report.structured.status).toBe('cancelled'); expect(transport).not.toHaveBeenCalled();
});
it('can cancel and re-queue locally after clearing a key, while a new send still requires authorization', async () => {
  let started!: () => void; const called = new Promise<void>(resolve => { started = resolve; });
  const { service } = await setup(async (_config, _key, _input, signal) => { started(); return new Promise<string>((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true })); });
  await authorize(service, 'synthetic-key'); const task = await service.createAiTask(contract, consent, newId()); const run = service.runAiTask(task.id, newId(), consent); const rejected = expect(run).rejects.toThrow('CANCELLED');
  await called; clearSessionCredential(); await service.cancelAiTask(task.id, newId()); await rejected; await service.retryAiTask(task.id, newId());
  expect((await service.task(task.id)).status).toBe('queued'); await expect(service.runAiTask(task.id, newId(), consent)).rejects.toThrow('CREDENTIAL_REQUIRED');
});
it('isolates controllers for the same restored task ID in two spaces', async () => {
  let readyA!: () => void; let readyB!: () => void; let finishA!: (value: string) => void; let abortedA = false;
  const calledA = new Promise<void>(resolve => { readyA = resolve; }); const calledB = new Promise<void>(resolve => { readyB = resolve; });
  const a = await setup(async (_config, _key, _input, signal) => { readyA(); return new Promise<string>((resolve, reject) => { finishA = resolve; signal?.addEventListener('abort', () => { abortedA = true; reject(signal.reason); }, { once: true }); }); });
  const b = await setup(async (_config, _key, _input, signal) => { readyB(); return new Promise<string>((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true })); });
  await authorize(a.service, 'synthetic-a'); const task = await a.service.createAiTask(contract, consent, newId()); const runA = a.service.runAiTask(task.id, newId(), consent); await calledA;
  const copy: AiTask = { ...newRecord('aiTask', b.spaceId, task.id), contract, status: 'queued', attempt: 0, costStatus: 'unknown', error: null, draftId: null };
  await b.repository.putRecord(copy, { expectedRevision: null, operationId: newId() }); await authorize(b.service, 'synthetic-b');
  const runB = b.service.runAiTask(task.id, newId(), consent); const rejectedB = expect(runB).rejects.toThrow('CANCELLED'); await calledB; await b.service.cancelAiTask(task.id, newId()); await rejectedB;
  expect(abortedA).toBe(false); finishA('{"note":"A completes independently"}'); await runA; expect((await a.service.task(task.id)).status).toBe('awaitingReview'); expect((await b.service.task(task.id)).status).toBe('cancelled');
});
it('rejects missing consent and disallowed input fields before calling transport', async () => {
  const transport = vi.fn<AiTransport>(); const { service } = await setup(transport);
  await expect(service.createAiTask(contract, { allowed: false, fields: [] }, newId())).rejects.toThrow('CONSENT_REJECTED');
  await expect(service.createAiTask({ ...contract, fields: ['profile'] }, { allowed: true, fields: ['profile'] }, newId())).rejects.toThrow('CONSENT_REJECTED');
  expect(transport).not.toHaveBeenCalled();
});
it('separates real-request capability outcomes and leaves image/audio unsupported', async () => {
  const { service } = await setup(async (_config, _credential, input) => { if (input.structured) throw new Error('UNSUPPORTED_RESPONSE_FORMAT'); return 'OK'; });
  await authorize(service, 'synthetic-key'); const report = await service.detectCapabilities(config);
  expect(report.text.status).toBe('supported'); expect(report.structured.status).toBe('failed'); expect(report.image.status).toBe('unsupported'); expect(report.audio.status).toBe('unsupported');
});
it('keeps credentials in memory and returns only a handoff before any owning business confirmation', async () => {
  const { service, repository, spaceId } = await setup(async () => '{"note":"Needs owner review"}');
  await authorize(service, 'synthetic-session-key');
  const task = await service.createAiTask(contract, consent, newId()); const result = await service.runAiTask(task.id, newId(), consent);
  const draft = await service.draft(result.id); const handoff = await service.confirmAiDraft(draft.id, draft.revision, newId());
  expect(handoff).toMatchObject({ schemaVersion: 1, target: 'recipe', allowedFields: ['note'], reviewStatus: 'awaitingOwner' });
  const records = await repository.listRecords(spaceId); expect(records.some(record => ['recipe', 'recipeVersion', 'planRecord', 'mealRecord'].includes(record.kind))).toBe(false);
  expect(JSON.stringify(records)).not.toContain('synthetic-session-key'); expect((await service.task(task.id)).costStatus).toBe('unknown');
});
it('persists cancellation, retains the input and allows an explicit retry with a new operation ID', async () => {
  let started!: () => void; const called = new Promise<void>(resolve => { started = resolve; }); let attempts = 0;
  const { service } = await setup(async (_config, _credential, _input, signal) => {
    attempts += 1; if (attempts > 1) return '{"note":"Reviewed later"}'; started();
    return new Promise<string>((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });
  await authorize(service, 'synthetic-key');
  const task = await service.createAiTask(contract, consent, newId()); const operationId = newId(); const run = service.runAiTask(task.id, operationId, consent); const rejected = expect(run).rejects.toThrow('CANCELLED');
  await called; await service.cancelAiTask(task.id, newId()); await rejected;
  expect(await service.task(task.id)).toMatchObject({ status: 'cancelled', contract });
  const retryId = newId(); expect(retryId).not.toBe(operationId); await service.retryAiTask(task.id, retryId); await service.runAiTask(task.id, `${retryId}:request`, consent);
  expect(await service.task(task.id)).toMatchObject({ status: 'awaitingReview', attempt: 2, contract });
});
it('marks malformed and credential-echoing output as failed without publishing a draft', async () => {
  const { service } = await setup(async () => '{"note":"synthetic-key"}'); await authorize(service, 'synthetic-key');
  const task = await service.createAiTask(contract, consent, newId()); await expect(service.runAiTask(task.id, newId(), consent)).rejects.toThrow('CONTAINS_SESSION_CREDENTIAL'); expect((await service.jobs()).drafts).toHaveLength(0);
});
it('checks consent again at send time and rejects old credential echoes after a key rotation', async () => {
  const transport = vi.fn<AiTransport>(async (_config, credential) => { clearSessionCredential(); await service.authorizeSessionCredential(config, 'new-synthetic-key'); return JSON.stringify({ note: credential }); });
  const { service, repository, spaceId } = await setup(transport); await authorize(service, 'old-synthetic-key');
  const task = await service.createAiTask(contract, consent, newId());
  await expect(service.runAiTask(task.id, newId(), { allowed: false, fields: [] })).rejects.toThrow('CONSENT_REJECTED'); expect(transport).not.toHaveBeenCalled(); expect((await service.task(task.id)).status).toBe('queued');
  await expect(service.runAiTask(task.id, newId(), consent)).rejects.toThrow('CONTAINS_SESSION_CREDENTIAL'); expect((await service.jobs()).drafts).toHaveLength(0); expect(JSON.stringify(await repository.listRecords(spaceId))).not.toContain('old-synthetic-key');
});
it('marks a timed-out request as failed while retaining its selected input for an explicit retry', async () => {
  let started!: () => void; const called = new Promise<void>(resolve => { started = resolve; });
  const { service } = await setup(async (_config, _credential, _input, signal) => { started(); return new Promise<string>((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true })); });
  await authorize(service, 'synthetic-key'); const task = await service.createAiTask(contract, consent, newId());
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try { const run = service.runAiTask(task.id, newId(), consent); const rejected = expect(run).rejects.toThrow('AI_REQUEST_TIMEOUT_60S'); await called; await vi.advanceTimersByTimeAsync(60001); await rejected; expect(await service.task(task.id)).toMatchObject({ status: 'failed', contract, attempt: 1, error: expect.stringContaining('AI_REQUEST_TIMEOUT_60S') }); expect((await service.jobs()).drafts).toHaveLength(0); } finally { vi.useRealTimers(); }
});
