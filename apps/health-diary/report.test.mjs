import assert from 'node:assert/strict';
import { test } from 'node:test';
import { glucoseSummary } from './report.mjs';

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
