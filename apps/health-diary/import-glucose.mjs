// 连续血糖 Excel → 飞书健康日记：解析、计算全部派生指标、幂等写入每日总览/餐次记录/血糖报告/时段达标，并归档附件。
// 用法：node apps/health-diary/import-glucose.mjs --file <xlsx> [--dry-run] [--no-attach] [--force-attach] [--overwrite] [--json]
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRecords, parseGlucoseFile, records, updateRecords, uploadAttachment } from './feishu.mjs';
import { eightPoints, gmi, glucoseStats, localClock, localDay, mealReactions, midnight, mealTypes, tierShares, windowSamples } from './glucose.mjs';

const hourMs = 3600000;
const dayMs = 24 * hourMs;
const round = (value, digits = 1) => value == null || !Number.isFinite(value) ? null : Number(value.toFixed(digits));
const empty = (value) => value == null || value === '' || (Array.isArray(value) && !value.length);
const iso = (at) => at == null ? null : `${localDay(at)}T${localClock(at)}:00+08:00`;
const average = (values) => { const known = values.filter((value) => value != null); return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null; };
const windowMean = (samples, start, end) => { const window = windowSamples(samples, start, end); return window.length ? average(window.map(([, value]) => value)) : null; };
const reportFields = ['报告名称', '周期起', '周期止', '有效测量', '总测量', '平均值MG', '标准差SD', '变异系数CV', '最低值', '最高值', '最大波动LAGE',
  'TIR', 'TAR', 'TBR', '非常高%', '偏高%', '正常%', '偏低%', '非常低%', 'GMI', '餐前1h平均', '早餐前1h平均', '餐后1h平均', '餐后2h平均', '餐后3h平均', '数据来源', '备注'];
const slotFields = ['报告名称', '时段', '正常%', '高血糖%', '低血糖%', '备注'];
const mealGlucoseFields = ['餐前血糖', '餐后1h', '餐后2h', '餐后3h', '餐后4h', '2h采样时间', '下次进食时间', '跨餐时点', '血糖采样详情'];

// 时段达标的窗口定义（2026-11-24～12-02 样本对 APP 百分比拟合，残差见 slotNotes）。
// 这里的「凌晨」是 00:00–05:00 的时段窗口，与 8 点血糖里 dawnPointHour = 3 那一格不是一回事。
export const slotWindows = {
  全天: () => [0, dayMs],
  夜间: () => [23 * hourMs, dayMs + 6 * hourMs],
  凌晨: () => [0, 5 * hourMs],
  晚上睡前: () => [22 * hourMs, 23 * hourMs],
};
// 餐前 = 前一时段结束 → 本餐（早餐前从 05:00 起，午餐前从早餐后 2.5 小时起，晚餐前从午餐后 2 小时起；前餐缺失时退回餐前 1 小时）；餐后 = 进食起 2 小时（主人原话）。
const preMealStart = (type, meal, meals, date) => {
  if (type === '早餐') return midnight(date) + 5 * hourMs;
  const previous = firstMeal(meals, type === '午餐' ? '早餐' : '午餐', meal.start);
  return previous ? previous.start + (type === '午餐' ? 2.5 : 2) * hourMs : meal.start - hourMs;
};
const postMealWindow = [0, 2 * hourMs];
const preMealHour = [-hourMs, 0];
function firstMeal(meals, slot, before) {
  return meals.find((meal) => meal.slot === slot && localDay(meal.start) === localDay(before)) ?? null;
}

export function analyze(parsed) {
  const samples = parsed.samples;
  const meals = [...parsed.meals].sort((left, right) => left.start - right.start);
  const dates = [...new Set(samples.map(([at]) => localDay(at)))];
  const days = dates.map((date) => {
    const start = midnight(date);
    const daySamples = windowSamples(samples, start, start + dayMs);
    return {
      date, stats: glucoseStats(daySamples), until: daySamples.at(-1)[0],
      points: eightPoints(date, samples, meals), reactions: mealReactions(date, samples, meals),
    };
  });
  const stats = glucoseStats(samples);
  const tiers = tierShares(samples);
  const perMeal = meals.map((meal) => ({
    slot: meal.slot,
    pre: windowMean(samples, meal.start + preMealHour[0], meal.start + preMealHour[1]),
    post: [1, 2, 3].map((hours) => windowMean(samples, meal.start, meal.start + hours * hourMs)),
  }));
  const inRange = (value) => value >= 3.9 && value <= 10;
  const slots = [...Object.keys(slotWindows), ...mealTypes.flatMap((type) => [`${type}前`, `${type}后`])].map((name) => {
    const windows = [];
    for (const date of dates) {
      const start = midnight(date);
      if (name in slotWindows) {
        const [from, to] = slotWindows[name]();
        windows.push([start + from, start + to]);
        continue;
      }
      const type = name.slice(0, 2);
      const meal = firstMeal(meals, type, start + 12 * hourMs);
      if (!meal) continue;
      if (name.endsWith('后')) windows.push([meal.start + postMealWindow[0], meal.start + postMealWindow[1]]);
      else {
        const from = preMealStart(type, meal, meals, date);
        if (from < meal.start) windows.push([from, meal.start]);
      }
    }
    const window = windows.flatMap(([from, to]) => windowSamples(samples, from, to));
    const share = (test) => window.length ? (window.filter(([, value]) => test(value)).length / window.length) * 100 : null;
    return { name, count: window.length, normal: share(inRange), high: share((value) => value > 10), low: share((value) => value < 3.9) };
  });
  return {
    dates, days, slots,
    period: {
      count: stats.count, mean: stats.mean, sd: stats.sd, cv: stats.cv, min: stats.min, max: stats.max, lage: stats.swing,
      tir: stats.tir, tar: stats.tar, tbr: stats.tbr, ...tiers, gmi: gmi(stats.mean),
      preMeal: average(perMeal.map((meal) => meal.pre)), breakfastPre: average(perMeal.filter((meal) => meal.slot === '早餐').map((meal) => meal.pre)),
      post: [0, 1, 2].map((index) => average(perMeal.map((meal) => meal.post[index]))),
    },
  };
}

export function dayFields(day) {
  const { stats, points } = day;
  return {
    ...Object.fromEntries(['凌晨', '早餐前', '早餐后2h', '午餐前', '午餐后2h', '晚餐前', '晚餐后2h', '睡前'].map((key) => [key, round(points[key])])),
    '血糖均值（mmol/L）': round(stats.mean, 2), '血糖最低（mmol/L）': round(stats.min), '血糖最高（mmol/L）': round(stats.max),
    '血糖最低时间': iso(stats.minAt), '血糖最高时间': iso(stats.maxAt), '血糖监测点数': stats.count, '血糖统计截至': iso(day.until),
    '血糖目标范围内比例（%）': round(stats.tir), 'TAR（%）': round(stats.tar), 'TBR（%）': round(stats.tbr),
    '最大波动（mmol/L）': round(stats.swing), '标准差（mmol/L）': round(stats.sd, 2), '变异系数（%）': round(stats.cv),
  };
}

function detailText(reaction, source) {
  const label = ['餐前', '1h', '2h', '3h', '4h'];
  const parts = reaction.points.map((point, index) => point ? `${label[index]} ${localClock(point[0])} 为 ${point[1].toFixed(1)}` : null).filter(Boolean);
  const peak = reaction.peak ? `；最高 ${reaction.peak[1].toFixed(1)}（${localClock(reaction.peak[0])}），升糖幅度 ${reaction.rise?.toFixed(1) ?? '—'}，波动值 ${reaction.swing?.toFixed(1) ?? '—'}` : '';
  return `来源：连续血糖 Excel（${source}）。${parts.join('；')}${peak}`;
}

export function mealFields(day, reaction, source) {
  const value = (index) => reaction.points[index]?.[1] ?? null;
  return {
    '餐次名称': `${day} ${localClock(reaction.meal.start)} ${reaction.meal.slot}`, '餐次': [reaction.meal.slot], '记录类型': ['实际'],
    '进食时间': iso(reaction.meal.start), '餐前血糖': value(0), '餐后1h': value(1), '餐后2h': value(2), '餐后3h': value(3), '餐后4h': value(4),
    '2h采样时间': reaction.points[2] ? iso(reaction.points[2][0]) : null, '下次进食时间': reaction.next ? iso(reaction.next.start) : null,
    '跨餐时点': reaction.crossed.length ? reaction.crossed.map((hours) => `${hours}h`).join('、') : null, '血糖采样详情': detailText(reaction, source),
  };
}

export function periodFields(analysis, source) {
  const { period } = analysis;
  return {
    '报告名称': `连续血糖 Excel 导入 ${analysis.dates[0]} ~ ${analysis.dates.at(-1)}`,
    '周期起': iso(midnight(analysis.dates[0])), '周期止': iso(midnight(analysis.dates.at(-1))),
    '有效测量': period.count, '总测量': period.count, '平均值MG': round(period.mean, 2), '标准差SD': round(period.sd, 2),
    '变异系数CV': round(period.cv), '最低值': round(period.min), '最高值': round(period.max), '最大波动LAGE': round(period.lage),
    'TIR': round(period.tir), 'TAR': round(period.tar), 'TBR': round(period.tbr), '非常高%': round(period.veryHigh), '偏高%': round(period.high),
    '正常%': round(period.normal), '偏低%': round(period.low), '非常低%': round(period.veryLow), 'GMI': round(period.gmi, 2),
    '餐前1h平均': round(period.preMeal, 2), '早餐前1h平均': round(period.breakfastPre, 2),
    '餐后1h平均': round(period.post[0], 2), '餐后2h平均': round(period.post[1], 2), '餐后3h平均': round(period.post[2], 2),
    '数据来源': `连续血糖 Excel（${source}）`, '备注': '由 import-glucose.mjs 计算；有效测量按导出行数计，CV 与 APP 口径存在已知偏差。',
  };
}

const slotNotes = {
  全天: '窗口：全天', 夜间: '窗口：23:00–06:00（主人确认；残差 0.2）', 凌晨: '窗口：00:00–05:00（时段窗口，与 8 点血糖的凌晨 03:00 那格不同；残差 0；00:00–05:30、00:00–07:00 同为精确解）', 晚上睡前: '窗口：22:00–23:00（残差 0）',
  早餐前: '窗口：05:00–早餐（残差 0.2）', 午餐前: '窗口：早餐后 2.5 小时–午餐（残差 0；[午餐−1h, 午餐) 同样为 0）', 晚餐前: '窗口：午餐后 2 小时–晚餐（残差 0）',
  早餐后: '窗口：进食起 2 小时（主人原话；残差 0.6，+165 分钟可到 0.4，反解不出）', 午餐后: '窗口：进食起 2 小时（主人原话；残差 0.6，+165 分钟可到 0.2）', 晚餐后: '窗口：进食起 2 小时（主人原话；残差 3.0，到 23:00 或 [餐+30 分, +2 小时) 可到 0.2，不确定）',
};
export function slotRows(analysis) {
  return analysis.slots.map((slot) => ({
    '报告名称': `连续血糖 Excel 导入 ${analysis.dates[0]} ~ ${analysis.dates.at(-1)}`, '时段': [slot.name],
    '正常%': round(slot.normal), '高血糖%': round(slot.high), '低血糖%': round(slot.low),
    '备注': slotNotes[slot.name] ?? `窗口：${slot.name}（拟合值）`,
  }));
}

// 只填空字段；--overwrite 时才替换已有值。返回 { fields, skipped }。
export function mergeFields(fields, existing, overwrite) {
  const entries = Object.entries(fields).filter(([, value]) => value != null);
  const skipped = [];
  const merged = {};
  for (const [key, value] of entries) {
    if (existing && !overwrite && !empty(existing[key])) skipped.push(key);
    else merged[key] = value;
  }
  return { fields: merged, skipped };
}

export function buildPlan({ analysis, file, existing, overwrite = false, attach = true, forceAttach = false }) {
  const dayUpserts = analysis.days.map((day) => {
    const row = existing.days.get(day.date) ?? null;
    const { fields, skipped } = mergeFields({ ...(row ? {} : { 日记: day.date, 日期: iso(midnight(day.date)) }), ...dayFields(day) }, row, overwrite);
    const hasAttachment = !empty(row?.['血糖 Excel']);
    return {
      date: day.date, id: row?.record_id ?? null, fields, skipped,
      attach: attach && (!hasAttachment || forceAttach), attachReason: !attach ? '--no-attach' : hasAttachment && !forceAttach ? '当天已有血糖 Excel 附件' : '上传',
    };
  });
  const dayId = new Map(dayUpserts.map((item) => [item.date, item.id]));
  const mealUpserts = analysis.days.flatMap((day) => day.reactions.map((reaction) => {
    const key = `${day.date} ${localClock(reaction.meal.start)}`;
    const row = existing.meals.get(key) ?? null;
    const { fields, skipped } = mergeFields(mealFields(day.date, reaction, file.name), row, overwrite);
    return { key, day: day.date, id: row?.record_id ?? null, existing: row, fields, skipped };
  }));
  const report = periodFields(analysis, file.name);
  const slotRowsPlan = slotRows(analysis).map((fields) => ({ id: existing.slots.get(fields['时段'][0])?.record_id ?? null, fields }));
  return {
    dayUpserts, mealUpserts,
    report: { id: existing.report?.record_id ?? null, fields: report },
    slots: slotRowsPlan,
    summary: {
      dates: analysis.dates, samples: analysis.period.count, meals: mealUpserts.length,
      dayUpdates: dayUpserts.filter((item) => item.id).length, dayCreates: dayUpserts.filter((item) => !item.id).length,
      dayFields: dayUpserts.reduce((sum, item) => sum + Object.keys(item.fields).length, 0),
      daySkipped: dayUpserts.reduce((sum, item) => sum + item.skipped.length, 0),
      attachments: dayUpserts.filter((item) => item.attach).length,
      mealUpdates: mealUpserts.filter((item) => item.id).length, mealCreates: mealUpserts.filter((item) => !item.id).length,
      mealFields: mealUpserts.reduce((sum, item) => sum + Object.keys(item.fields).length, 0),
      mealSkipped: mealUpserts.reduce((sum, item) => sum + item.skipped.length, 0),
      slotCreates: slotRowsPlan.filter((item) => !item.id).length, slotUpdates: slotRowsPlan.filter((item) => item.id).length,
    },
  };
}

export function describePlan(plan, analysis, file) {
  const lines = [`连续血糖 Excel：${file.name}（${analysis.period.count} 个采样，${plan.mealUpserts.length} 顿饮食事件，${analysis.dates[0]} ～ ${analysis.dates.at(-1)}，${analysis.dates.length} 天）`];
  const s = plan.summary;
  lines.push(`每日总览：更新 ${s.dayUpdates} 条、新建 ${s.dayCreates} 条；写入 ${s.dayFields} 个字段，跳过已有值 ${s.daySkipped} 个；附件上传 ${s.attachments} 个`);
  for (const item of plan.dayUpserts) lines.push(`  ${item.date} ${item.id ? `更新 ${item.id}` : '新建'}：${Object.keys(item.fields).join('、') || '（无字段可写）'}${item.skipped.length ? ` ｜ 跳过 ${item.skipped.length}` : ''} ｜ 附件：${item.attachReason}`);
  lines.push(`餐次记录：更新 ${s.mealUpdates} 条、新建 ${s.mealCreates} 条；写入 ${s.mealFields} 个字段，跳过已有值 ${s.mealSkipped} 个`);
  for (const item of plan.mealUpserts) lines.push(`  ${item.key} ${item.id ? `更新 ${item.id}` : '新建'}：${Object.keys(item.fields).join('、') || '（无字段可写）'}${item.skipped.length ? ` ｜ 跳过 ${item.skipped.length}` : ''}`);
  lines.push(`血糖报告：${plan.report.id ? `更新 ${plan.report.id}` : '新建'}「${plan.report.fields['报告名称']}」${Object.keys(plan.report.fields).length} 个字段`);
  lines.push(`时段达标：更新 ${s.slotUpdates} 条、新建 ${s.slotCreates} 条（${plan.slots.map((item) => `${item.fields['时段'][0]} ${item.fields['正常%'] ?? '—'}/${item.fields['高血糖%'] ?? '—'}/${item.fields['低血糖%'] ?? '—'}`).join('；')}）`);
  lines.push(`周期：MG ${round(analysis.period.mean, 2)} · SD ${round(analysis.period.sd, 2)} · CV ${round(analysis.period.cv)} · TIR/TAR/TBR ${round(analysis.period.tir)}/${round(analysis.period.tar)}/${round(analysis.period.tbr)} · GMI ${round(analysis.period.gmi, 2)} · 餐前1h ${round(analysis.period.preMeal, 2)} · 早餐前1h ${round(analysis.period.breakfastPre, 2)} · 餐后1h/2h/3h ${analysis.period.post.map((value) => round(value, 2)).join('/')}`);
  for (const day of analysis.days) lines.push(`  ${day.date}：${day.stats.count} 点 · 均值 ${day.stats.mean.toFixed(2)} · 最低 ${day.stats.min}（${localClock(day.stats.minAt)}）· 最高 ${day.stats.max}（${localClock(day.stats.maxAt)}）· TIR ${day.stats.tir.toFixed(1)} · 波动 ${day.stats.swing.toFixed(1)} · 8 点 ${['凌晨', '早餐前', '早餐后2h', '午餐前', '午餐后2h', '晚餐前', '晚餐后2h', '睡前'].map((key) => round(day.points[key]) ?? '—').join('/')}`);
  return lines.join('\n');
}

async function readExisting(analysis) {
  const stamp = (at) => iso(at).replace('T', ' ').slice(0, 19);
  const dayRows = await records('每日总览', [['日期', '>', `ExactDate(${stamp(midnight(analysis.dates[0]) - 60000)})`], ['日期', '<', `ExactDate(${stamp(midnight(analysis.dates.at(-1)) + dayMs)})`]]);
  const days = new Map(dayRows.map((row) => [localDay(Date.parse(row['日期'])), row]));
  const ids = dayRows.map((row) => ({ id: row.record_id }));
  const mealRows = ids.length ? await records('餐次记录', [['所属日记', 'intersects', ids], ['记录类型', 'intersects', ['实际']]]) : [];
  const meals = new Map(mealRows.filter((row) => row['进食时间']).map((row) => [`${localDay(Date.parse(row['进食时间']))} ${localClock(Date.parse(row['进食时间']))}`, row]));
  const name = `连续血糖 Excel 导入 ${analysis.dates[0]} ~ ${analysis.dates.at(-1)}`;
  const [report] = await records('血糖报告', [['报告名称', '==', name]], reportFields);
  const slots = new Map((await records('时段达标', [['报告名称', '==', name]], slotFields)).map((row) => [row['时段']?.[0], row]));
  return { days, meals, report: report ?? null, slots };
}

async function execute(plan, file) {
  const assign = (items, ids) => { for (const [index, id] of ids.entries()) items[index].id = id; };
  const createDays = plan.dayUpserts.filter((item) => !item.id);
  assign(createDays, createDays.length ? await createRecords('每日总览', createDays.map((item) => item.fields)) : []);
  const updateDays = Object.fromEntries(plan.dayUpserts.filter((item) => item.id && Object.keys(item.fields).length).map((item) => [item.id, item.fields]));
  if (Object.keys(updateDays).length) await updateRecords('每日总览', updateDays);
  const dayId = new Map(plan.dayUpserts.map((item) => [item.date, item.id]));
  const createMeals = plan.mealUpserts.filter((item) => !item.id);
  assign(createMeals, createMeals.length ? await createRecords('餐次记录', createMeals.map((item) => ({ ...item.fields, 所属日记: [{ id: dayId.get(item.day) }] }))) : []);
  const updateMeals = Object.fromEntries(plan.mealUpserts.filter((item) => item.id && Object.keys(item.fields).length).map((item) => [item.id, item.fields]));
  if (Object.keys(updateMeals).length) await updateRecords('餐次记录', updateMeals);
  if (plan.report.id) await updateRecords('血糖报告', { [plan.report.id]: plan.report.fields });
  else await createRecords('血糖报告', [plan.report.fields]);
  const createSlots = plan.slots.filter((item) => !item.id);
  if (createSlots.length) await createRecords('时段达标', createSlots.map((item) => item.fields));
  const updateSlots = Object.fromEntries(plan.slots.filter((item) => item.id).map((item) => [item.id, item.fields]));
  if (Object.keys(updateSlots).length) await updateRecords('时段达标', updateSlots);
  const uploaded = [];
  for (const item of plan.dayUpserts.filter((entry) => entry.attach)) {
    await uploadAttachment('每日总览', item.id, '血糖 Excel', file);
    uploaded.push(item.date);
  }
  return { ...plan.summary, uploaded };
}

const usage = '用法：node apps/health-diary/import-glucose.mjs --file <xlsx> [--dry-run] [--no-attach] [--force-attach] [--overwrite] [--json]';

function parseArgs(argv) {
  const options = { dryRun: false, attach: true, forceAttach: false, overwrite: false, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === '--file' && argv[index + 1]) options.file = argv[++index];
    else if (key === '--dry-run') options.dryRun = true;
    else if (key === '--no-attach') options.attach = false;
    else if (key === '--force-attach') options.forceAttach = true;
    else if (key === '--overwrite') options.overwrite = true;
    else if (key === '--json') options.json = true;
    else throw new Error(`参数无效：${key || '(空)'}\n${usage}`);
  }
  if (!options.file) throw new Error(`请指定 --file <xlsx>\n${usage}`);
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const file = await parseGlucoseFile(options.file);
  if (!file.samples.length) throw new Error('Excel 里没有血糖采样。');
  const analysis = analyze(file);
  const existing = await readExisting(analysis);
  const plan = buildPlan({ analysis, file, existing, overwrite: options.overwrite, attach: options.attach, forceAttach: options.forceAttach });
  if (options.json) return console.log(JSON.stringify({ summary: plan.summary, plan, metrics: analysis.period, days: analysis.days.map((day) => ({ date: day.date, stats: day.stats, points: day.points })) }, null, 2));
  if (options.dryRun) return console.log(`[dry-run] 不会写入飞书。\n${describePlan(plan, analysis, file)}`);
  console.log(describePlan(plan, analysis, file));
  const result = await execute(plan, options.file);
  console.log(`已完成：每日总览 更新 ${result.dayUpdates}/新建 ${result.dayCreates}，餐次记录 更新 ${result.mealUpdates}/新建 ${result.mealCreates}，血糖报告 1，时段达标 更新 ${result.slotUpdates}/新建 ${result.slotCreates}，附件 ${result.uploaded.length} 个${result.uploaded.length ? `（${result.uploaded.join('、')}）` : ''}。`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
