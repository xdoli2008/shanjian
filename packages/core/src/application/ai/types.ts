import type { AiDraftHandoff, JsonValue, RevisionedRecord } from '../../domain/types';
export interface AiConfig { endpoint: string; model: string }
export type Capability = { status: 'supported' | 'failed' | 'cancelled' | 'unverified' | 'unsupported'; detail: string };
export interface CapabilityReport { text: Capability; structured: Capability; image: Capability; audio: Capability }
export interface AiTaskContract { taskType: 'recipe.rewrite' | 'plan.suggest' | 'meal.estimate'; target: AiDraftHandoff['target']; fields: string[]; allowedFields: string[]; input: { text: string }; sourceRefs: string[] }
export interface SendConsent { allowed: boolean; fields: string[] }
export interface AiTask extends RevisionedRecord { kind: 'aiTask'; contract: AiTaskContract; status: 'queued' | 'running' | 'failed' | 'cancelled' | 'awaitingReview'; attempt: number; error: string | null; costStatus: 'unknown'; draftId: string | null }
export interface AiDraft extends RevisionedRecord { kind: 'aiDraft'; taskId: string; target: AiDraftHandoff['target']; allowedFields: string[]; payload: { [key: string]: JsonValue }; sourceRefs: string[]; status: 'awaitingReview' | 'handedOff' }
export type AiTransport = (config: AiConfig, credential: string, input: { text: string; structured: boolean; allowedFields?: string[] }, signal?: AbortSignal) => Promise<string>;
