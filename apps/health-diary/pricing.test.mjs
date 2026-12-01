import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dailyBudget, portionCost, servingCost } from './public/pricing.mjs';

test('prices a serving by package count or the share of package weight', () => {
  assert.equal(servingCost({ price: 18, packageCount: 6 }), 3);
  assert.equal(servingCost({ price: 20, packageWeight: 500, servingWeight: 100 }), 4);
  assert.equal(servingCost({ price: 0, packageCount: 6 }), 0);
  assert.equal(servingCost({ price: null, packageCount: 6 }), null);
  assert.equal(servingCost({ price: 20, packageWeight: 500 }), null);
});

test('scales known consumption and preserves unknown prices', () => {
  const pack = { price: 20, packageWeight: 500, servingWeight: 100, unit: '碗' };
  assert.equal(portionCost(pack, { portion: 2, unit: '碗' }), 8);
  assert.equal(portionCost(pack, { portion: 75, unit: 'g' }), 3);
  assert.equal(portionCost(pack, { weight: 75, portion: 2, unit: '碗' }), 3);
  assert.equal(portionCost(pack, { portion: 2, unit: '勺' }), null);
  assert.equal(portionCost(undefined, { cost: 0 }), 0);
  assert.equal(portionCost({ price: 12.06, packageCount: 12 }, { portion: 1, unit: '份' }), 1.01);
});

test('daily status uses a strict limit and treats unknown costs as incomplete', () => {
  const totals = (...values) => [{ foods: values.map((cost) => ({ cost })) }];
  assert.equal(dailyBudget(totals(19.99, 30), true).status, '低于目标');
  assert.equal(dailyBudget(totals(19.99, 30.01), true).status, '已达上限');
  assert.equal(dailyBudget(totals(25, null), true).status, '还有成本待补');
  assert.equal(dailyBudget(totals(25), false).status, '当天饮食尚未确认完整');
  assert.equal(dailyBudget(totals(null), true).cost, null);
});
