import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze, buildPlan, dayFields, mealFields, mergeFields, periodFields, slotRows } from './import-glucose.mjs';
import { eightPoints, gmi, glucoseStats, mealReactions, nearest, tierShares } from './glucose.mjs';

const minute = 60000;
const hour = 60 * minute;
const dayMs = 24 * hour;
const shanghai = (date, time) => Date.parse(`${date}T${time}:00+08:00`);
// 12-01 全天 3 分钟一格：0–6 点 5.0，6–8 点 7.0，8–22 点 9.0，22–24 点 6.0；12-02 只有 0–3 点 5.0。
const grid = (from, to, value) => { const rows = []; for (let at = from; at < to; at += 3 * minute) rows.push([at, value]); return rows; };
const d1 = shanghai('2026-12-01', '00:00');
const d2 = shanghai('2026-12-02', '00:00');
const samples = [...grid(d1, d1 + 6 * hour, 5), ...grid(d1 + 6 * hour, d1 + 8 * hour, 7), ...grid(d1 + 8 * hour, d1 + 22 * hour, 9),
  ...grid(d1 + 22 * hour, d1 + dayMs, 6), ...grid(d2, d2 + 3 * hour, 5)];
const meals = [
  { start: shanghai('2026-12-01', '07:30'), slot: '早餐' }, { start: shanghai('2026-12-01', '12:00'), slot: '午餐' },
  { start: shanghai('2026-12-01', '15:00'), slot: '加餐' }, { start: shanghai('2026-12-01', '18:30'), slot: '晚餐' },
  { start: shanghai('2026-12-02', '02:00'), slot: '早餐' },
];
const parsed = { samples, meals, exercises: [], name: 'grid.xlsx', size: 1 };

test('nearest picks the closest sample and prefers the earlier one on ties', () => {
  const list = [[0, 1], [10, 2], [20, 3]];
  assert.equal(nearest(list, 4)[0], 0);
  assert.equal(nearest(list, 5)[0], 0);
  assert.equal(nearest(list, 6)[0], 10);
  assert.equal(nearest(list, 20 + 31 * minute), null);
  assert.equal(nearest([], 0), null);
});

test('glucoseStats uses the population standard deviation and earliest extremes', () => {
  const stats = glucoseStats([[0, 4], [10, 10], [20, 7], [30, 4]]);
  assert.equal(stats.mean, 6.25);
  assert.equal(stats.sd, Math.sqrt((2.25 ** 2 * 2 + 3.75 ** 2 + 0.75 ** 2) / 4));
  assert.deepEqual([stats.min, stats.minAt, stats.swing], [4, 0, 6]);
  assert.equal(gmi(5).toFixed(2), '5.46');
  const tiers = tierShares([[0, 14], [10, 10.1], [20, 10], [30, 3.9], [40, 3.8], [50, 2.9], [60, 3]]);
  assert.deepEqual(Object.values(tiers).map((value) => value.toFixed(6)), [(100 / 7).toFixed(6), (100 / 7).toFixed(6), (200 / 7).toFixed(6), (200 / 7).toFixed(6), (100 / 7).toFixed(6)]);
});

test('eight points follow the official rule: 03:00 sample, 22–23 mean, earliest meal of each type, +2h', () => {
  const points = eightPoints('2026-12-01', samples, meals);
  assert.deepEqual(points, {
    凌晨: 5, 早餐前: 7, 早餐后2h: 9, 午餐前: 9, 午餐后2h: 9, 晚餐前: 9, 晚餐后2h: 9, 睡前: 6,
    meals: { 早餐: meals[0].start, 午餐: meals[1].start, 晚餐: meals[3].start },
  });
  assert.equal(eightPoints('2026-12-02', samples, meals)['晚餐前'], null);
});

test('meal reactions read 0–4h samples, peak before the next meal, rise, swing and crossed hours', () => {
  const [breakfast, lunch, snack, dinner] = mealReactions('2026-12-01', samples, meals);
  assert.deepEqual(breakfast.points.map((point) => point[1]), [7, 9, 9, 9, 9]);
  assert.deepEqual([breakfast.peak[1], breakfast.peak[0]], [9, d1 + 8 * hour]);
  assert.deepEqual([breakfast.rise, breakfast.swing, breakfast.crossed], [2, 2, []]);
  assert.deepEqual([dinner.points[4][1], dinner.next.start, dinner.crossed], [6, meals[4].start, []]);
  const fields = mealFields('2026-12-01', breakfast, 'grid.xlsx');
  assert.equal(fields['餐次名称'], '2026-12-01 07:30 早餐');
  assert.equal(fields['血糖采样详情'], '来源：连续血糖 Excel（grid.xlsx）。餐前 07:30 为 7.0；1h 08:30 为 9.0；2h 09:30 为 9.0；3h 10:30 为 9.0；4h 11:30 为 9.0；最高 9.0（08:00），升糖幅度 2.0，波动值 2.0');
  assert.equal(fields['下次进食时间'], '2026-12-01T12:00:00+08:00');
  const late = mealReactions('2026-12-02', samples, meals)[0];
  assert.deepEqual([late.points[2], late.points[4], late.rise], [null, null, 0]);
});

test('period and slot summaries use the fitted windows and the official formulas', () => {
  const analysis = analyze(parsed);
  const period = periodFields(analysis, 'grid.xlsx');
  // 12-01：均值 (6·5+2·7+14·9+2·6)/24，12-02 只有 5.0 的 60 点。
  const day1Mean = (6 * 5 + 2 * 7 + 14 * 9 + 2 * 6) / 24;
  assert.equal(period['有效测量'], samples.length);
  assert.equal(period['平均值MG'], Number(((day1Mean * 480 + 5 * 60) / 540).toFixed(2)));
  assert.equal(period['GMI'], Number(gmi((day1Mean * 480 + 300) / 540).toFixed(2)));
  assert.equal(period['TIR'], 100);
  // 餐前 = 进食前 60 分钟窗口均值再按餐平均；餐后 Nh = 进食起 N 小时窗口均值再按餐平均。
  assert.equal(period['餐前1h平均'], 7.8);
  assert.equal(period['早餐前1h平均'], 6);
  assert.equal(period['餐后2h平均'], 8.1);
  const slots = Object.fromEntries(slotRows(analysis).map((row) => [row['时段'][0], [row['正常%'], row['高血糖%'], row['低血糖%']]]));
  assert.deepEqual(slots['全天'], [100, 0, 0]);
  assert.deepEqual(slots['凌晨'], [100, 0, 0]);
  assert.equal(slotRows(analysis)[0]['报告名称'], '连续血糖 Excel 导入 2026-12-01 ~ 2026-12-02');
});

test('buildPlan fills only empty fields, matches meals by day and minute, and skips attachments already present', () => {
  const analysis = analyze(parsed);
  const dayRow = { record_id: 'recDay1', 日记: '2026-12-01', 凌晨: 5.5, '血糖 Excel': [{ name: 'old.xlsx', size: 1 }], ...Object.fromEntries(Object.keys(dayFields(analysis.days[0])).map((key) => [key, 1])) };
  const mealRow = { record_id: 'recMeal1', 进食时间: '2026-12-01T07:30:00+08:00', 餐前血糖: 6.9 };
  const existing = {
    days: new Map([['2026-12-01', dayRow]]), meals: new Map([['2026-12-01 07:30', mealRow]]),
    report: { record_id: 'recReport' }, slots: new Map([['全天', { record_id: 'recSlot' }]]),
  };
  const plan = buildPlan({ analysis, file: parsed, existing });
  assert.equal(plan.summary.dayCreates, 1);
  assert.equal(plan.summary.dayUpdates, 1);
  const day1 = plan.dayUpserts.find((item) => item.date === '2026-12-01');
  assert.deepEqual(day1.fields, {});
  assert.equal(day1.skipped.length, 21);
  assert.equal(day1.attach, false);
  assert.deepEqual(plan.dayUpserts.find((item) => item.date === '2026-12-02').fields['日记'], '2026-12-02');
  assert.equal(plan.mealUpserts.filter((item) => item.id).length, 1);
  assert.equal(plan.mealUpserts.find((item) => item.key === '2026-12-01 07:30').fields['餐前血糖'], undefined);
  assert.equal(plan.summary.mealCreates, 4);
  assert.equal(plan.report.id, 'recReport');
  assert.equal(plan.slots.filter((item) => item.id).length, 1);
  assert.equal(plan.slots.find((item) => item.id).id, 'recSlot');
  // 第二次导入：字段已填满、附件已上传，计划应为零写入。
  const filled = { ...dayRow, 凌晨: 5, '血糖 Excel': [{ name: 'grid.xlsx', size: 1 }] };
  const fullMeals = new Map(analysis.days.flatMap((day) => day.reactions.map((reaction) => [
    `${day.date} ${new Date(reaction.meal.start + 8 * hour).toISOString().slice(11, 16)}`,
    { record_id: `rec-${day.date}-${reaction.meal.start}`, ...mealFields(day.date, reaction, 'grid.xlsx') },
  ])));
  const rerun = buildPlan({ analysis, file: parsed, existing: { ...existing, days: new Map([['2026-12-01', filled], ['2026-12-02', { ...filled, record_id: 'recDay2', 日记: '2026-12-02' }]]), meals: fullMeals } });
  assert.equal(rerun.summary.dayFields + rerun.summary.mealFields, 0);
  assert.equal(rerun.summary.dayCreates + rerun.summary.mealCreates, 0);
  assert.equal(rerun.summary.attachments, 0);
  assert.equal(rerun.summary.slotCreates, 9);
  assert.equal(buildPlan({ analysis, file: parsed, existing, overwrite: true }).dayUpserts[0].fields['凌晨'], 5);
  assert.equal(buildPlan({ analysis, file: parsed, existing, forceAttach: true }).summary.attachments, 2);
  assert.deepEqual(mergeFields({ a: 1, b: null }, { a: 2 }, false), { fields: {}, skipped: ['a'] });
});
