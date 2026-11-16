import type { QuantityState } from './types';
import type { RecipeVersion } from './recipe';
import type { MealItem } from './meal';
import { isKnown, knownQuantity, sumQuantities } from './quantity';
export const metricUnits: Record<string, string> = { energy: 'kcal', protein: 'g', fat: 'g', carbohydrate: 'g', sodium: 'mg', vegetable: 'g', fiber: 'g' };
export function multiplyQuantity(quantity: QuantityState, factor: QuantityState, divisor = 1): QuantityState {
  if (!Number.isFinite(divisor) || divisor <= 0) return { kind: 'insufficient-data', unit: quantity.unit, missingReasons: ['base-servings-unknown'] };
  if ((!isKnown(quantity) && quantity.kind !== 'interval') || (!isKnown(factor) && factor.kind !== 'interval')) return { kind: 'insufficient-data', unit: quantity.unit, missingReasons: [`value:${quantity.kind}`, `portion:${factor.kind}`] };
  const lower = (isKnown(quantity) ? quantity.value : quantity.lower) * (isKnown(factor) ? factor.value : factor.lower) / divisor;
  const upper = (isKnown(quantity) ? quantity.value : quantity.upper) * (isKnown(factor) ? factor.value : factor.upper) / divisor;
  if (!Number.isFinite(lower) || !Number.isFinite(upper)) throw new Error('NUTRITION_NUMERIC_OVERFLOW');
  return quantity.kind === 'interval' || factor.kind === 'interval' ? { kind: 'interval', unit: quantity.unit, lower, upper } : knownQuantity(lower, quantity.unit);
}
export interface Estimate { value: QuantityState; knownPart: QuantityState | null; status: 'complete' | 'partial' | 'unknown' | 'not-recorded'; missingReasons: string[] }
export function combineEstimates(values: readonly QuantityState[], unit: string): Estimate {
  if (!values.length) return { value: { kind: 'not-recorded', unit }, knownPart: null, status: 'not-recorded', missingReasons: ['no-records'] };
  const valid = values.filter(value => value.unit === unit && (isKnown(value) || value.kind === 'interval')); const missingReasons = values.flatMap(value => value.unit !== unit ? [`unit-mismatch:${value.unit}:${unit}`] : value.kind === 'insufficient-data' ? value.missingReasons : !isKnown(value) && value.kind !== 'interval' ? [value.kind === 'unknown-original' ? `unknown:${value.original}` : value.kind] : []);
  const knownPart = valid.length ? sumQuantities(valid, unit) : null;
  return { value: missingReasons.length ? { kind: 'insufficient-data', unit, missingReasons: [...new Set(missingReasons)] } : sumQuantities(values, unit), knownPart,
    status: missingReasons.length ? knownPart ? 'partial' : 'unknown' : 'complete', missingReasons: [...new Set(missingReasons)] };
}
export function recipeMetric(version: RecipeVersion, servings: QuantityState, metric: string, unit: string): Estimate {
  if (isKnown(servings) && servings.value === 0) return combineEstimates([knownQuantity(0, unit)], unit);
  if (version.servings.kind !== 'known' || !version.ingredients.length) return combineEstimates([{ kind: 'insufficient-data', unit, missingReasons: [version.servings.kind !== 'known' ? 'base-servings-unknown' : 'ingredients-unrecorded'] }], unit);
  return combineEstimates(version.ingredients.map(item => multiplyQuantity(item.nutrition[metric] ?? { kind: 'insufficient-data', unit, missingReasons: [`${item.name}:${metric}:unrecorded`] }, servings, version.servings.kind === 'known' ? version.servings.value : 0)), unit);
}
export function mealItemMetric(item: MealItem, versions: RecipeVersion[], metric: string, unit: string): Estimate {
  if (isKnown(item.servings) && item.servings.value === 0) return combineEstimates([knownQuantity(0, unit)], unit);
  if (item.nutritionMode === 'recipe') {
    const version = versions.find(value => value.id === item.versionRef?.versionId && value.contentHash === item.versionRef.contentHash);
    return version ? recipeMetric(version, item.servings, metric, unit) : combineEstimates([{ kind: 'insufficient-data', unit, missingReasons: ['recipe-version-missing'] }], unit);
  }
  const value = item.nutritionMode === 'manual' ? item.nutrition[metric] ?? { kind: 'not-recorded' as const, unit } : { kind: 'insufficient-data' as const, unit, missingReasons: ['nutrition-unquantified'] };
  return combineEstimates([item.nutritionMode === 'manual' && item.nutritionBasis === 'portion' ? multiplyQuantity(value, item.servings) : value], unit);
}
