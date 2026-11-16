import type { RevisionedRecord, QuantityState } from '../../domain/types';
import { canonicalJson, isObject, isRevisionedRecord } from '../../domain/types';
import { newRecord, recordKey } from '../../domain/ids';
import { addDays, isIsoDate } from '../../domain/derive';
import { isPlanEntry, mealSlots } from '../../domain/planning';
import type { PlanEntry } from '../../domain/planning';
import { isKnown, isQuantity, knownQuantity, scaleQuantity, sumQuantities } from '../../domain/quantity';
import type { MealBoundary, ShoppingCycle, ShoppingDemand, ShoppingDemandRow, ShoppingDiff, ShoppingDisplayRow, ShoppingFact, ShoppingFrequency, ShoppingList } from '../../domain/shopping';
import type { RecipeCatalog } from '../recipes/recipeService';
import { RecipeService } from '../recipes/recipeService';
import { planLedgerCheck } from '../planning/planLedger';
import type { Repository } from '@shanjian/core/ports/repository';
import { factPlan, idResult } from '../factPlan';
export const boundaryKey = (boundary: MealBoundary): string => `${boundary.date}:${mealSlots.indexOf(boundary.slot)}`;
export function nextBoundary(boundary: MealBoundary): MealBoundary { const index = mealSlots.indexOf(boundary.slot); return index < mealSlots.length - 1 ? { ...boundary, slot: mealSlots[index + 1] } : { date: addDays(boundary.date, 1), slot: 'breakfast' }; }
export function cycleRanges(start: MealBoundary, end: MealBoundary, frequency: ShoppingFrequency, weekdays: number[]): { start: MealBoundary; end: MealBoundary }[] {
  if (!isIsoDate(start.date) || !isIsoDate(end.date) || !mealSlots.includes(start.slot) || !mealSlots.includes(end.slot) || boundaryKey(start) >= boundaryKey(end) || !['daily', 'every-2-days', 'every-3-days', 'weekly-fixed-day'].includes(frequency)
    || frequency === 'weekly-fixed-day' && (!weekdays.length || weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6))) throw new Error('INVALID_SHOPPING_RANGE');
  const result = []; let cursor = start;
  for (let count = 0; boundaryKey(cursor) < boundaryKey(end); count += 1) {
    if (count > 366) throw new Error('SHOPPING_RANGE_TOO_LONG');
    let date = addDays(cursor.date, frequency === 'every-2-days' ? 2 : frequency === 'every-3-days' ? 3 : 1);
    if (frequency === 'weekly-fixed-day') while (!weekdays.includes(new Date(`${date}T12:00:00Z`).getUTCDay())) date = addDays(date, 1);
    const next: MealBoundary = { date, slot: cursor.slot }; const stop = boundaryKey(next) > boundaryKey(end) ? end : next;
    result.push({ start: cursor, end: stop }); cursor = stop;
  }
  return result;
}
const normalize = (name: string) => name.trim().toLocaleLowerCase();
export function demandKey(name: string, unit: string, state: ShoppingDemandRow['state']): string { return JSON.stringify([normalize(name), unit, state]); }
function normalizedQuantity(quantity: QuantityState): { quantity: QuantityState; proof: string } {
  if (quantity.unit === 'kg') return { quantity: { ...scaleQuantity(quantity, 1000), unit: 'g' }, proof: 'metric-mass: 1 kg = 1000 g; same preparation state' };
  if (quantity.unit === 'l' || quantity.unit === 'L') return { quantity: { ...scaleQuantity(quantity, 1000), unit: 'ml' }, proof: 'metric-volume: 1 l = 1000 ml; same preparation state' };
  return { quantity: structuredClone(quantity), proof: `identity-unit:${quantity.unit}; no mass/volume/count or raw/cooked/dry conversion` };
}
export function collectShoppingDemand(entries: readonly PlanEntry[], cycle: ShoppingCycle, catalog: RecipeCatalog): ShoppingDemand {
  const rows = new Map<string, ShoppingDemandRow>(); const covered = entries.filter(entry => entry.status === 'planned' && boundaryKey(entry) >= boundaryKey(cycle.start) && boundaryKey(entry) < boundaryKey(cycle.end));
  for (const entry of covered) {
    if (entry.itemKind === 'eating-out' || entry.itemKind === 'leftover') continue;
    const version = entry.versionRef ? catalog.versions.find(item => item.id === entry.versionRef!.versionId && item.contentHash === entry.versionRef!.contentHash && item.recipeId === entry.versionRef!.recipeId) : null;
    if (entry.itemKind === 'recipe' && !version) throw new Error(`SHOPPING_RECIPE_VERSION_MISSING:${entry.id}`);
    const ingredients = version ? version.ingredients.map(item => ({ ...item, quantity: version.servings.kind === 'known' ? scaleQuantity(item.quantity, entry.servings / version.servings.value) : { kind: 'insufficient-data' as const, unit: item.quantity.unit, missingReasons: ['base-servings-unknown'] } })) : [{ id: 'simple', name: entry.name, state: 'unspecified' as const, quantity: entry.amount }];
    for (const ingredient of ingredients) {
      const normalized = normalizedQuantity(ingredient.quantity); const key = demandKey(ingredient.name, normalized.quantity.unit, ingredient.state);
      const source = { planId: entry.id, date: entry.date, slot: entry.slot, versionRef: entry.versionRef, ingredientId: ingredient.id, quantity: normalized.quantity };
      const previous = rows.get(key);
      if (previous) { previous.sourceRefs.push(source); previous.conversionProofs = [...new Set([...previous.conversionProofs, normalized.proof])]; previous.quantity = sumQuantities(previous.sourceRefs.map(item => item.quantity), previous.unit); }
      else rows.set(key, { key, name: ingredient.name, state: ingredient.state, unit: normalized.quantity.unit, quantity: normalized.quantity, sourceRefs: [source], conversionProofs: [normalized.proof] });
    }
  }
  return { cycleId: cycle.id, rows: [...rows.values()].sort((a, b) => a.key.localeCompare(b.key)), coveredEntryIds: covered.map(entry => entry.id).sort(), planRevisions: Object.fromEntries(covered.map(entry => [entry.id, entry.revision])) };
}
export function deductQuantity(demand: QuantityState, existing: QuantityState | null): QuantityState {
  if (!existing) return structuredClone(demand);
  if (demand.unit !== existing.unit || (!isKnown(existing) && existing.kind !== 'interval') || (!isKnown(demand) && demand.kind !== 'interval')) return { kind: 'insufficient-data', unit: demand.unit, missingReasons: [`demand:${demand.kind}`, `existing:${existing.kind}`, ...(demand.unit !== existing.unit ? ['unit-mismatch'] : [])] };
  const lower = Math.max(0, (isKnown(demand) ? demand.value : demand.lower) - (isKnown(existing) ? existing.value : existing.upper));
  const upper = Math.max(0, (isKnown(demand) ? demand.value : demand.upper) - (isKnown(existing) ? existing.value : existing.lower));
  return demand.kind === 'interval' || existing.kind === 'interval' ? { kind: 'interval', lower, upper, unit: demand.unit } : knownQuantity(lower, demand.unit);
}
export function shoppingRows(demand: ShoppingDemand, facts: ShoppingFact[]): ShoppingDisplayRow[] {
  const rows = new Map(demand.rows.map(row => [row.key, structuredClone(row)]));
  const active = facts.filter(fact => fact.active && fact.cycleId === demand.cycleId);
  for (const fact of active) if (!rows.has(fact.rowKey) && (fact.kind === 'shoppingBoughtFact' || fact.kind === 'shoppingManualFact' || fact.kind === 'shoppingDeferredFact')) rows.set(fact.rowKey, { key: fact.rowKey, name: fact.name, state: fact.state, unit: fact.quantity.unit, quantity: fact.kind === 'shoppingManualFact' ? fact.quantity : { kind: 'not-recorded', unit: fact.quantity.unit }, sourceRefs: [], conversionProofs: [] });
  return [...rows.values()].map(row => {
    const related = active.filter(fact => fact.rowKey === row.key); const existing = related.find(fact => fact.kind === 'shoppingExistingFact')?.quantity ?? null;
    const bought = related.find(fact => fact.kind === 'shoppingBoughtFact')?.quantity ?? null; const manual = related.some(fact => fact.kind === 'shoppingManualFact'); const deferred = related.some(fact => fact.kind === 'shoppingDeferredFact');
    return { ...row, existing, bought, toBuy: deductQuantity(deductQuantity(row.quantity, existing), bought), manual,
      status: bought && !row.sourceRefs.length && !manual ? 'bought_pending_arrangement' as const : deferred ? 'deferred' as const : bought ? 'bought' as const : manual ? 'manual' as const : 'needed' as const };
  }).sort((a, b) => a.key.localeCompare(b.key));
}
export function recomputeShoppingDiff(previous: ShoppingList, demand: ShoppingDemand, facts: ShoppingFact[] = [], sourceLedgerRevision: number | null = null): ShoppingDiff {
  const before = new Map(previous.demand.rows.map(row => [row.key, row])); const after = new Map(demand.rows.map(row => [row.key, row]));
  return { cycleId: previous.cycleId, expectedRevision: previous.revision, demand, added: demand.rows.filter(row => !before.has(row.key)).map(row => row.key), removed: previous.demand.rows.filter(row => !after.has(row.key)).map(row => row.key),
    changed: demand.rows.filter(row => before.has(row.key) && canonicalJson(row) !== canonicalJson(before.get(row.key))).map(row => row.key), rows: shoppingRows(demand, facts), sourceLedgerRevision };
}
export function isShoppingCycle(value: unknown): value is ShoppingCycle {
  if (!isRevisionedRecord(value) || value.kind !== 'shoppingCycle' || !isObject(value) || !isObject(value.start) || !isObject(value.end)) return false;
  const start = value.start; const end = value.end;
  return typeof start.date === 'string' && isIsoDate(start.date) && typeof end.date === 'string' && isIsoDate(end.date) && mealSlots.some(slot => slot === start.slot) && mealSlots.some(slot => slot === end.slot) && typeof value.closed === 'boolean';
}
export function isShoppingList(value: unknown): value is ShoppingList { return isRevisionedRecord(value) && value.kind === 'shoppingList' && isObject(value) && typeof value.cycleId === 'string' && isObject(value.demand) && Array.isArray(value.demand.rows); }
export function isShoppingFact(value: unknown): value is ShoppingFact { return isRevisionedRecord(value) && ['shoppingExistingFact', 'shoppingBoughtFact', 'shoppingManualFact', 'shoppingDeferredFact'].includes(value.kind) && isObject(value) && typeof value.cycleId === 'string' && typeof value.rowKey === 'string' && typeof value.name === 'string' && isQuantity(value.quantity) && typeof value.active === 'boolean'; }
export class ShoppingService {
  constructor(readonly repository: Repository, readonly spaceId: string) {}
  async state() {
    const records = await this.repository.listRecords(this.spaceId);
    if (records.some(record => record.kind === 'shoppingCycle' && !isShoppingCycle(record) || record.kind === 'shoppingList' && !isShoppingList(record) || ['shoppingExistingFact', 'shoppingBoughtFact', 'shoppingManualFact', 'shoppingDeferredFact'].includes(record.kind) && !isShoppingFact(record))) throw new Error('SHOPPING_DATA_INVALID');
    return { cycles: records.filter(isShoppingCycle), lists: records.filter(isShoppingList), facts: records.filter(isShoppingFact), ledgerRevision: records.find(record => record.kind === 'moduleState' && record.id === 'plan-index')?.revision ?? null };
  }
  async createCycles(input: { start: MealBoundary; end: MealBoundary; frequency: ShoppingFrequency; weekdays: number[] }, operationId: string): Promise<{ ids: string[] }> {
    const ranges = cycleRanges(input.start, input.end, input.frequency, input.weekdays);
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'shopping.cycles@1', intent: input, parseResult: value => { if (!isObject(value) || !Array.isArray(value.ids) || !value.ids.every(id => typeof id === 'string')) throw new Error('SHOPPING_RECEIPT_INVALID'); return { ids: value.ids as string[] }; }, build: async () => {
      const existing = await this.state(); const records: RevisionedRecord[] = []; const ids = [];
      for (const range of ranges) {
        if (existing.cycles.some(cycle => !cycle.closed && boundaryKey(cycle.start) < boundaryKey(range.end) && boundaryKey(range.start) < boundaryKey(cycle.end))) throw new Error('SHOPPING_CYCLE_OVERLAP: close or reuse the existing cycle.');
        const cycle: ShoppingCycle = { ...newRecord('shoppingCycle', this.spaceId), ...range, frequency: input.frequency, weekdays: input.weekdays, purchaseDate: range.start.date, closed: false };
        const list: ShoppingList = { ...newRecord('shoppingList', this.spaceId, cycle.id), cycleId: cycle.id, demand: { cycleId: cycle.id, rows: [], coveredEntryIds: [], planRevisions: {} }, appliedAt: null }; records.push(cycle, list); ids.push(cycle.id);
      }
      return factPlan(this.spaceId, records, { ids });
    } }); return result.result;
  }
  async preview(cycleId: string, entries?: PlanEntry[]): Promise<ShoppingDiff> {
    const state = await this.state(); const cycle = state.cycles.find(item => item.id === cycleId); const list = state.lists.find(item => item.cycleId === cycleId);
    if (!cycle || !list) throw new Error('SHOPPING_CYCLE_MISSING');
    if (cycle.closed) throw new Error('SHOPPING_CYCLE_CLOSED: create a new cycle for new demand; this cycle keeps historical purchase corrections only.');
    const plans = entries ?? (await this.repository.listRecords(this.spaceId, 'planRecord')).map(record => { if (!isPlanEntry(record)) throw new Error('INVALID_PLAN_ENTRY'); return record; });
    const demand = collectShoppingDemand(plans, cycle, await new RecipeService(this.repository, this.spaceId).catalog());
    return recomputeShoppingDiff(list, demand, state.facts, state.ledgerRevision);
  }
  async applyShoppingDiff(cycleId: string, diff: ShoppingDiff, expectedRevision: number, operationId: string) {
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'shopping.apply-diff@1', intent: { cycleId, diff, expectedRevision }, parseResult: idResult, build: async () => {
      if (diff.cycleId !== cycleId || diff.expectedRevision !== expectedRevision || canonicalJson(await this.preview(cycleId)) !== canonicalJson(diff)) throw new Error('SHOPPING_CHANGED_REVIEW_AGAIN');
      const state = await this.state(); const list = state.lists.find(item => item.cycleId === cycleId); const cycle = state.cycles.find(item => item.id === cycleId);
      if (!list || !cycle) throw new Error('SHOPPING_CYCLE_MISSING'); if (cycle.closed) throw new Error('SHOPPING_CYCLE_CLOSED');
      const plan = factPlan(this.spaceId, [{ ...list, demand: diff.demand, appliedAt: new Date().toISOString() } as ShoppingList], { id: cycleId }, { [list.id]: expectedRevision }); plan.checks = [planLedgerCheck(this.spaceId, diff.sourceLedgerRevision), { store: 'records', key: recordKey(this.spaceId, 'shoppingCycle', cycleId), revision: cycle.revision }]; return plan;
    } }); return result.result;
  }
  async saveFact(cycleId: string, input: { kind: ShoppingFact['kind']; rowKey: string; name: string; state: ShoppingDemandRow['state']; quantity: QuantityState; active: boolean; note: string }, operationId: string, options: { historicalCorrection?: boolean } = {}) {
    if (!isQuantity(input.quantity) || !input.name.trim() || !input.rowKey) throw new Error('SHOPPING_FACT_INVALID');
    const historicalCorrection = options.historicalCorrection === true;
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: historicalCorrection ? 'shopping.historical-fact@1' : 'shopping.fact@1', intent: { cycleId, input }, parseResult: idResult, build: async () => {
      const state = await this.state(); const list = state.lists.find(item => item.cycleId === cycleId); const cycle = state.cycles.find(item => item.id === cycleId); if (!list || !cycle) throw new Error('SHOPPING_CYCLE_MISSING');
      if (cycle.closed !== historicalCorrection) throw new Error(cycle.closed ? 'SHOPPING_CYCLE_CLOSED: review this as a historical purchase correction.' : 'SHOPPING_CYCLE_OPEN: save this as a current purchase fact.');
      const id = JSON.stringify([cycleId, input.kind, input.rowKey]); const old = state.facts.find(fact => fact.id === id);
      const record: ShoppingFact = { ...(old ?? newRecord(input.kind, this.spaceId, id)), ...structuredClone(input), cycleId };
      const plan = factPlan(this.spaceId, [record, list], { id }); plan.checks = [{ store: 'records', key: recordKey(this.spaceId, 'shoppingCycle', cycleId), revision: cycle.revision }]; return plan;
    } }); return result.result;
  }
  async closeCycle(cycleId: string, operationId: string) {
    return this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'shopping.close@1', intent: { cycleId }, parseResult: idResult, build: async () => {
      const state = await this.state(); const cycle = state.cycles.find(item => item.id === cycleId); const list = state.lists.find(item => item.cycleId === cycleId);
      if (!cycle || !list) throw new Error('SHOPPING_CYCLE_MISSING'); if (cycle.closed) throw new Error('SHOPPING_CYCLE_ALREADY_CLOSED');
      // cycle/list 的 ID 相同，revision 不同；使用各记录自己的默认 CAS。
      return factPlan(this.spaceId, [{ ...cycle, closed: true } as ShoppingCycle, list], { id: cycleId });
    } });
  }
}
