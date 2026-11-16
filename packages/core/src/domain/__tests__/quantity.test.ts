import { describe, expect, it } from 'vitest';
import { isQuantity, knownQuantity, parseQuantity, scaleQuantity, sumQuantities } from '../quantity';

describe('explicit quantity semantics', () => {
  it('distinguishes an explicit zero, no record, an unknown original and insufficient data', () => {
    expect(parseQuantity('0', 'g')).toEqual({ kind: 'known-zero', value: 0, unit: 'g' });
    expect(parseQuantity('', 'g')).toEqual({ kind: 'not-recorded', unit: 'g' });
    const unknown = parseQuantity('少许', 'g', true);
    expect(scaleQuantity(unknown, 0.25)).toEqual(unknown);
    expect(sumQuantities([knownQuantity(10, 'g'), unknown], 'g')).toEqual({ kind: 'insufficient-data', unit: 'g', missingReasons: ['unknown-original'] });
  });
  it('sums only compatible, recorded numbers and retains intervals', () => {
    expect(sumQuantities([], 'g').kind).toBe('not-recorded');
    expect(sumQuantities([knownQuantity(1, 'kg'), knownQuantity(2, 'g')], 'g').kind).toBe('insufficient-data');
    expect(scaleQuantity({ kind: 'interval', lower: 2, upper: 4, unit: 'g' }, 0.5)).toEqual({ kind: 'interval', lower: 1, upper: 2, unit: 'g' });
  });
  it('rejects negative, nonfinite and inverted quantities', () => {
    expect(() => knownQuantity(-1, 'g')).toThrow('INVALID_QUANTITY');
    expect(() => parseQuantity('NaN', 'g')).toThrow('INVALID_QUANTITY');
    expect(isQuantity({ kind: 'interval', lower: 2, upper: 1, unit: 'g' })).toBe(false);
    expect(isQuantity({ kind: 'known', value: 1, unit: '' })).toBe(false);
    expect(() => scaleQuantity({ kind: 'interval', lower: 1e308, upper: 1e308, unit: 'g' }, 2)).toThrow('INVALID_QUANTITY');
  });
});
