import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eightPoints, glucoseStats, mealReactions, mergedSamples } from './glucose.mjs';
import { readCurve, withGlucoseStats } from './diary.mjs';

const at = (time) => Date.parse(`2026-11-27T${time}:00+08:00`);
const samples = [[at('01:00'), 4], [at('02:00'), 10], [at('03:00'), 7]];

test('merges workbook samples per day and drops only conflicting timestamps', () => {
  const workbooks = {
    a: { byDate: { '2026-11-27': [[at('01:00'), 5], [at('02:00'), 6]] } },
    b: { byDate: { '2026-11-27': [[at('01:00'), 5], [at('03:00'), 7], [at('04:00'), 8]], '2026-11-28': [[at('01:00'), 9]] } },
  };
  const merged = mergedSamples('2026-11-27', workbooks);
  assert.deepEqual(merged.samples, [[at('01:00'), 5], [at('02:00'), 6], [at('03:00'), 7], [at('04:00'), 8]]);
  assert.deepEqual([...merged.conflicts], []);
  const clashing = mergedSamples('2026-11-27', { ...workbooks, c: { byDate: { '2026-11-27': [[at('02:00'), 6.1]] } } });
  assert.deepEqual(clashing.samples.map(([time]) => time), [at('01:00'), at('03:00'), at('04:00')]);
  assert.deepEqual([...clashing.conflicts], [at('02:00')]);
});

test('computes the shared glucose statistics with the 3.9–10.0 target', () => {
  const stats = glucoseStats(samples);
  assert.deepEqual([stats.mean, stats.min, stats.max, stats.swing, stats.count], [7, 4, 10, 6, 3]);
  assert.deepEqual([stats.minAt, stats.maxAt], [at('01:00'), at('02:00')]);
  assert.equal(stats.sd.toFixed(3), '2.449');
  assert.equal(stats.cv.toFixed(2), '34.99');
  assert.deepEqual([stats.tir, stats.tar, stats.tbr], [100, 0, 0]);
  const edge = glucoseStats([[at('01:00'), 3.9], [at('02:00'), 10.0], [at('03:00'), 10.1], [at('04:00'), 3.8]]);
  assert.deepEqual([edge.tir, edge.tar, edge.tbr], [50, 25, 25]);
  assert.equal(glucoseStats([]), null);
});

test('sample statistics replace the APP summary as a whole but keep the APP cut-off time', () => {
  const { sd, cv } = glucoseStats(samples);
  const day = { date: '2026-11-27', glucose: { mean: 7.4, min: 5.5, max: 9.9, until: at('22:34'), tir: 97.9, tar: null, tbr: null, swing: null, sd: null, cv: null } };
  assert.deepEqual(withGlucoseStats(day, samples).glucose, {
    mean: 7, min: 4, max: 10, minAt: at('01:00'), maxAt: at('02:00'), count: 3, tir: 100, tar: 0, tbr: 0, swing: 6, sd, cv, until: at('22:34'),
  });
  assert.equal(withGlucoseStats(day, []), day);
  assert.equal(withGlucoseStats({ date: '2026-11-28' }, samples).glucose, undefined);
});

test('glucoseStats handles large sample arrays without stack overflow and records earliest extremes', () => {
  const large = Array.from({ length: 200000 }, (_, i) => [i * 60000, i === 50 ? 3.5 : i === 150000 ? 12.2 : i === 150001 ? 12.2 : 6.5]);
  const stats = glucoseStats(large);
  assert.equal(stats.min, 3.5);
  assert.equal(stats.minAt, 50 * 60000);
  assert.equal(stats.max, 12.2);
  assert.equal(stats.maxAt, 150000 * 60000);
  assert.equal(stats.count, 200000);
});

test('eightPoints sorts unsorted dayMeals before picking the earliest meal of each type', () => {
  const s = [[at('07:00'), 5.5], [at('08:00'), 6.2], [at('09:00'), 7.1], [at('10:00'), 8.4]];
  const unsortedMeals = [
    { start: at('08:00'), slot: '早餐' },
    { start: at('07:00'), slot: '早餐' },
  ];
  const points = eightPoints('2026-11-27', s, unsortedMeals);
  assert.equal(points['早餐前'], 5.5);
  assert.equal(points['早餐后2h'], 7.1);
  assert.equal(points.meals['早餐'], at('07:00'));
});

test('mealReactions peak window crosses midnight and post-meal tolerance is 5 minutes', () => {
  const late = Date.parse('2026-11-27T23:30:00+08:00');
  const nextDay0030 = Date.parse('2026-11-28T00:30:00+08:00');
  const nextDay0136 = Date.parse('2026-11-28T01:36:00+08:00'); // +2h 为 01:30，差 6 分钟超 5 分钟容差
  const s = [[late, 6.0], [nextDay0030, 9.5], [nextDay0136, 7.2]];
  const [reaction] = mealReactions('2026-11-27', s, [{ start: late, slot: '加餐' }]);
  assert.deepEqual(reaction.peak, [nextDay0030, 9.5]);
  assert.equal(reaction.points[1][1], 9.5);
  assert.equal(reaction.points[2], null);
});

test('readCurve conflict warning accurately reports dropping conflicting timestamps', () => {
  const diary = {
    days: [{ date: '2026-11-27', activity: { note: '' } }],
    warnings: [],
    workbooks: {
      a: { byDate: { '2026-11-27': [[at('01:00'), 5.0], [at('02:00'), 6.0]] }, exercises: [] },
      b: { byDate: { '2026-11-27': [[at('02:00'), 6.5]] }, exercises: [] },
    },
  };
  const curve = readCurve('2026-11-27', diary);
  assert.deepEqual(curve.samples, [[at('01:00'), 5.0]]);
  assert.match(curve.warnings[0], /已剔除冲突时刻点/);
});
