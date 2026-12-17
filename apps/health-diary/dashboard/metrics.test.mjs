import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compute, pyDumps } from './build.mjs';

const t = Date.parse('2025-05-15T12:00:00+08:00');
const row = (id, extra = {}) => ({ record_id: id, 进食时间: new Date(t).toISOString(), 餐次: ['午餐'], 计入日记: '1', ...extra });
const input = (extra = {}) => ({ samples: [[t, 6], [t + 60_000, 7]], events: [], mealRows: [], foodRows: [], dayRows: [], archiveRows: [], glylogRows: [], ...extra });
const data = (extra) => JSON.parse(pyDumps(compute(input(extra))));

test('retains unknown nutrients as null and confirmed zero as zero at food, meal and day levels', () => {
  const d = data({ mealRows: [row('a', { '热量（kcal）': '200', '蛋白质（g）': '', '脂肪（g）': 0 })], foodRows: [{ 所属餐次: [{ id: 'a' }], 食物: '食物', '热量（kcal）': 200, '蛋白质（g）': null, '脂肪（g）': '0', '本次成本（元）': 0 }] });
  assert.equal(d.days[0].prot, null);
  assert.equal(d.days[0].fat, 0);
  assert.equal(d.days[0].cost, 0);
  assert.equal(d.days[0].mealSlots[0].prot, null);
  assert.equal(d.days[0].mealSlots[0].foods[0].prot, null);
  assert.equal(d.days[0].mealSlots[0].foods[0].fat, 0);
  const empty = data({}).days[0];
  for (const k of ['intake', 'prot', 'fat', 'cost']) assert.equal(empty[k], null);
});

test('marks partial known totals and whole meal overrides remove partial status only for that nutrient', () => {
  const extra = { mealRows: [row('a', { '蛋白质（g）': 10 })], foodRows: [{ 所属餐次: [{ id: 'a' }], '蛋白质（g）': 10, '本次成本（元）': 2 }, { 所属餐次: [{ id: 'a' }] }] };
  let day = data(extra).days[0];
  assert.equal(day.prot, 10);
  assert.equal(day.partial.prot, true);
  assert.equal(day.partial.cost, true);
  extra.mealRows[0]['整餐蛋白质录入（g）'] = 15;
  day = data(extra).days[0];
  assert.equal(day.prot, 15);
  assert.equal(day.partial.prot, false);
  extra.mealRows.push(row('b'));
  day = data(extra).days[0];
  assert.equal(day.prot, 15);
  assert.equal(day.partial.prot, true);
});

test('computes deficit only from complete intake and Feishu total expenditure without adding exercise', () => {
  const extra = { mealRows: [row('a', { '热量（kcal）': 1800 })], events: [{ t, end: t + 60_000, name: '步行', energy: 300 }], dayRows: [{ 日期: '2025-05-15', '饮食已记完整': true, '全天总消耗（kcal）': 2500 }] };
  assert.equal(data(extra).days[0].deficit, 700);
  extra.dayRows[0]['饮食已记完整'] = false;
  assert.equal(data(extra).days[0].deficit, null);
  extra.dayRows[0]['饮食已记完整'] = true;
  extra.mealRows.push(row('b'));
  assert.equal(data(extra).days[0].deficit, null);
  extra.dayRows[0]['全天摄入（kcal）'] = 2000;
  assert.equal(data(extra).days[0].deficit, 500);
  extra.dayRows[0]['全天总消耗（kcal）'] = null;
  const d = data(extra).days[0];
  assert.equal(d.tdee, null);
  assert.equal(d.deficit, null);
});

test('takes goals and BMR from profile without fixed defaults and strips internal record identifiers and raw notes', () => {
  // 使用虚构档案，避免测试依赖真实用户的测量值。
  const extra = { profileRows: [{ '起始体重（kg）': 75, '目标体重（kg）': 70, '基础代谢（kcal）': 1500.5, 活动系数: 1.25 }], dayRows: [{ 日期: '2025-05-15', '体重（kg）': 72.5 }], mealRows: [row('recPrivate', { '豆包原文或备注': 'private note' })] };
  const d = data(extra);
  assert.deepEqual([d.wt.start, d.wt.goal, d.wt.now, d.wt.lost], [75, 70, 72.5, 2.5]);
  assert.equal(d.days[0].bmr, 1500.5);
  assert.equal(d.days[0].tdee, null);
  const serialized = JSON.stringify(d);
  for (const secret of ['recPrivate', 'private note', '"rid"', '"note"']) assert.ok(!serialized.includes(secret));
  const noProfile = data({});
  for (const key of ['start', 'goal', 'lost', 'pct']) assert.equal(noProfile.wt[key], null);
});

test('keeps confirmed zero exercise energy and leaves unobserved post-exercise differences null', () => {
  const d = data({ events: [{ t, end: t + 60_000, energy: 0 }] });
  assert.equal(d.ex[0].kcal, 0);
  assert.equal(d.days[0].activityKcal, 0);
  assert.equal(d.ex[0].r30, null);
  assert.equal(d.ex[0].r60, null);
});
