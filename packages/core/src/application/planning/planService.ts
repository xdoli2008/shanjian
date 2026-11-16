import type { Recipe, RecipeVersion } from '../../domain/recipe';
import type { Profile, AiDraftHandoff } from '../../domain/types';
import { isObject, isRevisionedRecord } from '../../domain/types';
import { newRecord } from '../../domain/ids';
import { addDays, isIsoDate } from '../../domain/derive';
import { knownQuantity, isQuantity } from '../../domain/quantity';
import type { PlanDraft, PlanEntry, PlanGenerationInput, PlanItemInput } from '../../domain/planning';
import { mealSlots } from '../../domain/planning';
import { isPlanEntry } from '../../domain/planning';
export { isPlanEntry } from '../../domain/planning';
import type { ShoppingDiff } from '../../domain/shopping';
import { approvedShoppingRecords, previewPlanShoppingDiffs } from '../shopping/planShopping';
import { GoalService, snapshotGoalForFact } from '../goals/goalService';
import { RecipeService } from '../recipes/recipeService';
import type { Repository } from '@shanjian/core/ports/repository';
import { factPlan, idResult } from '../factPlan';
import { nextPlanLedger } from './planLedger';
export interface PlanningFacts { recipes: Recipe[]; versions: RecipeVersion[]; entries: PlanEntry[] }
export type PlanDraftResult = { status: 'ready' | 'candidate_shortage'; generatorKind: 'conditional-random'; items: PlanItemInput[]; reasons: string[] };
export function isPlanDraft(value: unknown): value is PlanDraft {
  return isRevisionedRecord(value) && value.kind === 'planTemplate' && isObject(value) && (value.templateKind === 'draft' || value.templateKind === 'template') && Array.isArray(value.items)
    && typeof value.anchorDate === 'string' && typeof value.name === 'string' && (value.status === 'awaitingReview' || value.status === 'applied') && Array.isArray(value.reasons);
}
export function recipePlanInput(version: RecipeVersion, date: string, slot: PlanItemInput['slot'], servings: number): PlanItemInput {
  return { date, slot, itemKind: 'recipe', name: version.name, versionRef: { recipeId: version.recipeId, versionId: version.id, contentHash: version.contentHash }, batchId: null, servings, amount: knownQuantity(servings, 'serving'), note: '' };
}
export function generatePlanDraft(input: PlanGenerationInput, facts: PlanningFacts): PlanDraftResult {
  if (!isIsoDate(input.startDate) || !Number.isInteger(input.days) || input.days < 1 || input.days > 31 || !input.slots.length || input.slots.some(slot => !mealSlots.includes(slot)) || !Number.isFinite(input.servings) || input.servings <= 0
    || input.maxMinutes !== null && (!Number.isFinite(input.maxMinutes) || input.maxMinutes < 0)) throw new Error('INVALID_PLAN_GENERATION_INPUT');
  const reasons: string[] = []; const items: PlanItemInput[] = []; const used = new Set<string>();
  const candidates = facts.versions.filter(version => facts.recipes.some(recipe => recipe.id === version.recipeId && !recipe.archived && recipe.currentVersionId === version.id))
    .filter(version => !version.ingredients.some(item => input.exclusions.some(excluded => item.name.toLocaleLowerCase().includes(excluded.toLocaleLowerCase()))))
    .filter(version => version.equipment.every(tool => input.equipment.includes(tool)))
    .filter(version => input.maxMinutes === null || version.minutes !== null && version.minutes <= input.maxMinutes);
  for (let day = 0; day < input.days; day += 1) for (const slot of input.slots) {
    const date = addDays(input.startDate, day);
    if (facts.entries.some(entry => entry.date === date && entry.slot === slot && entry.status !== 'cancelled')) { reasons.push(`existing-preserved:${date}:${slot}`); continue; }
    const available = candidates.filter(version => input.allowRepeats || !used.has(version.recipeId));
    if (!available.length) { reasons.push(`candidate-shortage:${date}:${slot}: check exclusions, equipment, time or explicitly allow repeats`); continue; }
    const random = crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
    const version = available[Math.floor(random * available.length)]; used.add(version.recipeId); items.push(recipePlanInput(version, date, slot, input.servings));
  }
  reasons.push('nutrition-goal-unverified: confirm nutritional coverage separately; missing values are not zero');
  return { status: reasons.some(reason => reason.startsWith('candidate-shortage')) ? 'candidate_shortage' : 'ready', generatorKind: 'conditional-random', items, reasons };
}
export function planInputFromHandoff(handoff: AiDraftHandoff, initial: { date: string; slot: string; versionId: string; servings: string; name: string; note: string }) {
  if (handoff.target !== 'plan' || handoff.schemaVersion !== 1 || handoff.reviewStatus !== 'awaitingOwner') throw new Error('AI_PLAN_HANDOFF_INVALID');
  const result = { ...initial };
  for (const [key, value] of Object.entries(handoff.payload)) {
    if (!handoff.allowedFields.includes(key) || !['date', 'slot', 'versionId', 'servings', 'note'].includes(key)) throw new Error(`AI_PLAN_FIELD_REJECTED:${key}`);
    if (key === 'servings' && typeof value === 'number' && value > 0) result.servings = String(value);
    else if (key !== 'servings' && typeof value === 'string') Object.assign(result, { [key]: value });
    else throw new Error(`AI_PLAN_FIELD_INVALID:${key}`);
  }
  return result;
}
export class PlanService {
  constructor(readonly repository: Repository, readonly spaceId: string) {}
  async list(): Promise<PlanEntry[]> { return (await this.repository.listRecords(this.spaceId, 'planRecord')).map(record => { if (!isPlanEntry(record)) throw new Error(`INVALID_PLAN_ENTRY:${record.id}`); return record; }); }
  async drafts(): Promise<PlanDraft[]> { return (await this.repository.listRecords(this.spaceId, 'planTemplate')).map(record => { if (!isPlanDraft(record)) throw new Error(`INVALID_PLAN_DRAFT:${record.id}`); return record; }); }
  private async validate(input: PlanItemInput, profile: Profile | null): Promise<void> {
    if (!isIsoDate(input.date) || !mealSlots.includes(input.slot) || !input.name.trim() || !Number.isFinite(input.servings) || input.servings <= 0 || !isQuantity(input.amount)) throw new Error('INVALID_PLAN_ITEM');
    if (input.itemKind === 'recipe') {
      if (!input.versionRef) throw new Error('PLAN_RECIPE_VERSION_REQUIRED');
      const catalog = await new RecipeService(this.repository, this.spaceId).catalog(); const version = catalog.versions.find(item => item.id === input.versionRef!.versionId && item.recipeId === input.versionRef!.recipeId && item.contentHash === input.versionRef!.contentHash);
      if (!version || !catalog.recipes.some(recipe => recipe.id === version.recipeId && !recipe.archived)) throw new Error('PLAN_RECIPE_VERSION_MISSING_OR_ARCHIVED');
      if (profile && version.ingredients.some(item => profile.exclusions.some(excluded => item.name.toLocaleLowerCase().includes(excluded.toLocaleLowerCase())))) throw new Error('PLAN_EXCLUDED_INGREDIENT');
    } else if (input.itemKind === 'leftover') {
      const batch = input.batchId ? await this.repository.getRecord(this.spaceId, 'cookingBatch', input.batchId) : null;
      if (!isObject(batch) || typeof batch.remainingServings !== 'number' || batch.remainingServings < input.servings) throw new Error('PLAN_LEFTOVER_BATCH_INSUFFICIENT');
    } else if (!['simple', 'eating-out'].includes(input.itemKind)) throw new Error('PLAN_ITEM_KIND_INVALID');
  }
  async previewChange(input: PlanItemInput, entryId: string): Promise<ShoppingDiff[]> {
    const ledger = await nextPlanLedger(this.repository, this.spaceId); const entries = await this.list(); const previous = entries.find(entry => entry.id === entryId);
    await this.validate(input, await this.repository.profile(this.spaceId));
    if (previous && (previous.status !== 'planned' || previous.locked)) throw new Error('PLAN_LOCKED_EXECUTED_OR_MISSING');
    const virtual: PlanEntry = { ...(previous ?? newRecord('planRecord', this.spaceId, entryId)), ...input, revision: (previous?.revision ?? 0) + 1, status: 'planned', locked: false, goalSnapshotId: previous?.goalSnapshotId ?? null };
    return previewPlanShoppingDiffs(this.repository, this.spaceId, [...entries.filter(entry => entry.id !== entryId), virtual], ledger.revision || null);
  }
  async prepareConfirmedChanges(changes: { entryId: string; input: PlanItemInput; expectedRevision: number }[], shoppingApproval: ShoppingDiff[]) {
    if (!changes.length || new Set(changes.map(change => change.entryId)).size !== changes.length) throw new Error('PLAN_CHANGES_EMPTY_OR_DUPLICATE');
    const ledger = await nextPlanLedger(this.repository, this.spaceId); const entries = await this.list(); const profile = await this.repository.profile(this.spaceId);
    const updated: PlanEntry[] = [];
    for (const change of changes) {
      const entry = entries.find(item => item.id === change.entryId);
      if (!entry || entry.status !== 'planned' || entry.locked || entry.date !== change.input.date || entry.slot !== change.input.slot) throw new Error('PLAN_LOCKED_EXECUTED_OR_SCOPE_CHANGED');
      await this.validate(change.input, profile); updated.push({ ...entry, ...change.input });
    }
    const after = entries.map(entry => { const change = updated.find(item => item.id === entry.id); return change ? { ...change, revision: entry.revision + 1 } : entry; });
    const shopping = await approvedShoppingRecords(this.repository, this.spaceId, after, ledger.revision || null, shoppingApproval);
    return factPlan(this.spaceId, [...updated, ledger, ...shopping], { ids: updated.map(entry => entry.id) }, Object.fromEntries(changes.map(change => [change.entryId, change.expectedRevision])));
  }
  async previewCancellation(entryId: string): Promise<ShoppingDiff[]> {
    const ledger = await nextPlanLedger(this.repository, this.spaceId); const entries = await this.list();
    return previewPlanShoppingDiffs(this.repository, this.spaceId, entries.map(entry => entry.id === entryId ? { ...entry, status: 'cancelled', revision: entry.revision + 1 } : entry), ledger.revision || null);
  }
  async saveEntry(input: PlanItemInput, operationId: string, existing?: { id: string; expectedRevision: number }, options: { entryId?: string; shoppingApproval?: ShoppingDiff[] } = {}): Promise<{ id: string }> {
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'plan.save-entry@1', intent: { input, existing: existing ?? null, entryId: options.entryId ?? null, shoppingApproval: options.shoppingApproval ?? null }, parseResult: idResult, build: async () => {
      const ledger = await nextPlanLedger(this.repository, this.spaceId); const entries = await this.list();
      await this.validate(input, await this.repository.profile(this.spaceId));
      const previous = existing ? entries.find(item => item.id === existing.id) : null;
      if (!existing && options.entryId && entries.some(entry => entry.id === options.entryId)) throw new Error('PLAN_ENTRY_ID_ALREADY_EXISTS');
      if (existing && (!previous || previous.status !== 'planned' || previous.locked)) throw new Error('PLAN_LOCKED_EXECUTED_OR_MISSING');
      const goal = await new GoalService(this.repository, this.spaceId).getGoalForDate(input.date); const snapshot = goal ? snapshotGoalForFact(goal, input.date) : null;
      const entry: PlanEntry = { ...(previous ?? newRecord('planRecord', this.spaceId, options.entryId)), ...structuredClone(input), status: 'planned', locked: false, goalSnapshotId: snapshot?.id ?? null };
      const after = [...entries.filter(item => item.id !== entry.id), { ...entry, revision: (previous?.revision ?? 0) + 1 }];
      const shopping = await approvedShoppingRecords(this.repository, this.spaceId, after, ledger.revision || null, options.shoppingApproval);
      return factPlan(this.spaceId, [entry, ...(snapshot ? [snapshot] : []), ledger, ...shopping], { id: entry.id }, existing ? { [existing.id]: existing.expectedRevision } : {});
    } }); return result.result;
  }
  async replacePlanEntry(entryId: string, candidate: PlanItemInput, expectedRevision: number, operationId: string, shoppingApproval?: ShoppingDiff[]) {
    const previous = (await this.list()).find(item => item.id === entryId);
    if (!previous || candidate.date !== previous.date || candidate.slot !== previous.slot) throw new Error('PLAN_REPLACEMENT_SCOPE_MISMATCH');
    return this.saveEntry(candidate, operationId, { id: entryId, expectedRevision }, { shoppingApproval });
  }
  async setState(id: string, patch: { locked?: boolean; status?: 'cancelled' }, expectedRevision: number, operationId: string, shoppingApproval?: ShoppingDiff[]) {
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'plan.state@1', intent: { id, patch, expectedRevision, shoppingApproval: shoppingApproval ?? null }, parseResult: idResult, build: async () => {
      const ledger = await nextPlanLedger(this.repository, this.spaceId); const entries = await this.list(); const entry = entries.find(item => item.id === id);
      if (!entry || entry.status !== 'planned' || patch.status && entry.locked) throw new Error('PLAN_LOCKED_EXECUTED_OR_MISSING');
      const shopping = patch.status ? await approvedShoppingRecords(this.repository, this.spaceId, entries.map(item => item.id === id ? { ...item, ...patch, revision: item.revision + 1 } : item), ledger.revision || null, shoppingApproval) : [];
      return factPlan(this.spaceId, [{ ...entry, ...patch } as PlanEntry, ledger, ...shopping], { id }, { [id]: expectedRevision });
    } }); return result.result;
  }
  async saveGeneratedDraft(result: PlanDraftResult, startDate: string, operationId: string) {
    if (result.status !== 'ready' || !result.items.length) throw new Error(`PLAN_CANDIDATE_SHORTAGE:${result.reasons.join('; ')}`);
    const receipt = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'plan.create-draft@1', intent: { result, startDate }, parseResult: idResult, build: async () => {
      const draft: PlanDraft = { ...newRecord('planTemplate', this.spaceId), templateKind: 'draft', name: '', anchorDate: startDate, items: structuredClone(result.items), status: 'awaitingReview', generatorKind: 'conditional-random', reasons: result.reasons };
      return factPlan(this.spaceId, [draft], { id: draft.id });
    } }); return receipt.result;
  }
  async previewDraft(draftId: string) {
    const ledger = await nextPlanLedger(this.repository, this.spaceId); const entries = await this.list(); const draft = (await this.drafts()).find(item => item.id === draftId);
    if (!draft || draft.templateKind !== 'draft' || draft.status !== 'awaitingReview') throw new Error('PLAN_DRAFT_UNAVAILABLE');
    const additions: PlanEntry[] = draft.items.map((input, index) => ({ ...newRecord('planRecord', this.spaceId, `${draft.id}:${index}`), ...input, revision: 1, status: 'planned', locked: false, goalSnapshotId: null }));
    return previewPlanShoppingDiffs(this.repository, this.spaceId, [...entries, ...additions], ledger.revision || null);
  }
  async applyPlanDraft(draftId: string, expectedRevision: number, operationId: string, shoppingApproval?: ShoppingDiff[]) {
    const receipt = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'plan.apply-draft@1', intent: { draftId, expectedRevision, shoppingApproval: shoppingApproval ?? null }, parseResult: idResult, build: async () => {
      const ledger = await nextPlanLedger(this.repository, this.spaceId);
      const draft = (await this.drafts()).find(item => item.id === draftId); if (!draft || draft.templateKind !== 'draft' || draft.status !== 'awaitingReview') throw new Error('PLAN_DRAFT_UNAVAILABLE');
      const entries = await this.list(); const records = []; const profile = await this.repository.profile(this.spaceId); const goalService = new GoalService(this.repository, this.spaceId);
      const additions: PlanEntry[] = [];
      for (const [index, input] of draft.items.entries()) {
        await this.validate(input, profile);
        if (entries.some(entry => entry.date === input.date && entry.slot === input.slot && entry.status !== 'cancelled')) throw new Error(`PLAN_CHANGED_SINCE_PREVIEW:${input.date}:${input.slot}`);
        const goal = await goalService.getGoalForDate(input.date); const snapshot = goal ? snapshotGoalForFact(goal, input.date) : null;
        const entry: PlanEntry = { ...newRecord('planRecord', this.spaceId, `${draft.id}:${index}`), ...input, status: 'planned', locked: false, goalSnapshotId: snapshot?.id ?? null }; records.push(entry); additions.push({ ...entry, revision: 1 }); if (snapshot) records.push(snapshot);
      }
      records.push({ ...draft, status: 'applied' } as PlanDraft);
      records.push(ledger, ...await approvedShoppingRecords(this.repository, this.spaceId, [...entries, ...additions], ledger.revision || null, shoppingApproval));
      return factPlan(this.spaceId, records, { id: draftId }, { [draftId]: expectedRevision });
    } }); return receipt.result;
  }
  async saveTemplate(name: string, startDate: string, entries: PlanEntry[], operationId: string) {
    if (!name.trim() || !entries.length) throw new Error('PLAN_TEMPLATE_NAME_AND_ITEMS_REQUIRED');
    const receipt = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'plan.template@1', intent: { name, startDate, entries }, parseResult: idResult, build: async () => {
      const items: PlanItemInput[] = entries.filter(entry => entry.status !== 'cancelled').map(({ date, slot, itemKind, name, versionRef, batchId, servings, amount, note }) => ({ date, slot, itemKind, name, versionRef, batchId, servings, amount, note }));
      const record: PlanDraft = { ...newRecord('planTemplate', this.spaceId), templateKind: 'template', name, anchorDate: startDate, items, status: 'awaitingReview', generatorKind: 'template', reasons: [] };
      return factPlan(this.spaceId, [record], { id: record.id });
    } }); return receipt.result;
  }
  async copyTemplate(templateId: string, startDate: string, servings: number, operationId: string) {
    const template = (await this.drafts()).find(item => item.id === templateId && item.templateKind === 'template'); if (!template || !isIsoDate(startDate) || !Number.isFinite(servings) || servings <= 0) throw new Error('PLAN_TEMPLATE_COPY_INVALID');
    const shift = (Date.parse(`${startDate}T12:00:00Z`) - Date.parse(`${template.anchorDate}T12:00:00Z`)) / 86400000;
    const items = template.items.map(item => ({ ...structuredClone(item), date: addDays(item.date, shift), servings, amount: item.itemKind === 'recipe' || item.itemKind === 'leftover' ? knownQuantity(servings, 'serving') : item.amount }));
    return this.saveGeneratedDraft({ status: 'ready', generatorKind: 'conditional-random', items, reasons: ['template-copy: new dates and goal snapshots; executed/locked/bought states are not copied'] }, startDate, operationId);
  }
}
