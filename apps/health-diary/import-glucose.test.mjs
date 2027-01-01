import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { acquireLock, analyze, buildPlan, dayFields, describePlan, matchMeal, mealFields, mergeFields, ownerKeys, periodFields, planDay, slotRows } from './import-glucose.mjs';
import { eightPoints, floor, gmi, glucoseStats, mealReactions, nearest, tierShares } from './glucose.mjs';
import { collectAttachments } from './diary.mjs';
import { energyKeys, planFoods, withDetailRows } from './food-import.mjs';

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
  assert.deepEqual(fields['记录类型'], ['纯血糖']);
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
  // 点数/截至写成完整一天的值：新数据点数更多时才会更新，这里不会。
  const dayRow = { record_id: 'recDay1', 日记: '2026-12-01', 凌晨: 5.5, '血糖 Excel': [{ name: 'old.xlsx', size: 1 }], ...Object.fromEntries(Object.keys(dayFields(analysis.days[0])).map((key) => [key, 1])), '血糖监测点数': 480 };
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
  // --overwrite 也不动 8 点（P1-6），非 APP 抄录日的汇总可以覆盖。
  const overwrite = buildPlan({ analysis, file: parsed, existing, overwrite: true });
  assert.equal(overwrite.dayUpserts[0].skipped.find(({ key }) => key === '凌晨').reason, '受保护');
  assert.equal(overwrite.dayUpserts[0].fields['血糖均值（mmol/L）'], dayFields(analysis.days[0])['血糖均值（mmol/L）']);
  assert.equal(buildPlan({ analysis, file: parsed, existing, forceAttach: true }).summary.attachments, 2);
  assert.deepEqual(mergeFields({ a: 1, b: null }, { a: 2 }, { overwrite: false }), { fields: {}, skipped: [{ key: 'a', reason: '已有值' }] });
});

test('eight points take the latest sample at or before the target (floor), matching the APP transcription', () => {
  // 12-01 02:58=7.3 / 03:01=7.4，APP 凌晨显示 7.3；11-28 晚餐 17:57，餐次记录 餐前 7.5@17:55、2h 7.2@19:55。
  const s = [[shanghai('2026-12-01', '02:58'), 7.3], [shanghai('2026-12-01', '03:01'), 7.4], [shanghai('2026-12-01', '17:55'), 7.5], [shanghai('2026-12-01', '17:58'), 7.6],
    [shanghai('2026-12-01', '19:55'), 7.2], [shanghai('2026-12-01', '19:58'), 7.4]];
  const points = eightPoints('2026-12-01', s, [{ start: shanghai('2026-12-01', '17:57'), slot: '晚餐' }]);
  assert.deepEqual([points.凌晨, points.晚餐前, points.晚餐后2h], [7.3, 7.5, 7.2]);
  assert.deepEqual([nearest(s, shanghai('2026-12-01', '03:00'))[1], nearest(s, shanghai('2026-12-01', '19:57'))[1]], [7.4, 7.4]);
  assert.equal(floor(s, shanghai('2026-12-01', '04:31')), null);
  assert.equal(floor([], 0), null);
  assert.equal(floor(s, shanghai('2026-12-01', '02:00')), null);
});

test('the pre-meal reading only comes from a sample at or before the meal within 5 minutes', () => {
  const meal = { start: shanghai('2026-12-01', '18:02'), slot: '晚餐' };
  const s = [[shanghai('2026-12-01', '17:58'), 6.1], [shanghai('2026-12-01', '18:05'), 6.9]];
  const [reaction] = mealReactions('2026-12-01', s, [meal]);
  assert.deepEqual([reaction.points[0][1], reaction.points[0][0]], [6.1, shanghai('2026-12-01', '17:58')]);
  assert.equal(nearest(s, meal.start)[1], 6.9);
  const [early] = mealReactions('2026-12-01', [[shanghai('2026-12-01', '17:50'), 6.1], [shanghai('2026-12-01', '18:05'), 6.9]], [meal]);
  assert.deepEqual([early.points[0], early.rise, early.swing], [null, null, null]);
  assert.equal(mealFields('2026-12-01', early, 'grid.xlsx')['血糖采样详情'], '来源：连续血糖 Excel（grid.xlsx）。；最高 6.9（18:05），升糖幅度 —，波动值 —');
});

test('the peak window is meal start → +2h or the next main meal, and a snack does not cut it short', () => {
  const lunch = { start: shanghai('2026-12-01', '13:10'), slot: '午餐' };
  const snack = { start: shanghai('2026-12-01', '14:20'), slot: '加餐' };
  const dinner = { start: shanghai('2026-12-01', '18:04'), slot: '晚餐' };
  const s = [[shanghai('2026-12-01', '13:10'), 7], [shanghai('2026-12-01', '14:40'), 9.6], [shanghai('2026-12-01', '15:20'), 10.1], [shanghai('2026-12-01', '15:40'), 11]];
  const [reaction] = mealReactions('2026-12-01', s, [lunch, snack, dinner]);
  // 加餐 14:20 不截断：14:40 的 9.6 仍算午餐的峰；15:10 之后的 10.1、11 超出 2 小时，不算。
  assert.deepEqual([reaction.next.start, reaction.peak[1], reaction.peak[0]], [snack.start, 9.6, shanghai('2026-12-01', '14:40')]);
  const [beforeDinner] = mealReactions('2026-12-01', s, [lunch, { start: shanghai('2026-12-01', '14:30'), slot: '晚餐' }]);
  assert.deepEqual([beforeDinner.peak[1], beforeDinner.peak[0]], [7, shanghai('2026-12-01', '13:10')]);
});

test('attachments are deduplicated by name and size on both the read and the import side', () => {
  const days = [
    { record_id: 'recA', '血糖 Excel': [{ name: 'mao-glucose-2026-12-02.xlsx', size: 89901, file_token: 't1' }, { name: 'mao-glucose-2026-11-24.xlsx', size: 158682, file_token: 't2' }] },
    { record_id: 'recB', '血糖 Excel': [{ name: 'mao-glucose-2026-12-02.xlsx', size: 89901, file_token: 't3' }] },
    { record_id: 'recC', '血糖 Excel': [{ name: 'mao-glucose-2026-12-02.xlsx', size: 89902, file_token: 't4' }, { name: 'notes.pdf', size: 1, file_token: 't5' }] },
  ];
  const attachments = collectAttachments(days);
  // 同名同大小只留一条（后出现的记录覆盖），不同大小或非 xlsx 各算各的。
  assert.deepEqual([...attachments.values()].map((file) => [file.row, file.name, file.token]).sort(), [['recA', 'mao-glucose-2026-11-24.xlsx', 't2'], ['recB', 'mao-glucose-2026-12-02.xlsx', 't3'], ['recC', 'mao-glucose-2026-12-02.xlsx', 't4']]);
  const analysis = analyze(parsed);
  const existing = { days: new Map([['2026-12-01', { record_id: 'recDay1', '血糖 Excel': [{ name: 'grid.xlsx', size: 1, file_token: 't9' }] }]]), meals: new Map(), report: null, slots: new Map() };
  const [day] = buildPlan({ analysis, file: parsed, existing, forceAttach: true }).dayUpserts;
  assert.deepEqual([day.attach, day.attachReason], [false, '已有同名同大小附件 grid.xlsx']);
  const [other] = buildPlan({ analysis, file: { ...parsed, size: 2 }, existing, forceAttach: true }).dayUpserts;
  assert.deepEqual([other.attach, other.attachReason], [true, '上传']);
  const [plain] = buildPlan({ analysis, file: { ...parsed, size: 2 }, existing }).dayUpserts;
  assert.deepEqual([plain.attach, plain.attachReason], [false, '原件统一归档于 2026-12-02']);
});

test('a new Excel is archived once even when every covered day already has an older attachment', () => {
  const analysis = analyze(parsed);
  const existing = { days: new Map(analysis.dates.map((date) => [date, {
    record_id: `day-${date}`, '血糖 Excel': [{ name: 'older.xlsx', size: 1 }],
  }])), meals: new Map(), report: null, slots: new Map() };
  const plan = buildPlan({ analysis, file: parsed, existing });
  assert.equal(plan.summary.attachments, 1);
  assert.deepEqual(plan.dayUpserts.filter((item) => item.attach).map((item) => item.date), ['2026-12-02']);
  assert.equal(buildPlan({ analysis, file: parsed, existing, attach: false }).summary.attachments, 0);
  assert.equal(buildPlan({ analysis, file: parsed, existing, forceAttach: true }).summary.attachments, 2);

  // 只要任意一天已经保存原件，同一文件就不再传到其他日期。
  existing.days.get('2026-12-01')['血糖 Excel'].push({ name: parsed.name, size: parsed.size });
  assert.equal(buildPlan({ analysis, file: parsed, existing }).summary.attachments, 0);
  assert.equal(buildPlan({ analysis, file: parsed, existing, forceAttach: true }).summary.attachments, 1);
});

test('attachment resume progress prevents archiving the same file again on a different day', () => {
  const analysis = analyze(parsed);
  const existing = { days: new Map(), meals: new Map(), report: null, slots: new Map() };
  const plan = buildPlan({ analysis, file: parsed, existing, resumed: { ids: {}, attachments: ['2026-12-01'] } });
  assert.equal(plan.summary.attachments, 0);
  assert.ok(plan.dayUpserts.every((item) => item.attachReason === '上次运行已上传'));
});

test('--overwrite leaves the eight points and APP-transcribed summaries alone, while a fuller sample count still updates', () => {
  const analysis = analyze(parsed);
  const app = { record_id: 'recApp', 日记: '2026-12-01', '数据来源和备注': '血糖来源：鱼跃安耐糖 APP 日视图截图 2 张。', '血糖监测点数': 300, '血糖统计截至': '2026-12-01T15:00:00.000+08:00',
    ...Object.fromEntries(Object.keys(dayFields(analysis.days[0])).map((key) => [key, 1])) };
  const excel = { ...app, record_id: 'recExcel', '数据来源和备注': '连续血糖来源：鱼跃安耐糖 Excel', '血糖监测点数': 10 };
  const existing = { days: new Map([['2026-12-01', app], ['2026-12-02', excel]]), meals: new Map(), report: null, slots: new Map() };
  const plan = buildPlan({ analysis, file: parsed, existing, overwrite: true });
  const reasons = (item) => Object.fromEntries(item.skipped.map(({ key, reason }) => [key, reason]));
  const [appDay, excelDay] = plan.dayUpserts;
  const summary = Object.keys(dayFields(analysis.days[0])).filter((key) => !['凌晨', '早餐前', '早餐后2h', '午餐前', '午餐后2h', '晚餐前', '晚餐后2h', '睡前', '血糖监测点数', '血糖统计截至'].includes(key));
  // APP 抄录日：8 点与汇总都受保护，只有点数/截至因数据更完整而更新。
  assert.deepEqual(Object.keys(appDay.fields), ['血糖监测点数', '血糖统计截至']);
  assert.deepEqual(Object.entries(reasons(appDay)).filter(([, reason]) => reason === '受保护').map(([key]) => key).sort(), [...summary, ...['凌晨', '早餐前', '早餐后2h', '午餐前', '午餐后2h', '晚餐前', '晚餐后2h', '睡前']].sort());
  // Excel 导入日：只有 8 点受保护（12-02 只算出凌晨/早餐前两格），汇总是 Excel 自己的，可以覆盖。
  assert.deepEqual(Object.entries(reasons(excelDay)).filter(([, reason]) => reason === '受保护').map(([key]) => key).sort(), ['凌晨', '早餐前']);
  assert.deepEqual(Object.keys(excelDay.fields).sort(), [...summary, '血糖监测点数', '血糖统计截至'].sort());
  assert.equal(plan.summary.dayReasons['受保护'], 21);
  const text = describePlan(plan, analysis, parsed);
  assert.match(text, /2026-12-01 更新 recApp：血糖监测点数、血糖统计截至 ｜ 跳过 19（受保护 19）/);
  assert.match(text, /受保护跳过：凌晨、早餐前、早餐后2h、午餐前、午餐后2h、晚餐前、晚餐后2h、睡前、血糖均值（mmol\/L）/);
  // 只补空模式下，APP 抄录日点数 300 → 480、截至 15:00 → 23:57 仍然更新；已经 480 点的不会退回 314。
  const fill = buildPlan({ analysis, file: parsed, existing });
  assert.deepEqual(fill.dayUpserts[0].fields, { 血糖监测点数: 480, 血糖统计截至: '2026-12-01T23:57:00+08:00' });
  const fuller = { ...app, '血糖监测点数': 500 };
  const [kept] = buildPlan({ analysis, file: parsed, existing: { ...existing, days: new Map([['2026-12-01', fuller]]) }, overwrite: true }).dayUpserts;
  assert.deepEqual([reasons(kept)['血糖监测点数'], reasons(kept)['血糖统计截至']], ['点数未增加', '点数未增加']);
  assert.deepEqual([kept.fields['血糖监测点数'], kept.fields['血糖统计截至']], [undefined, undefined]);
});

test('eight-point cells follow a user meal record when it has a value; Excel-generated meal rows do not count', () => {
  const analysis = analyze(parsed);
  // 11-28 的情形搬到这里：12-01 18:30 晚餐，餐次记录 餐前 7.5 / 2h 7.2，每日总览 7.6 / 7.4。
  const user = { record_id: 'recUserDinner', 餐次: ['晚餐'], 记录类型: ['实际'], 进食时间: '2026-12-01T18:30:00.000+08:00', 餐前血糖: 7.5, 餐后2h: 7.2, 血糖采样详情: '来源为用户提供的晚餐血糖记录。' };
  // 同一时刻还有一条导入生成的纯血糖行，不能挡住主人那条。
  const generatedDinner = { record_id: 'recGenDinner', 餐次: ['晚餐'], 记录类型: ['纯血糖'], 进食时间: '2026-12-01T18:30:00.000+08:00', 餐前血糖: 6.6, 餐后2h: 6.7, 血糖采样详情: '来源：连续血糖 Excel（grid.xlsx）。' };
  const generated = { record_id: 'recGenLunch', 餐次: ['午餐'], 记录类型: ['纯血糖'], 进食时间: '2026-12-01T12:00:00.000+08:00', 餐前血糖: 6.1, 餐后2h: 6.2, 血糖采样详情: '来源：连续血糖 Excel（grid.xlsx）。' };
  const row = { ...dayFields(analysis.days[0]), record_id: 'recDay1', 日记: '2026-12-01', 晚餐前: 7.6, 晚餐后2h: 7.4, 午餐前: 8.8 };
  const context = { file: parsed, overwrite: false, attach: false, meals: new Map([['2026-12-01 18:30', generatedDinner], ['user', user], ['2026-12-01 12:00', generated]]), resumed: { ids: {}, attachments: [] } };
  const item = planDay(analysis.days[0], row, context);
  assert.deepEqual(item.fields, { 晚餐前: 7.5, 晚餐后2h: 7.2, 数据来源和备注: '8 点以餐次记录为准：晚餐前 7.5、晚餐后2h 7.2' });
  // Excel 生成的午餐记录（6.1）不接管 午餐前，8.8 仍是「已有值」。
  assert.equal(Object.fromEntries(item.skipped.map(({ key, reason }) => [key, reason]))['午餐前'], '已有值');
  assert.equal(item.skipped.filter(({ reason }) => reason === '已一致').length, 18);
  // 再跑一次（即使 --overwrite）：餐次记录的值已经一致，备注不重复追加，零写入；其余 6 格 8 点仍受保护。
  const rerun = planDay(analysis.days[0], { ...row, 晚餐前: 7.5, 晚餐后2h: 7.2, 数据来源和备注: '8 点以餐次记录为准：晚餐前 7.5、晚餐后2h 7.2' }, { ...context, overwrite: true });
  assert.deepEqual([rerun.fields, Object.fromEntries(rerun.skipped.map(({ key, reason }) => [key, reason])).晚餐前, rerun.skipped.filter(({ reason }) => reason === '受保护').length], [{}, '已一致', 6]);
});

test('meal rows the owner re-typed as 纯血糖 are matched as already imported instead of created again', () => {
  const analysis = analyze(parsed);
  const typed = { record_id: 'recPure', 记录类型: ['纯血糖'], 进食时间: '2026-12-01T07:30:00.000+08:00', 餐前血糖: 7 };
  const existing = { days: new Map(), meals: new Map([['2026-12-01 07:30', typed]]), report: null, slots: new Map() };
  const item = buildPlan({ analysis, file: parsed, existing }).mealUpserts.find((entry) => entry.key === '2026-12-01 07:30');
  assert.equal(item.id, 'recPure');
  assert.equal(item.fields['餐前血糖'], undefined);
  assert.equal(buildPlan({ analysis, file: parsed, existing }).summary.mealCreates, analysis.days.flatMap((day) => day.reactions).length - 1);
  // --overwrite 也不改主人对餐次行的归类（实际/纯血糖）。
  const actual = { ...typed, 记录类型: ['实际'], 餐次: ['早餐'] };
  const forced = buildPlan({ analysis, file: parsed, overwrite: true, existing: { ...existing, meals: new Map([['2026-12-01 07:30', actual]]) } }).mealUpserts.find((entry) => entry.key === '2026-12-01 07:30');
  assert.deepEqual(Object.fromEntries(forced.skipped.filter(({ key }) => ownerKeys.has(key)).map(({ key, reason }) => [key, reason])), { 餐次: '受保护', 记录类型: '受保护' });
  assert.equal('记录类型' in forced.fields, false);
  assert.equal(forced.fields['餐后1h'], 9);
  // 主人手记的餐次行（采样详情不是 Excel 导入生成的）--overwrite 也不动，Excel 只补空。
  const noted = { record_id: 'recUser', 记录类型: ['实际'], 餐次: ['早餐'], 进食时间: '2026-12-01T07:30:00.000+08:00', 餐前血糖: 6.9, 餐后1h: 7.1, 血糖采样详情: '来源为用户提供的早餐血糖记录。' };
  const kept = buildPlan({ analysis, file: parsed, overwrite: true, existing: { ...existing, meals: new Map([['2026-12-01 07:30', noted]]) } }).mealUpserts.find((entry) => entry.key === '2026-12-01 07:30');
  assert.deepEqual(Object.keys(kept.fields), ['餐次名称', '餐后2h', '餐后3h', '餐后4h', '2h采样时间', '下次进食时间']);
  assert.deepEqual(kept.skipped.filter(({ reason }) => reason === '受保护').map(({ key }) => key), ['餐次', '记录类型', '进食时间', '餐前血糖', '餐后1h', '血糖采样详情', '整餐热量录入（kcal）', '热量来源']);
});

const mealRow = (id, time, slot, extra = {}) => ({ record_id: id, 餐次: [slot], 记录类型: ['纯血糖'], 进食时间: `2026-12-01T${time}:00.000+08:00`, ...extra });
const reasonsOf = (item) => Object.fromEntries(item.skipped.map(({ key, reason }) => [key, reason]));

test('event notes from the glucose app go to 豆包原文或备注 when the row has none and never overwrite the owner', () => {
  const notes = ['两个煮鸡蛋', '', '一个苹果', '杂粮饭 50 g', ''];
  const noted = { ...parsed, meals: parsed.meals.map((meal, index) => ({ ...meal, note: notes[index] })) };
  const analysis = analyze(noted);
  const [breakfast, lunch, snack] = analysis.days[0].reactions;
  assert.equal(mealFields('2026-12-01', breakfast, 'grid.xlsx')['豆包原文或备注'], '两个煮鸡蛋');
  assert.equal(mealFields('2026-12-01', lunch, 'grid.xlsx')['豆包原文或备注'], null);
  const imported = mealRow('recImported', '07:30', '早餐', { '豆包原文或备注': null, 餐前血糖: 7 });
  const owner = mealRow('recOwner', '18:30', '晚餐', { 记录类型: ['实际'], '热量（kcal）': '378.7', '豆包原文或备注': '主人 12-02 口述：鸡排、虾仁、秋葵' });
  const existing = { days: new Map(), meals: new Map([['2026-12-01 07:30', imported], ['2026-12-01 18:30', owner]]), report: null, slots: new Map() };
  const plan = buildPlan({ analysis, file: noted, existing });
  const byKey = Object.fromEntries(plan.mealUpserts.map((item) => [item.key, item]));
  // 已导入的空备注行补上；新建的行（15:00 加餐）直接带上；主人自己写了备注的行只是「已有值」。
  assert.equal(byKey['2026-12-01 07:30'].fields['豆包原文或备注'], '两个煮鸡蛋');
  assert.equal(byKey['2026-12-01 15:00'].fields['豆包原文或备注'], '一个苹果');
  assert.equal(reasonsOf(byKey['2026-12-01 18:30'])['豆包原文或备注'], '已有值');
  assert.equal('豆包原文或备注' in byKey['2026-12-01 12:00'].fields, false);
  assert.equal(reasonsOf(buildPlan({ analysis, file: noted, existing, overwrite: true }).mealUpserts.find((item) => item.key === '2026-12-01 18:30'))['豆包原文或备注'], '受保护');
  // 再跑一次：备注已一致，不再写。
  const rerun = buildPlan({ analysis, file: noted, existing: { ...existing, meals: new Map([['2026-12-01 07:30', { ...imported, '豆包原文或备注': '两个煮鸡蛋' }]]) } });
  assert.equal(reasonsOf(rerun.mealUpserts.find((item) => item.key === '2026-12-01 07:30'))['豆包原文或备注'], '已一致');
});

test('meals on the same day and slot within ±2 minutes are the same row: update instead of create', () => {
  const analysis = analyze(parsed);
  // 12-02 的情形：主人手记 17:39，Excel 事件 17:38。这里用 12-01 的四顿：07:30 早餐、12:00 午餐、15:00 加餐、18:30 晚餐。
  const meals = new Map([
    ['a', mealRow('rec1', '07:31', '早餐')],   // 差 1 分钟 → 同一条
    ['b', mealRow('rec2', '12:02', '午餐')],   // 差 2 分钟 → 同一条
    ['c', mealRow('rec3', '15:03', '加餐')],   // 差 3 分钟 → 不是
    ['d', mealRow('rec4', '18:30', '加餐')],   // 同一分钟但餐次不同 → 不是
    ['e', mealRow('rec5', '18:29')],           // 同一顿但没填餐次 → 仍认（已有的归类不矛盾）
  ]);
  const plan = buildPlan({ analysis, file: parsed, existing: { days: new Map(), meals, report: null, slots: new Map() } });
  assert.deepEqual(Object.fromEntries(plan.mealUpserts.map((item) => [item.key, item.id])), {
    '2026-12-01 07:30': 'rec1', '2026-12-01 12:00': 'rec2', '2026-12-01 15:00': null, '2026-12-01 18:30': 'rec5', '2026-12-02 02:00': null,
  });
  assert.deepEqual([plan.summary.mealUpdates, plan.summary.mealCreates, plan.summary.mealDuplicates, plan.summary.mealConflicts], [3, 2, 0, 0]);
  // 餐次相同的 18:29（rec5）和餐次不同的 18:30 加餐（rec4）不会互相当成重复。
  assert.deepEqual(plan.mealUpserts.find((item) => item.key === '2026-12-01 18:30').duplicates, []);
  // 跨天不算：12-02 00:01 的晚餐事件不会认 12-01 23:59 的晚餐行，哪怕只差 2 分钟。
  const beforeMidnight = new Map([['x', mealRow('recLate', '23:59', '晚餐')]]);
  assert.deepEqual(matchMeal(beforeMidnight, '2026-12-02', { start: shanghai('2026-12-02', '00:01'), slot: '晚餐' }), { row: null, duplicates: [], conflicts: [] });
});

test('duplicate rows within the tolerance keep the fuller one, mark the empty one for deletion and report both', () => {
  const analysis = analyze(parsed);
  const dinner = analysis.days[0].reactions[3];
  const glucose = Object.fromEntries(Object.entries(mealFields('2026-12-01', dinner, 'grid.xlsx')).filter(([key]) => key !== '豆包原文或备注'));
  // 主人手记 18:31（有热量、有备注）+ 之前导入生成的 18:29 纯血糖行：保留主人那条，删掉空的那条。
  const owner = mealRow('recOwner', '18:31', '晚餐', { 记录类型: ['实际'], '热量（kcal）': '378.7', '豆包原文或备注': '主人 12-02 口述：鸡排、虾仁、秋葵' });
  const generated = { ...glucose, record_id: 'recGen', 进食时间: '2026-12-01T18:29:00.000+08:00' };
  const plan = buildPlan({ analysis, file: parsed, existing: { days: new Map(), meals: new Map([['owner', owner], ['gen', generated]]), report: null, slots: new Map() } });
  const kept = plan.mealUpserts.find((item) => item.key === '2026-12-01 18:30');
  assert.equal(kept.id, 'recOwner');
  assert.deepEqual(kept.duplicates.map(({ record_id }) => record_id), ['recGen']);
  assert.deepEqual(kept.conflicts, []);
  assert.equal(kept.fields['餐前血糖'], 9);
  assert.deepEqual([plan.summary.mealUpdates, plan.summary.mealCreates, plan.summary.mealDuplicates], [1, 4, 1]);
  const text = describePlan(plan, analysis, parsed);
  assert.match(text, /餐次记录：更新 1 条、新建 4 条；[^\n]*；重复行 删除 1 条\n/);
  assert.match(text, /  2026-12-01 18:30 更新 recOwner：[^\n]*\n    重复行（同日同餐次，相差 ≤ 2 分钟）：保留 recOwner（字段更全）；删除空行 recGen（18:29 纯血糖，无热量无备注）\n/);
  // 两条都有内容时都不删，报告里请人工合并。
  const both = { ...owner, record_id: 'recBoth', 进食时间: '2026-12-01T18:29:00.000+08:00' };
  const conflict = buildPlan({ analysis, file: parsed, existing: { days: new Map(), meals: new Map([['owner', owner], ['both', both]]), report: null, slots: new Map() } });
  const item = conflict.mealUpserts.find((entry) => entry.key === '2026-12-01 18:30');
  assert.deepEqual([item.id, item.duplicates, item.conflicts.map(({ record_id }) => record_id)], ['recOwner', [], ['recBoth']]);
  assert.equal(conflict.summary.mealConflicts, 1);
  assert.match(describePlan(conflict, analysis, parsed), /都有内容未删，请人工合并 recBoth（18:29 实际）/);
});

// 12-04 三条真实备注 + 事件表热量（只有晚餐填了 370），再加两条新记法的假设行：午餐只写「吃了啥 + 约 600 kcal」，加餐带区间，12-02 早餐事件表 500 而备注写约 600。
const estimated = { ...parsed, meals: [
  { start: shanghai('2026-12-01', '07:30'), slot: '早餐', note: '134g 西红柿。两个煮鸡蛋，两个黄花鱼丸，一杯散养水牛的酸奶，一个甜玉米段', energy: null },
  { start: shanghai('2026-12-01', '12:00'), slot: '午餐', note: '中午吃了炒菜和米饭，约 600 kcal', energy: null },
  { start: shanghai('2026-12-01', '15:00'), slot: '加餐', note: '一个苹果 550–650 kcal', energy: null },
  { start: shanghai('2026-12-01', '18:30'), slot: '晚餐', note: '甜玉米鸡蛋酱罗马生菜5只虾仁洋葱青椒黄瓜鸡胸肉杏鲍菇370 kcal蛋白48g碳水26g', energy: 370 },
  { start: shanghai('2026-12-02', '02:00'), slot: '早餐', note: '约 600 kcal', energy: 500 },
] };
const energyOf = (item) => Object.fromEntries(energyKeys.filter((key) => key in item.fields).map((key) => [key, item.fields[key]]));
const energyReasons = (item) => Object.fromEntries(item.skipped.filter(({ key }) => energyKeys.includes(key)).map(({ key, reason }) => [key, reason]));
const none = { days: new Map(), meals: new Map(), report: null, slots: new Map() };

test('事件表的摄入热量与备注里的估算写进整餐热量录入并标「豆包估算」：区间取中位并记上下限，事件表有值时备注的单值不用、区间照补', () => {
  const analysis = analyze(estimated);
  const plan = buildPlan({ analysis, file: estimated, existing: none });
  const byKey = Object.fromEntries(plan.mealUpserts.map((item) => [item.key, item]));
  assert.deepEqual(Object.fromEntries(Object.entries(byKey).map(([key, item]) => [key, energyOf(item)])), {
    '2026-12-01 07:30': {},
    '2026-12-01 12:00': { '整餐热量录入（kcal）': 600, '热量来源': ['豆包估算'] },
    '2026-12-01 15:00': { '整餐热量录入（kcal）': 600, '热量来源': ['豆包估算'], '热量区间下限（kcal）': 550, '热量区间上限（kcal）': 650 },
    '2026-12-01 18:30': { '整餐热量录入（kcal）': 370, '热量来源': ['豆包估算'], '整餐碳水录入（g）': 26, '整餐蛋白质录入（g）': 48 },
    '2026-12-02 02:00': { '整餐热量录入（kcal）': 500, '热量来源': ['豆包估算'] },
  });
  assert.equal('整餐热量录入（kcal）' in mealFields('2026-12-01', analysis.days[0].reactions[0], 'grid.xlsx'), false);
  assert.match(describePlan(plan, analysis, estimated), /2026-12-01 18:30 新建：[^\n]*豆包原文或备注、整餐热量录入（kcal）、热量来源/);
  // 备注照常交给食物管线，热量处理不打断它：晚餐那段还是 9 项（这里没有目录，全部列为未匹配、不新建）；午餐列出炒菜、米饭，明细为空，不报错。
  const noted = plan.mealUpserts.filter((item) => item.note?.trim()).map((item) => ({ ...item, id: item.id ?? `rec-${item.key}` }));
  const food = withDetailRows(planFoods({ meals: noted, catalog: [] }), { catalog: [], preview: true });
  const [breakfast, lunch, snack, dinner, morning] = food.plans;
  assert.deepEqual([breakfast.resolved.length, lunch.resolved.map((item) => item.名称), lunch.unmatched, snack.unmatched, dinner.resolved.length, morning.resolved.length], [5, ['炒菜', '米饭'], ['炒菜', '米饭'], ['苹果'], 9, 0]);
  assert.deepEqual([food.details, dinner.total, dinner.estimate], [[], { kcal: 370, prot: 48, carb: 26, fat: null }, { low: null, high: null, hedged: false }]);
});

test('行里已有整餐热量录入（主人手填或上次导入）就不被导入覆盖：录入与来源一起跳过，--overwrite 也不动；录入一致时才补空的来源', () => {
  const analysis = analyze(estimated);
  const key = '2026-12-01 18:30';
  // 主人手填 450、来源「实测」；事件表说 370。默认只补空 → 已有值；--overwrite → 受保护。来源不会被改成豆包估算。
  const hand = mealRow('recHand', '18:30', '晚餐', { 记录类型: ['实际'], '整餐热量录入（kcal）': 450, '热量来源': ['实测'] });
  const existing = { ...none, meals: new Map([[key, hand]]) };
  const kept = buildPlan({ analysis, file: estimated, existing }).mealUpserts.find((item) => item.key === key);
  assert.deepEqual([kept.id, energyOf(kept), energyReasons(kept)], ['recHand', {}, { '整餐热量录入（kcal）': '已有值', '热量来源': '已有值', '整餐碳水录入（g）': '已有值', '整餐蛋白质录入（g）': '已有值' }]);
  const forced = buildPlan({ analysis, file: estimated, existing, overwrite: true }).mealUpserts.find((item) => item.key === key);
  assert.deepEqual([energyOf(forced), energyReasons(forced)], [{}, { '整餐热量录入（kcal）': '受保护', '热量来源': '受保护', '整餐碳水录入（g）': '受保护', '整餐蛋白质录入（g）': '受保护' }]);
  // 手填的录入但来源还空着（11-26 早餐的情形）：事件表的值与手填不一致时，来源照样不写。
  const unlabeled = { ...none, meals: new Map([[key, mealRow('recManual', '18:30', '晚餐', { 记录类型: ['实际'], '整餐热量录入（kcal）': 450 })]]) };
  const quiet = buildPlan({ analysis, file: estimated, existing: unlabeled }).mealUpserts.find((item) => item.key === key);
  assert.deepEqual([energyOf(quiet), energyReasons(quiet)], [{}, { '整餐热量录入（kcal）': '已有值', '热量来源': '已有值', '整餐碳水录入（g）': '已有值', '整餐蛋白质录入（g）': '已有值' }]);
  // 上次导入写过 370 / 豆包估算：再跑是「已一致」，零写入。
  const done = { ...none, meals: new Map([[key, mealRow('recDone', '18:30', '晚餐', { '整餐热量录入（kcal）': 370, '热量来源': ['豆包估算'] })]]) };
  const rerun = buildPlan({ analysis, file: estimated, existing: done }).mealUpserts.find((item) => item.key === key);
  assert.deepEqual([energyOf(rerun), energyReasons(rerun)], [{ '整餐碳水录入（g）': 26, '整餐蛋白质录入（g）': 48 }, { '整餐热量录入（kcal）': '已一致', '热量来源': '已一致' }]);
  // 人工照事件表填过同样的 370、来源空着：录入已一致，来源补上「豆包估算」。
  const sameValue = { ...none, meals: new Map([[key, mealRow('recSame', '18:30', '晚餐', { 记录类型: ['实际'], '整餐热量录入（kcal）': 370 })]]) };
  const filled = buildPlan({ analysis, file: estimated, existing: sameValue }).mealUpserts.find((item) => item.key === key);
  assert.deepEqual([energyOf(filled), energyReasons(filled)], [{ '热量来源': ['豆包估算'], '整餐碳水录入（g）': 26, '整餐蛋白质录入（g）': 48 }, { '整餐热量录入（kcal）': '已一致' }]);
});

test('餐次既无热量也无食物备注时默认写入 500 kcal（其他估算），不覆盖已有明细热量或手记餐次，且重跑幂等', () => {
  const blankFile = { ...parsed, meals: [
    { start: shanghai('2026-12-01', '07:30'), slot: '早餐', note: '', energy: 360 },
    { start: shanghai('2026-12-01', '12:00'), slot: '午餐', note: '', energy: null },
    { start: shanghai('2026-12-01', '18:30'), slot: '晚餐', note: '', energy: null },
    { start: shanghai('2026-12-01', '20:00'), slot: '加餐', note: '200ml 纯牛奶', energy: null },
  ] };
  const analysis = analyze(blankFile);
  const fresh = buildPlan({ analysis, file: blankFile, existing: none });
  const byKey = Object.fromEntries(fresh.mealUpserts.map((item) => [item.key, item]));
  assert.deepEqual(energyOf(byKey['2026-12-01 07:30']), { '整餐热量录入（kcal）': 360, '热量来源': ['豆包估算'] });
  assert.deepEqual(energyOf(byKey['2026-12-01 12:00']), { '整餐热量录入（kcal）': 500, '热量来源': ['其他估算'] });
  assert.deepEqual(energyOf(byKey['2026-12-01 18:30']), { '整餐热量录入（kcal）': 500, '热量来源': ['其他估算'] });
  assert.deepEqual(energyOf(byKey['2026-12-01 20:00']), {});
  // 已有明细热量（整餐录入为空）或已有备注的餐次：默认 500 不覆盖；已是默认 500 的重跑零写入；Excel 导入的空行会补 500。
  const withDetail = mealRow('recDetail', '12:00', '午餐', { '热量（kcal）': '420', '血糖采样详情': '来源：连续血糖 Excel（old.xlsx）。' });
  const emptyExcel = mealRow('recEmpty', '18:30', '晚餐', { '血糖采样详情': '来源：连续血糖 Excel（old.xlsx）。' });
  const existing = { ...none, meals: new Map([['12:00', withDetail], ['18:30', emptyExcel]]) };
  const plan = buildPlan({ analysis, file: blankFile, existing });
  const lunch = plan.mealUpserts.find((item) => item.key === '2026-12-01 12:00');
  const dinner = plan.mealUpserts.find((item) => item.key === '2026-12-01 18:30');
  assert.deepEqual([energyOf(lunch), energyReasons(lunch)], [{}, { '整餐热量录入（kcal）': '已有值', '热量来源': '已有值' }]);
  assert.deepEqual(energyOf(dinner), { '整餐热量录入（kcal）': 500, '热量来源': ['其他估算'] });
  const saved = mealRow('recSaved', '18:30', '晚餐', { '热量（kcal）': '500', '整餐热量录入（kcal）': 500, '热量来源': ['其他估算'], '血糖采样详情': '来源：连续血糖 Excel（grid.xlsx）。' });
  const rerun = buildPlan({ analysis, file: blankFile, existing: { ...none, meals: new Map([['18:30', saved]]) } }).mealUpserts.find((item) => item.key === '2026-12-01 18:30');
  assert.deepEqual([energyOf(rerun), energyReasons(rerun)], [{}, { '整餐热量录入（kcal）': '已一致', '热量来源': '已一致' }]);
});

test('a resumed run reuses recorded ids and uploads instead of creating again', () => {
  const analysis = analyze(parsed);
  const resumed = { file: 'grid.xlsx', size: 1, steps: ['每日总览', '餐次记录'], ids: { 'day:2026-12-01': 'recFromLast', 'meal:2026-12-01 07:30': 'recMealLast', report: 'recReportLast', 'slot:全天': 'recSlotLast' }, attachments: ['2026-12-01'] };
  const plan = buildPlan({ analysis, file: parsed, existing: { days: new Map(), meals: new Map(), report: null, slots: new Map() }, resumed });
  assert.equal(plan.summary.dayCreates, 1);
  assert.equal(plan.dayUpserts[0].id, 'recFromLast');
  assert.equal(plan.dayUpserts[0].attach, false);
  assert.equal(plan.dayUpserts[0].attachReason, '上次运行已上传');
  assert.equal(plan.mealUpserts.find((item) => item.key === '2026-12-01 07:30').id, 'recMealLast');
  assert.equal(plan.report.id, 'recReportLast');
  assert.equal(plan.slots.find((item) => item.name === '全天').id, 'recSlotLast');
});

test('the single-instance lock refuses a second holder and takes over a stale lock', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shanjian-lock-'));
  const path = join(directory, 'import-glucose.lock');
  try {
    const held = await acquireLock(path);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).pid, process.pid);
    await assert.rejects(acquireLock(path), /已有导入在进行（PID \d+，锁文件 .+），请等它结束后再试。/);
    await assert.rejects(acquireLock(path), /已有导入在进行/);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).pid, process.pid);
    await held.release();
    const again = await acquireLock(path);
    await again.release();
    await assert.rejects(readFile(path), { code: 'ENOENT' });
    // 进程已经不在的锁、内容损坏的锁都视为残留并接管。
    const child = spawnSync(process.execPath, ['-e', 'process.exit(0)']);
    assert.equal(child.status, 0);
    await writeFile(path, JSON.stringify({ pid: child.pid }));
    (await acquireLock(path)).release();
    await writeFile(path, 'not json');
    const stale = await acquireLock(path);
    await stale.release();
    // 重复 release 忽略 ENOENT，不抛错。
    await stale.release();
    await assert.rejects(readFile(path), { code: 'ENOENT' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('analyze sorts and deduplicates samples, excludes conflicting timestamps, and includes first-day 00:00–06:00 in 夜间 slot', () => {
  const t1 = shanghai('2026-12-01', '02:00');
  const t2 = shanghai('2026-12-01', '03:00');
  const t3 = shanghai('2026-12-01', '10:00');
  // 乱序 + 重复同值（t1）+ 冲突异值（t3）+ 首日凌晨高血糖（t2=12.0 应计入夜间高血糖%）。
  const messy = {
    samples: [[t3, 6.0], [t2, 12.0], [t1, 5.0], [t1, 5.0], [t3, 9.9]],
    meals: [],
    exercises: [],
  };
  const analysis = analyze(messy);
  assert.equal(analysis.period.count, 2);
  assert.deepEqual([...analysis.conflicts], [t3]);
  const night = analysis.slots.find((slot) => slot.name === '夜间');
  assert.equal(night.count, 2);
  assert.equal(night.normal, 50);
  assert.equal(night.high, 50);
});

test('same() does not treat non-ISO strings like "1" and "01" as equal timestamps, and recordedMeal ignores invalid 进食时间', () => {
  const merged = mergeFields({ note: '01' }, { note: '1' }, { overwrite: false });
  assert.deepEqual(merged, { fields: {}, skipped: [{ key: 'note', reason: '已有值' }] });
  const analysis = analyze(parsed);
  const badMeal = { record_id: 'recBad', 餐次: ['早餐'], 记录类型: ['实际'], 进食时间: 'not-a-date', 餐前血糖: 6.5 };
  const context = { file: parsed, overwrite: false, attach: false, meals: new Map([['bad', badMeal]]), resumed: { ids: {}, attachments: [] } };
  assert.doesNotThrow(() => planDay(analysis.days[0], null, context));
});
