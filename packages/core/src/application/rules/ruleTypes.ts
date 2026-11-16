import type { RevisionedRecord } from '../../domain/types';
import type { SourceManifest } from '../sources/textSource';
export type RuleOperator = 'contains' | 'equals' | 'not-equals' | 'greater-than' | 'less-than' | 'scale-quantity' | 'replace-ingredient' | 'omit-ingredient';
export interface RuleCondition { field: 'ingredient.name' | 'recipe.name' | 'quantity'; operator: 'contains' | 'equals' | 'not-equals' | 'greater-than' | 'less-than'; operand: string | number; sourceRef: string }
export interface RuleAction { operator: 'scale-quantity' | 'replace-ingredient' | 'omit-ingredient'; ingredientRef: string; operand: string | number }
export interface Rule { id: string; condition: RuleCondition; action: RuleAction }
export interface RulePackInput extends SourceManifest { rules: Rule[] }
export interface RulePack extends RevisionedRecord, RulePackInput { kind: 'rulePack' }
export interface FutureApplyScope { dates: string[]; entryIds: string[]; includeLocked: false; includeExecuted: false }
export interface RuleConflict { ingredientId: string; ruleIds: string[]; reason: string }
export interface RulePermissionDenial { stableId: string; missingPermissions: string[] }
export const ruleConditionSchema = { type: 'object', additionalProperties: false, required: ['field', 'operator', 'operand', 'sourceRef'], properties: { field: { enum: ['ingredient.name', 'recipe.name', 'quantity'] }, operator: { enum: ['contains', 'equals', 'not-equals', 'greater-than', 'less-than'] }, operand: { type: ['string', 'number'] }, sourceRef: { type: 'string' } } };
