import { isObject, canonicalJson } from '../../domain/types';
import type { RevisionedRecord } from '../../domain/types';
import type { Ingredient, RecipeContent, RecipeVersion } from '../../domain/recipe';
import { isKnown, scaleQuantity } from '../../domain/quantity';
import { isIsoDate } from '../../domain/derive';
import { recipeContent, RecipeService } from '../recipes/recipeService';
import type { Repository } from '@shanjian/core/ports/repository';
import { factPlan, idResult } from '../factPlan';
import { newRecord, recordKey } from '../../domain/ids';
import type { MutationCheck } from '@shanjian/core/ports/mutation';
import type { RuleAction, RulePack, RulePackInput, RuleConflict, RulePermissionDenial, FutureApplyScope } from './ruleTypes';
const manifestKeys = ['stableId', 'version', 'source', 'license', 'compatibility', 'permissions', 'status', 'rules'] as const;
const closed = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
export function parseRulePack(value: unknown): RulePackInput {
  const reject = (): never => { throw new Error('RULE_SCHEMA_REJECTED: unknown fields, operators or operand types.'); };
  if (!isObject(value) || !closed(value, ['stableId', 'version', 'source', 'license', 'compatibility', 'permissions', 'status', 'rules'])) return reject();
  if (['stableId', 'version', 'source', 'license', 'compatibility'].some(key => typeof value[key] !== 'string' || !String(value[key]).trim()) || !/^\d+\.\d+\.\d+$/.test(String(value.version)) || value.compatibility !== 'shanjian-rules@1' || !['enabled', 'disabled'].some(status => status === value.status)
    || !Array.isArray(value.permissions) || value.permissions.some(permission => !['read-recipe', 'create-review-draft'].includes(permission)) || !Array.isArray(value.rules) || !value.rules.length) return reject();
  for (const rule of value.rules) {
    if (!isObject(rule) || !closed(rule, ['id', 'condition', 'action']) || typeof rule.id !== 'string' || !rule.id.trim() || !isObject(rule.condition) || !isObject(rule.action)) return reject();
    const { condition, action } = rule;
    if (!closed(condition, ['field', 'operator', 'operand', 'sourceRef']) || !['ingredient.name', 'recipe.name', 'quantity'].some(field => field === condition.field)
      || !['contains', 'equals', 'not-equals', 'greater-than', 'less-than'].some(operator => operator === condition.operator) || typeof condition.sourceRef !== 'string' || !condition.sourceRef.trim()
      || !(typeof condition.operand === 'string' || typeof condition.operand === 'number' && Number.isFinite(condition.operand))) return reject();
    if (condition.field === 'quantity' ? typeof condition.operand !== 'number' || condition.operator === 'contains' : typeof condition.operand !== 'string' || ['greater-than', 'less-than'].some(operator => operator === condition.operator)) return reject();
    if (!closed(action, ['operator', 'ingredientRef', 'operand']) || typeof action.ingredientRef !== 'string' || !['scale-quantity', 'replace-ingredient', 'omit-ingredient'].some(operator => operator === action.operator)) return reject();
    if (action.operator === 'scale-quantity' ? typeof action.operand !== 'number' || !Number.isFinite(action.operand) || action.operand < 0 : typeof action.operand !== 'string' || action.operator === 'replace-ingredient' && !action.operand.trim()) return reject();
  }
  if (new Set(value.rules.map(rule => rule.id)).size !== value.rules.length) return reject();
  return structuredClone(value) as unknown as RulePackInput;
}
export interface RuleEvaluation { status: 'review' | 'conflict' | 'insufficient_data' | 'permission_denied'; actions: { ingredientId: string; action: RuleAction; ruleId: string; sourceRef: string }[]; conflicts: RuleConflict[]; permissionDenials: RulePermissionDenial[]; reasons: string[] }
export function evaluateRulePacks(version: RecipeVersion, packs: RulePackInput[]): RuleEvaluation {
  const actions: RuleEvaluation['actions'] = []; const conflicts: RuleConflict[] = []; const reasons: string[] = []; const permissionDenials: RulePermissionDenial[] = [];
  for (const input of packs) {
    const pack = ruleInput(input); if (pack.status !== 'enabled') continue;
    const missingPermissions = ['read-recipe', 'create-review-draft'].filter(permission => !pack.permissions.includes(permission));
    if (missingPermissions.length) { permissionDenials.push({ stableId: pack.stableId, missingPermissions }); reasons.push(`rule-permission-denied:${pack.stableId}:${missingPermissions.join(',')}`); continue; }
    for (const rule of pack.rules) for (const ingredient of version.ingredients) {
      const condition = rule.condition;
      const value = condition.field === 'recipe.name' ? version.name : condition.field === 'ingredient.name' ? ingredient.name : isKnown(ingredient.quantity) ? ingredient.quantity.value : null;
      if (value === null) { reasons.push(`insufficient-quantity:${ingredient.id}:${condition.sourceRef}`); continue; }
      const matches = condition.operator === 'contains' ? typeof value === 'string' && value.includes(String(condition.operand)) : condition.operator === 'equals' ? value === condition.operand
        : condition.operator === 'not-equals' ? value !== condition.operand : condition.operator === 'greater-than' ? typeof value === 'number' && value > Number(condition.operand) : typeof value === 'number' && value < Number(condition.operand);
      if (matches && (!rule.action.ingredientRef || rule.action.ingredientRef === ingredient.id || rule.action.ingredientRef === ingredient.name)) actions.push({ ingredientId: ingredient.id, action: rule.action, ruleId: `${pack.stableId}:${rule.id}`, sourceRef: condition.sourceRef });
    }
  }
  if (permissionDenials.length) return { status: 'permission_denied', actions: [], conflicts: [], permissionDenials, reasons };
  for (const id of new Set(actions.map(item => item.ingredientId))) {
    const related = actions.filter(item => item.ingredientId === id);
    if (new Set(related.map(item => canonicalJson(item.action))).size > 1) conflicts.push({ ingredientId: id, ruleIds: related.map(item => item.ruleId), reason: 'opposing-actions-require-user-choice' });
  }
  return { status: conflicts.length ? 'conflict' : reasons.length ? 'insufficient_data' : 'review', actions, conflicts, permissionDenials, reasons };
}
function ruleInput(value: unknown): RulePackInput {
  if (isObject(value) && value.kind === 'rulePack') {
    const keys: string[] = [...manifestKeys, 'id', 'spaceId', 'kind', 'revision', 'createdAt', 'updatedAt'];
    if (Object.keys(value).some(key => !keys.includes(key))) throw new Error('RULE_SCHEMA_REJECTED');
    return parseRulePack(Object.fromEntries(manifestKeys.map(key => [key, value[key]])));
  }
  return parseRulePack(value);
}
export function adaptRecipeDraft(version: RecipeVersion, packs: RulePackInput[], scope: FutureApplyScope): { before: RecipeContent; after: RecipeContent; evaluation: RuleEvaluation; scope: FutureApplyScope } {
  if (scope.includeExecuted !== false || scope.includeLocked !== false || scope.dates.some(date => !isIsoDate(date))) throw new Error('ADAPTATION_SCOPE_REJECTED');
  const evaluation = evaluateRulePacks(version, packs); const before = recipeContent(version); const after = structuredClone(before);
  if (evaluation.status === 'review') {
    const handled = new Set<string>();
    after.ingredients = after.ingredients.flatMap((ingredient): Ingredient[] => {
      const change = evaluation.actions.find(item => item.ingredientId === ingredient.id); if (!change || handled.has(ingredient.id)) return [ingredient]; handled.add(ingredient.id);
      if (change.action.operator === 'omit-ingredient') return [];
      // 替换名称不能沿用旧食材营养，必须标记待核对。
      if (change.action.operator === 'replace-ingredient') return [{ ...ingredient, name: String(change.action.operand), nutrition: {} }];
      return [{ ...ingredient, quantity: scaleQuantity(ingredient.quantity, Number(change.action.operand)), nutrition: Object.fromEntries(Object.entries(ingredient.nutrition).map(([key, value]) => [key, scaleQuantity(value, Number(change.action.operand))])) }];
    });
  }
  return { before, after, evaluation, scope };
}
export class RuleService {
  constructor(readonly repository: Repository, readonly spaceId: string) {}
  private packs(records: RevisionedRecord[]): RulePack[] {
    return records.filter(record => record.kind === 'rulePack').map(record => {
      if (!isObject(record)) throw new Error('RULE_PACK_INVALID'); const parsed = ruleInput(record);
      const module = records.find(item => item.kind === 'moduleState' && item.id === parsed.stableId);
      return { ...record, ...parsed, status: module && isObject(module) && module.enabled === false ? 'disabled' : parsed.status } as RulePack;
    });
  }
  async list(): Promise<RulePack[]> { return this.packs(await this.repository.listRecords(this.spaceId)); }
  async add(input: unknown, operationId: string) {
    const pack = parseRulePack(input); const receipt = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'rules.add@1', intent: pack, parseResult: idResult, build: async () => {
      if ((await this.list()).some(item => item.stableId === pack.stableId && item.version === pack.version)) throw new Error('RULE_VERSION_ALREADY_EXISTS');
      const record: RulePack = { ...newRecord('rulePack', this.spaceId), ...pack }; return factPlan(this.spaceId, [record], { id: record.id });
    } }); return receipt.result;
  }
  async setEnabled(stableId: string, enabled: boolean, operationId: string) {
    const result = await this.repository.performOperation({ spaceId: this.spaceId, operationId, operationType: 'module.enabled@1', intent: { stableId, enabled }, parseResult: idResult, build: async () => {
      const old = await this.repository.getRecord(this.spaceId, 'moduleState', stableId); const record = { ...(old ?? newRecord('moduleState', this.spaceId, stableId)), enabled };
      return factPlan(this.spaceId, [record], { id: record.id });
    } }); return result.result;
  }
  async disableRulePack(packId: string, operationId: string) { const pack = (await this.list()).find(item => item.id === packId); if (!pack) throw new Error('RULE_PACK_NOT_FOUND'); return this.setEnabled(pack.stableId, false, operationId); }
  async preview(versionId: string, scope: FutureApplyScope) {
    const version = await new RecipeService(this.repository, this.spaceId).getVersion(versionId);
    const records = await this.repository.listRecords(this.spaceId); const packs = this.packs(records);
    const checks: MutationCheck[] = packs.map(pack => ({ store: 'records', key: recordKey(this.spaceId, 'rulePack', pack.id), revision: pack.revision }));
    for (const stableId of new Set(packs.map(pack => pack.stableId))) { const module = records.find(record => record.kind === 'moduleState' && record.id === stableId); checks.push({ store: 'records', key: recordKey(this.spaceId, 'moduleState', stableId), revision: module?.revision ?? null }); }
    return { ...adaptRecipeDraft(version, packs, scope), checks };
  }
}
