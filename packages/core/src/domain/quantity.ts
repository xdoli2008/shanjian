import type { QuantityState } from './types';

export function knownQuantity(value: number, unit: string): QuantityState {
  if (!Number.isFinite(value) || value < 0 || !unit.trim()) throw new Error('INVALID_QUANTITY');
  return value === 0 ? { kind: 'known-zero', value: 0, unit } : { kind: 'known', value, unit };
}
export function isKnown(quantity: QuantityState): quantity is Extract<QuantityState, { kind: 'known' | 'known-zero' }> {
  return quantity.kind === 'known' || quantity.kind === 'known-zero';
}
export function servingUnits(value: number): number {
  const units = Math.round(value * 1000000);
  if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(units) || value !== units / 1000000) throw new Error('SERVINGS_REQUIRE_NONNEGATIVE_NUMBER_WITH_AT_MOST_6_DECIMAL_PLACES');
  return units;
}
export function scaleQuantity(quantity: QuantityState, factor: number): QuantityState {
  if (!Number.isFinite(factor) || factor < 0) throw new Error('INVALID_SCALE_FACTOR');
  if (isKnown(quantity)) return knownQuantity(quantity.value * factor, quantity.unit);
  if (quantity.kind === 'interval') {
    const lower = quantity.lower * factor;
    const upper = quantity.upper * factor;
    if (!Number.isFinite(lower) || !Number.isFinite(upper)) throw new Error('INVALID_QUANTITY');
    return { ...quantity, lower, upper };
  }
  return structuredClone(quantity);
}
export function sumQuantities(quantities: readonly QuantityState[], unit: string): QuantityState {
  if (quantities.length === 0) return { kind: 'not-recorded', unit };
  const reasons: string[] = [];
  for (const quantity of quantities) {
    if (quantity.unit !== unit) reasons.push(`unit:${quantity.unit}`);
    if (!isKnown(quantity) && quantity.kind !== 'interval') reasons.push(quantity.kind);
  }
  if (reasons.length) return { kind: 'insufficient-data', unit, missingReasons: [...new Set(reasons)] };
  let lower = 0;
  let upper = 0;
  let interval = false;
  for (const quantity of quantities) {
    if (isKnown(quantity)) { lower += quantity.value; upper += quantity.value; }
    else if (quantity.kind === 'interval') { lower += quantity.lower; upper += quantity.upper; interval = true; }
  }
  if (!Number.isFinite(lower) || !Number.isFinite(upper)) throw new Error('INVALID_QUANTITY');
  return interval ? { kind: 'interval', lower, upper, unit } : knownQuantity(lower, unit);
}
export function parseQuantity(value: string, unit: string, unknown = false): QuantityState {
  if (unknown) return { kind: 'unknown-original', original: value, unit };
  if (!value.trim()) return { kind: 'not-recorded', unit };
  return knownQuantity(Number(value), unit);
}
export function isQuantity(value: unknown): value is QuantityState {
  if (typeof value !== 'object' || value === null || !('kind' in value) || !('unit' in value) || typeof value.unit !== 'string') return false;
  switch (value.kind) {
    case 'known-zero': return value.unit.trim().length > 0 && 'value' in value && value.value === 0;
    case 'known': return value.unit.trim().length > 0 && 'value' in value && typeof value.value === 'number' && Number.isFinite(value.value) && value.value > 0;
    case 'interval': return 'lower' in value && 'upper' in value && typeof value.lower === 'number' && typeof value.upper === 'number'
      && value.unit.trim().length > 0 && Number.isFinite(value.lower) && Number.isFinite(value.upper) && value.lower >= 0 && value.upper >= value.lower;
    case 'unknown-original': return 'original' in value && typeof value.original === 'string';
    case 'not-recorded': return true;
    case 'insufficient-data': return 'missingReasons' in value && Array.isArray(value.missingReasons)
      && value.missingReasons.every(reason => typeof reason === 'string');
    default: return false;
  }
}
