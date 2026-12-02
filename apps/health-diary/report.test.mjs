import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayReport, extremeText, glucoseSummary, peakHours } from './report.mjs';

// 2026-12-01 的 APP 日视图数值（每日总览字段），当天没有归档 Excel。
const appDay = { glucose: {
  mean: 7.4, min: 6.1, max: 10.4, count: null, until: Date.parse('2026-12-01T23:59:00+08:00'),
  tir: 97.7, tar: 2.3, tbr: 0, swing: 4.3, sd: 1, cv: 13.5,
} };
const samples = [[Date.parse('2026-11-27T01:00:00+08:00'), 4], [Date.parse('2026-11-27T02:00:00+08:00'), 10], [Date.parse('2026-11-27T03:00:00+08:00'), 7]];
const byLabel = (rows) => Object.fromEntries(rows.map(([label, value, source]) => [label, `${value}|${source}`]));

test('archived Excel samples win over APP summary fields and are labelled per row', () => {
  const { heading, rows } = glucoseSummary(appDay, samples);
  assert.match(heading, /Excel 采样点计算/);
  assert.deepEqual(byLabel(rows), {
    '均值': '7.0|Excel 采样', '最低': '4.0（01:00）|Excel 采样', '最高': '10.0（02:00）|Excel 采样',
    'TIR（3.9–10.0）': '100.0%|Excel 采样', 'TAR（>10.0）': '0.0%|Excel 采样', 'TBR（<3.9）': '0.0%|Excel 采样',
    '最大波动': '6.0|Excel 采样', '标准差': '2.4|Excel 采样', '变异系数': '35.0%|Excel 采样',
    '血糖监测点数': '3|Excel 采样', '血糖统计截至': '2026-12-01 23:59|APP 汇总值',
  });
});

test('without Excel the APP summary fields are used and labelled; a missing count stays 未记录', () => {
  const { heading, rows } = glucoseSummary(appDay, []);
  assert.match(heading, /APP 汇总值/);
  assert.deepEqual(byLabel(rows), {
    '均值': '7.4|APP 汇总值', '最低': '6.1|APP 汇总值', '最高': '10.4|APP 汇总值',
    'TIR（3.9–10.0）': '97.7%|APP 汇总值', 'TAR（>10.0）': '2.3%|APP 汇总值', 'TBR（<3.9）': '0.0%|APP 汇总值',
    '最大波动': '4.3|APP 汇总值', '标准差': '1.0|APP 汇总值', '变异系数': '13.5%|APP 汇总值',
    '血糖监测点数': '未记录|', '血糖统计截至': '2026-12-01 23:59|APP 汇总值',
  });
});

test('with neither source every row reads 未记录 and claims no source', () => {
  const { heading, rows } = glucoseSummary(undefined, []);
  assert.match(heading, /未记录/);
  for (const [label, value, source] of rows) assert.deepEqual([value, source], ['未记录', ''], label);
});

test('a partial APP summary labels only the rows that actually have a value', () => {
  const { heading, rows } = glucoseSummary({ glucose: { mean: 6, min: 4.5, max: 7.4 } }, []);
  assert.match(heading, /APP 汇总值/);
  const labelled = byLabel(rows);
  assert.equal(labelled['均值'], '6.0|APP 汇总值');
  assert.equal(labelled['最高'], '7.4|APP 汇总值');
  assert.equal(labelled['TIR（3.9–10.0）'], '未记录|');
  assert.equal(labelled['血糖监测点数'], '未记录|');
});

test('APP extreme times are shown with the reading and omitted when absent', () => {
  const at = (time) => Date.parse(`2026-12-01T${time}:00+08:00`);
  const withTimes = glucoseSummary({ ...appDay, glucose: { ...appDay.glucose, minAt: at('06:01'), maxAt: at('10:49') } }, []);
  assert.equal(withTimes.rows.find(([label]) => label === '最低')[1], '6.1（06:01）');
  assert.equal(withTimes.rows.find(([label]) => label === '最高')[1], '10.4（10:49）');
  assert.equal(glucoseSummary(appDay, []).rows.find(([label]) => label === '最低')[1], '6.1');
});

test('peak hours are bucketed by Shanghai hour, ranked by count then hour, capped at three', () => {
  const at = (day, time) => Date.parse(`2026-11-${day}T${time}:00+08:00`);
  assert.equal(peakHours([at('24', '10:25'), at('25', '21:49'), at('26', '10:05'), at('27', '07:40'), null, undefined]),
    '10 点 2 次、07 点 1 次、21 点 1 次（4 天有时刻）');
  assert.equal(peakHours([at('24', '22:00'), at('25', '09:00'), at('26', '09:00'), at('27', '22:00'), at('28', '15:00')]),
    '09 点 2 次、22 点 2 次、15 点 1 次（5 天有时刻）');
  assert.equal(peakHours([null, null]), null);
});

test('a day whose meals carry no energy reports 已记录摄入 as 未记录 instead of 0', () => {
  const key = '2026-11-24';
  const data = {
    days: [{ date: key, complete: false, energy: null, glucose: {}, slots: [], activity: {} }],
    meals: [{ date: key, ate: Date.parse(`${key}T09:50:00+08:00`), type: '早餐', energy: null, carbs: null, foods: [], samples: Array.from({ length: 5 }, () => ({ value: null })), change2h: null }],
    purchases: [],
  };
  const report = dayReport(data, new Map([[key, { samples: [] }]]), key).join('\n');
  assert.match(report, /\| 已记录摄入 \| 全天总消耗 \| 热量缺口 \|\n\| --- \| --- \| --- \|\n\| 未记录 \| 未记录 \| 未记录 \|/);
  assert.doesNotMatch(report, /已记录摄入 \| 0/);
});

test('week extremes fall back to the APP summary reading and its time, and say 未记录 without data', () => {
  const at = (time) => Date.parse(`2026-12-01T${time}:00+08:00`);
  const row = (glucose) => ({ record: { date: '2026-12-01', glucose } });
  assert.equal(extremeText(row({ min: 6.1, minAt: at('06:01') }), 'min', false), '6.1 mmol/L（2026-12-01 06:01）');
  assert.equal(extremeText(row({ max: 10.4 }), 'max', false), '10.4 mmol/L（2026-12-01，时间未记录）');
  assert.equal(extremeText(row({}), 'min', false), '未记录');
  assert.equal(extremeText(null, 'min', false), '未记录');
  assert.equal(extremeText([at('10:49'), 10.4, '2026-12-01'], 'max', true), '10.4 mmol/L（2026-12-01 10:49）');
  assert.equal(extremeText(null, 'max', true), '未记录');
});
