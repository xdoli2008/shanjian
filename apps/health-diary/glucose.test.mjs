import assert from 'node:assert/strict';
import { test } from 'node:test';
import { glucoseStats, mergedSamples } from './glucose.mjs';
import { withGlucoseStats } from './diary.mjs';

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
