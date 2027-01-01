import assert from 'node:assert/strict';
import { test } from 'node:test';
import { knownNumber, localClock, localDay, num, round, shanghaiDateOf } from './utils.mjs';

test('num and knownNumber parse finite numbers and numeric strings only', () => {
  assert.equal(num, knownNumber);
  assert.equal(num(0), 0);
  assert.equal(num(12.5), 12.5);
  assert.equal(num(' 42.5 '), 42.5);
  assert.equal(num(''), null);
  assert.equal(num('   '), null);
  assert.equal(num('abc'), null);
  assert.equal(num(NaN), null);
  assert.equal(num(Infinity), null);
  assert.equal(num(null), null);
  assert.equal(num(undefined), null);
});

test('round formats finite values and returns null for invalid inputs', () => {
  assert.equal(round(1.25, 1), 1.3);
  assert.equal(round(1.234, 2), 1.23);
  assert.equal(round(null), null);
  assert.equal(round(NaN), null);
  assert.equal(round(Infinity), null);
});

test('shanghaiDateOf, localDay, and localClock handle UTC Z, +08:00, and invalid inputs safely', () => {
  assert.equal(shanghaiDateOf('2026-12-01'), '2026-12-01');
  assert.equal(shanghaiDateOf('2026-12-01 00:30:00'), '2026-12-01');
  assert.equal(shanghaiDateOf('2026-12-01T23:30:00+08:00'), '2026-12-01');
  // UTC 16:00 对应上海次日 00:00，避免 .slice(0, 10) 跨日偏移。
  assert.equal(shanghaiDateOf('2026-12-01T16:00:00.000Z'), '2026-12-02');
  assert.equal(shanghaiDateOf(new Date('2026-12-01T16:00:00.000Z')), '2026-12-02');
  assert.equal(shanghaiDateOf(Date.parse('2026-12-01T16:00:00.000Z')), '2026-12-02');
  assert.equal(shanghaiDateOf('invalid'), null);
  assert.equal(shanghaiDateOf(NaN), null);
  assert.equal(shanghaiDateOf(null), null);
  assert.equal(localDay(NaN), null);
  assert.equal(localDay(new Date('invalid')), null);
  assert.equal(localClock(Date.parse('2026-12-01T16:05:00.000Z')), '00:05');
  assert.equal(localClock(NaN), null);
  assert.equal(localClock(null), null);
});
