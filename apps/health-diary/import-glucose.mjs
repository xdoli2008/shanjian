// 连续血糖 Excel → 飞书健康日记：解析、计算全部派生指标、幂等写入每日总览/餐次记录/血糖报告/时段达标，并归档附件。
// 用法：node apps/health-diary/import-glucose.mjs --file <xlsx> [--dry-run] [--no-attach] [--force-attach] [--overwrite] [--json]
import { randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateDirectory } from './cache.mjs';
import { createRecords, deleteRecords, parseGlucoseFile, records, recordsByIds, updateRecords, uploadAttachment } from './feishu.mjs';
import { applyFoods, describeFoodPlan, energyField, energyKeys, isDefaultMealEnergy, mealEnergyFields, pendingEntries, pendingText, planFoods, planPrices, readFoodContext, touchedEntries, withDetailRows } from './food-import.mjs';
import { eightPointKeys, eightPoints, gmi, glucoseStats, localClock, localDay, mealReactions, midnight, mealTypes, tierShares, windowSamples } from './glucose.mjs';
import { num as number, round, shanghaiDateOf } from './utils.mjs';

const hourMs = 3600000;
const dayMs = 24 * hourMs;
const empty = (value) => value == null || value === '' || (Array.isArray(value) && !value.length);
const iso = (at) => at == null ? null : `${localDay(at)}T${localClock(at)}:00+08:00`;
const average = (values) => { const known = values.filter((value) => value != null); return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null; };
const windowMean = (samples, start, end) => { const window = windowSamples(samples, start, end); return window.length ? average(window.map(([, value]) => value)) : null; };
// 飞书把时刻存成「2026-11-28T17:57:00.000+08:00」，这里生成的是不带毫秒的写法，比较时按时刻算；单选/多选字段是数组，按内容比。
const isoPrefix = /^\d{4}-\d{2}-\d{2}/;
const same = (left, right) => {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) return JSON.stringify(left) === JSON.stringify(right);
  const a = typeof left === 'string' && isoPrefix.test(left) ? Date.parse(left) : NaN;
  const b = typeof right === 'string' && isoPrefix.test(right) ? Date.parse(right) : NaN;
  return Number.isFinite(a) && a === b;
};
const reportFields = ['报告名称', '周期起', '周期止', '有效测量', '总测量', '平均值MG', '标准差SD', '变异系数CV', '最低值', '最高值', '最大波动LAGE',
  'TIR', 'TAR', 'TBR', '非常高%', '偏高%', '正常%', '偏低%', '非常低%', 'GMI', '餐前1h平均', '早餐前1h平均', '餐后1h平均', '餐后2h平均', '餐后3h平均', '数据来源', '备注'];
const slotFields = ['报告名称', '时段', '正常%', '高血糖%', '低血糖%', '备注'];
const mealGlucoseFields = ['餐前血糖', '餐后1h', '餐后2h', '餐后3h', '餐后4h', '2h采样时间', '下次进食时间', '跨餐时点', '血糖采样详情'];
const noteField = '数据来源和备注';
// 餐次记录里主人手打的原文（血糖仪 App 事件备注、网页录入），Excel 只补空，--overwrite 也不覆盖。
const mealNoteField = '豆包原文或备注';
const countField = '血糖监测点数';
const untilField = '血糖统计截至';
// 每日总览备注里带这些字样的，8 点和汇总都是照 APP 抄的：--overwrite 也不动，Excel 只补空；点数/截至除外（更完整的数据可以更新）。
const appSource = /APP|视图|截图/;
// Excel 导入生成的餐次记录（来源：连续血糖 Excel / 连续血糖采样）不是独立来源，8 点不能以它为准。
const excelMeal = /连续血糖(?: Excel|采样)/;
const mealNote = '8 点以餐次记录为准';
export const ownerKeys = new Set(['餐次', '记录类型']);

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
  // 按时间戳去重并升序排序：同时间戳相同值去重；不同值按冲突规则剔除并记录，避免破坏二分查找与统计。
  const deduped = new Map();
  const conflicts = new Set();
  for (const [at, value] of parsed.samples) {
    if (conflicts.has(at)) continue;
    if (deduped.has(at) && deduped.get(at) !== value) {
      conflicts.add(at);
      deduped.delete(at);
    } else {
      deduped.set(at, value);
    }
  }
  const samples = [...deduped].sort(([a], [b]) => a - b);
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
    // 夜间窗口跨日（23:00–次日 06:00）：导出首日补充 00:00–06:00，避免漏计首日凌晨夜间采样。
    if (name === '夜间' && dates.length) {
      const firstStart = midnight(dates[0]);
      windows.push([firstStart, firstStart + 6 * hourMs]);
    }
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
    dates, days, slots, conflicts,
    period: {
      count: stats?.count ?? 0, mean: stats?.mean ?? null, sd: stats?.sd ?? null, cv: stats?.cv ?? null,
      min: stats?.min ?? null, max: stats?.max ?? null, lage: stats?.swing ?? null,
      tir: stats?.tir ?? null, tar: stats?.tar ?? null, tbr: stats?.tbr ?? null, ...tiers, gmi: gmi(stats?.mean ?? null),
      preMeal: average(perMeal.map((meal) => meal.pre)), breakfastPre: average(perMeal.filter((meal) => meal.slot === '早餐').map((meal) => meal.pre)),
      post: [0, 1, 2].map((index) => average(perMeal.map((meal) => meal.post[index]))),
    },
  };
}

export function dayFields(day) {
  const { stats, points } = day;
  return {
    ...Object.fromEntries(eightPointKeys.map((key) => [key, round(points[key])])),
    '血糖均值（mmol/L）': round(stats.mean, 2), '血糖最低（mmol/L）': round(stats.min), '血糖最高（mmol/L）': round(stats.max),
    '血糖最低时间': iso(stats.minAt), '血糖最高时间': iso(stats.maxAt), [countField]: stats.count, [untilField]: iso(day.until),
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
    '餐次名称': `${day} ${localClock(reaction.meal.start)} ${reaction.meal.slot}`, '餐次': [reaction.meal.slot], '记录类型': ['纯血糖'],
    '进食时间': iso(reaction.meal.start), '餐前血糖': value(0), '餐后1h': value(1), '餐后2h': value(2), '餐后3h': value(3), '餐后4h': value(4),
    '2h采样时间': reaction.points[2] ? iso(reaction.points[2][0]) : null, '下次进食时间': reaction.next ? iso(reaction.next.start) : null,
    '跨餐时点': reaction.crossed.length ? reaction.crossed.map((hours) => `${hours}h`).join('、') : null, '血糖采样详情': detailText(reaction, source),
    // 血糖仪 App 事件备注是主人手打的原文：原样保留，由 food-import 解析成食物明细。
    [mealNoteField]: reaction.meal.note?.trim() || null,
    // 整餐热量：事件表「摄入热量」列 / 备注里的估算写整餐录入（飞书公式优先用它）；没有时留空，热量走明细求和。
    ...mealEnergyFields(reaction.meal),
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

// 8 点里餐前/餐后2h 六格：对应餐次记录已有值就以餐次记录为准（11-28 每日总览晚餐前 7.6，餐次记录 7.5）。
// 只认主人记的「实际」餐次：Excel 导入生成的行（记录类型「纯血糖」或详情里写明来源）不是独立来源。
// 返回 fromMeal：被餐次记录接管的格 → 餐次记录编号。
function recordedMeal(meals, date, type) {
  return [...meals.values()]
    .filter((row) => {
      const at = Date.parse(row['进食时间'] ?? '');
      return Number.isFinite(at) && row['记录类型']?.includes('实际') && row['餐次']?.includes(type) && localDay(at) === date && !excelMeal.test(row['血糖采样详情'] ?? '');
    })
    .sort((left, right) => Date.parse(left['进食时间']) - Date.parse(right['进食时间']))[0] ?? null;
}
function dayValues(day, context) {
  const values = dayFields(day);
  const fromMeal = new Map();
  for (const type of mealTypes) {
    const meal = recordedMeal(context.meals, day.date, type);
    if (!meal) continue;
    for (const [field, key] of [['餐前血糖', `${type}前`], ['餐后2h', `${type}后2h`]]) {
      if (number(meal[field]) != null) {
        values[key] = number(meal[field]);
        fromMeal.set(key, meal.record_id);
      }
    }
  }
  return { values, fromMeal };
}

const hasFoodInfo = (row) => !empty(row?.['热量（kcal）']) || !empty(row?.[mealNoteField]);

// 逐字段决定写不写。跳过时记原因：已一致 / 已有值（只补空）/ 受保护（--overwrite 也不动）/ 点数未增加。
// 点数与截至不受模式和保护限制：新数据点数更多就更新，防止半天记录再导入也不更新，也防止旧的不完整文件把完整数据改回去。
export function mergeFields(values, row, context) {
  const { overwrite, fromMeal = new Map(), defaultEnergy = false } = context;
  const fields = {};
  const skipped = [];
  // appRow：这行是主人照 APP/手记抄的（每日总览看备注，餐次记录看采样详情不是 Excel 导入生成的），--overwrite 也不动。
  const appRow = context.ownerRow || appSource.test(row?.[noteField] ?? '');
  const count = number(values[countField]);
  // 整餐热量是一组（录入 / 来源 / 区间）。行里已有录入值（主人手填或上次导入）：录入就不动；来源和区间跟着它——
  // 行里的录入与本次算出的不一样就一起跳过，不给手填的数换来源标签；一样才补空（如 11-26 早餐人工填过 450、来源还空着）。
  const hasEnergy = !empty(row?.[energyField]);
  const otherEnergy = hasEnergy && number(row[energyField]) !== number(values[energyField]);
  // 餐次既没写热量也没写食物时的默认 500 kcal 兜底：若飞书已有热量（含明细求和）、备注或为主人手记行，绝不拿默认值覆盖。
  const skipDefaultEnergy = defaultEnergy && Boolean(row) && (appRow || hasFoodInfo(row));
  const decide = (key, value, current) => {
    if (fromMeal.has(key)) return same(current, value) ? '已一致' : null;
    if (key === countField || key === untilField) {
      const known = number(row?.[countField]);
      if (known != null && count <= known) return same(current, value) ? '已一致' : '点数未增加';
      return same(current, value) ? '已一致' : null;
    }
    // 餐次/记录类型 是主人对餐次行的归类（实际/纯血糖），豆包原文或备注 是主人手打的原文：已有值就不动。
    if (ownerKeys.has(key) && !empty(current)) return overwrite ? '受保护' : '已有值';
    if (skipDefaultEnergy && energyKeys.includes(key)) return same(current, value) ? '已一致' : overwrite ? '受保护' : '已有值';
    const typed = (key === mealNoteField && !empty(current)) || (energyKeys.includes(key) && hasEnergy && (key === energyField || otherEnergy || !empty(current)));
    if (typed) return same(current, value) ? '已一致' : overwrite ? '受保护' : '已有值';
    if (overwrite && !empty(current) && (eightPointKeys.includes(key) || appRow)) return '受保护';
    if (same(current, value)) return '已一致';
    return !overwrite && !empty(current) ? '已有值' : null;
  };
  for (const [key, value] of Object.entries(values)) {
    if (value == null) continue;
    const reason = decide(key, value, row?.[key]);
    if (reason) skipped.push({ key, reason });
    else fields[key] = value;
  }
  return { fields, skipped };
}

const hasSameFile = (row, file) => (row?.['血糖 Excel'] ?? []).some((attachment) => attachment.name === file.name && Number(attachment.size) === file.size);
function planAttachments(dayUpserts, days, { file, attach, forceAttach, resumed }) {
  // 飞书是原始数据源：每份新导出至少归档一次。默认放在最新一天，避免每天重复上传同一原件。
  // 已归档或断点进度已确认上传时直接复用；--force-attach 保留按日补附件的行为。
  if (!attach || forceAttach || !dayUpserts.length) return;
  const archived = [...days.values()].some((row) => hasSameFile(row, file));
  const uploaded = resumed.attachments.length > 0;
  const target = dayUpserts.at(-1);
  for (const item of dayUpserts) {
    item.attach = !archived && !uploaded && item === target;
    item.attachReason = archived ? `同名同大小原件已归档 ${file.name}` : uploaded ? '上次运行已上传'
      : item === target ? '上传' : `原件统一归档于 ${target.date}`;
  }
}
const withMealNote = (text, parts) => [...String(text ?? '').split('\n').filter((line) => line.trim() && !line.startsWith(mealNote)), `${mealNote}：${parts.join('、')}`].join('\n');

export function planDay(day, row, context) {
  const { values, fromMeal } = dayValues(day, context);
  const id = row?.record_id ?? context.resumed.ids[`day:${day.date}`] ?? null;
  if (!id) Object.assign(values, { 日记: day.date, 日期: iso(midnight(day.date)) });
  const { fields, skipped } = mergeFields(values, row, { ...context, fromMeal });
  const corrected = Object.keys(fields).filter((key) => fromMeal.has(key));
  if (corrected.length) {
    const note = withMealNote(row?.[noteField], corrected.map((key) => `${key} ${fields[key]}`));
    if (!same(row?.[noteField], note)) fields[noteField] = note;
  }
  const hasAttachment = !empty(row?.['血糖 Excel']);
  const sameFile = hasSameFile(row, context.file);
  const uploaded = context.resumed.attachments.includes(day.date);
  const attach = context.attach && !sameFile && !uploaded && (!hasAttachment || context.forceAttach);
  const attachReason = !context.attach ? '--no-attach' : sameFile ? `已有同名同大小附件 ${context.file.name}` : uploaded ? '上次运行已上传'
    : hasAttachment && !context.forceAttach ? '当天已有血糖 Excel 附件' : '上传';
  return { date: day.date, id, fields, skipped, attach, attachReason };
}

const mealKey = (date, reaction) => `${date} ${localClock(reaction.meal.start)}`;
// 同一天、同餐次、进食时间相差 ≤ 2 分钟的餐次行视为同一条（主人手记 17:39、Excel 事件 17:38 是同一顿），走更新不新建。
// 多条命中时取字段更全的那条：有热量或备注的优先，其次非血糖字段多（血糖字段 Excel 都能重算，不算数）。
// 落选的空行（没热量没备注）是历史遗留的重复，删掉；落选的行也有内容时两条都留，报告里请人工合并。
const mealTolerance = 2 * 60000;
const mealTime = (row) => Date.parse(row['进食时间'] ?? '');
const fuller = (row) => [Number(hasFoodInfo(row)), Object.entries(row).filter(([key, value]) => key !== 'record_id' && key !== '所属日记' && !mealGlucoseFields.includes(key) && !empty(value)).length];
export function matchMeal(meals, date, meal) {
  const hits = [...meals.values()].flatMap((row) => {
    const gap = Math.abs(mealTime(row) - meal.start);
    const slot = row['餐次']?.[0];
    return Number.isFinite(gap) && gap <= mealTolerance && localDay(mealTime(row)) === date && (!slot || !meal.slot || slot === meal.slot) ? [{ row, gap }] : [];
  });
  const [keep, ...others] = hits.sort((left, right) => fuller(right.row)[0] - fuller(left.row)[0] || fuller(right.row)[1] - fuller(left.row)[1] || left.gap - right.gap);
  return {
    row: keep?.row ?? null,
    duplicates: others.filter(({ row }) => !hasFoodInfo(row)).map(({ row }) => row),
    conflicts: others.filter(({ row }) => hasFoodInfo(row)).map(({ row }) => row),
  };
}
export function planMeal(day, reaction, match, context) {
  const key = mealKey(day.date, reaction);
  const { row } = match;
  const ownerRow = Boolean(row) && !excelMeal.test(row['血糖采样详情'] ?? '');
  const { fields, skipped } = mergeFields(mealFields(day.date, reaction, context.file.name), row, { ...context, ownerRow, defaultEnergy: isDefaultMealEnergy(reaction.meal) });
  return { key, day: day.date, id: row?.record_id ?? context.resumed.ids[`meal:${key}`] ?? null, fields, skipped,
    duplicates: match.duplicates, conflicts: match.conflicts,
    // 事件备注（主人手写的食物）留给 food-import 解析成食物明细；旧版 Excel 没有这一列时为空串。
    note: reaction.meal.note ?? '', slot: reaction.meal.slot, time: localClock(reaction.meal.start), existingNote: row?.['豆包原文或备注'] ?? null };
}

const reportName = (analysis) => `连续血糖 Excel 导入 ${analysis.dates[0]} ~ ${analysis.dates.at(-1)}`;
const count = (items, reason) => items.reduce((sum, item) => sum + item.skipped.filter((skip) => skip.reason === reason).length, 0);
const tally = (items) => Object.fromEntries(['已一致', '已有值', '受保护', '点数未增加'].map((reason) => [reason, count(items, reason)]));
export function summarize(plan) {
  const { dayUpserts, mealUpserts } = plan;
  return {
    dayUpdates: dayUpserts.filter((item) => item.id).length, dayCreates: dayUpserts.filter((item) => !item.id).length,
    dayFields: dayUpserts.reduce((sum, item) => sum + Object.keys(item.fields).length, 0),
    daySkipped: dayUpserts.reduce((sum, item) => sum + item.skipped.length, 0),
    dayProtected: count(dayUpserts, '受保护'), dayReasons: tally(dayUpserts),
    attachments: dayUpserts.filter((item) => item.attach).length,
    mealUpdates: mealUpserts.filter((item) => item.id).length, mealCreates: mealUpserts.filter((item) => !item.id).length,
    mealFields: mealUpserts.reduce((sum, item) => sum + Object.keys(item.fields).length, 0),
    mealSkipped: mealUpserts.reduce((sum, item) => sum + item.skipped.length, 0),
    mealDuplicates: mealUpserts.reduce((sum, item) => sum + item.duplicates.length, 0),
    mealConflicts: mealUpserts.reduce((sum, item) => sum + item.conflicts.length, 0),
    mealReasons: tally(mealUpserts),
    reportFields: Object.keys(plan.report.fields).length,
    slotCreates: plan.slots.filter((item) => !item.id).length, slotUpdates: plan.slots.filter((item) => item.id).length,
    slotFields: plan.slots.reduce((sum, item) => sum + Object.keys(item.fields).length, 0),
  };
}
const reasonsText = (reasons) => Object.entries(reasons).filter(([, total]) => total).map(([reason, total]) => `${reason} ${total}`).join('、');

export function buildPlan({ analysis, file, existing, overwrite = false, attach = true, forceAttach = false, resumed = { ids: {}, attachments: [] } }) {
  const context = { file, overwrite, attach, forceAttach, meals: existing.meals, resumed };
  const dayUpserts = analysis.days.map((day) => planDay(day, existing.days.get(day.date) ?? null, context));
  planAttachments(dayUpserts, existing.days, context);
  const mealUpserts = analysis.days.flatMap((day) => day.reactions.map((reaction) => planMeal(day, reaction, matchMeal(existing.meals, day.date, reaction.meal), context)));
  // 血糖报告与时段达标全是 Excel 自己算的，没有需要保护的东西，只是值一致时不再重写。
  const owned = { overwrite: true };
  const reportRow = existing.report ?? null;
  const slots = slotRows(analysis).map((fields) => {
    const row = existing.slots.get(fields['时段'][0]) ?? null;
    return { name: fields['时段'][0], id: row?.record_id ?? resumed.ids[`slot:${fields['时段'][0]}`] ?? null, values: fields, ...mergeFields(fields, row, owned) };
  });
  const plan = {
    dates: analysis.dates, samples: analysis.period.count, meals: mealUpserts.length,
    dayUpserts, mealUpserts,
    report: { id: reportRow?.record_id ?? resumed.ids.report ?? null, ...mergeFields(periodFields(analysis, file.name), reportRow, owned) },
    slots,
  };
  plan.summary = summarize(plan);
  return plan;
}

const skippedText = (item) => {
  if (!item.skipped.length) return '';
  const reasons = Object.entries(item.skipped.reduce((tally, { reason }) => ({ ...tally, [reason]: (tally[reason] ?? 0) + 1 }), {})).map(([reason, total]) => `${reason} ${total}`);
  return ` ｜ 跳过 ${item.skipped.length}（${reasons.join('、')}）`;
};
const duplicateText = (item) => {
  if (!item.duplicates.length && !item.conflicts.length) return null;
  const row = (entry) => `${entry.record_id}（${localClock(mealTime(entry))} ${entry['记录类型']?.join('/') ?? ''}${hasFoodInfo(entry) ? '' : '，无热量无备注'}）`;
  const removing = item.duplicates.map(row);
  const keeping = item.conflicts.map(row);
  return `    重复行（同日同餐次，相差 ≤ 2 分钟）：保留 ${item.id}（字段更全）${removing.length ? `；删除空行 ${removing.join('、')}` : ''}${keeping.length ? `；都有内容未删，请人工合并 ${keeping.join('、')}` : ''}`;
};

export function describePlan(plan, analysis, file) {
  const lines = [`连续血糖 Excel：${file.name}（${analysis.period.count} 个采样，${plan.mealUpserts.length} 顿饮食事件，${analysis.dates[0]} ～ ${analysis.dates.at(-1)}，${analysis.dates.length} 天）`];
  const s = plan.summary;
  lines.push(`每日总览：更新 ${s.dayUpdates} 条、新建 ${s.dayCreates} 条；写入 ${s.dayFields} 个字段，跳过 ${s.daySkipped} 个${s.daySkipped ? `（${reasonsText(s.dayReasons)}）` : ''}；附件上传 ${s.attachments} 个`);
  for (const item of plan.dayUpserts) {
    lines.push(`  ${item.date} ${item.id ? `更新 ${item.id}` : '新建'}：${Object.keys(item.fields).join('、') || '（无字段可写）'}${skippedText(item)} ｜ 附件：${item.attachReason}`);
    const guarded = item.skipped.filter((skip) => skip.reason === '受保护').map((skip) => skip.key);
    if (guarded.length) lines.push(`    受保护跳过：${guarded.join('、')}`);
  }
  lines.push(`餐次记录：更新 ${s.mealUpdates} 条、新建 ${s.mealCreates} 条；写入 ${s.mealFields} 个字段，跳过 ${s.mealSkipped} 个${s.mealSkipped ? `（${reasonsText(s.mealReasons)}）` : ''}${s.mealDuplicates || s.mealConflicts ? `；重复行 删除 ${s.mealDuplicates} 条${s.mealConflicts ? `、待人工合并 ${s.mealConflicts} 条` : ''}` : ''}`);
  for (const item of plan.mealUpserts) {
    lines.push(`  ${item.key} ${item.id ? `更新 ${item.id}` : '新建'}：${Object.keys(item.fields).join('、') || '（无字段可写）'}${skippedText(item)}`);
    const duplicate = duplicateText(item);
    if (duplicate) lines.push(duplicate);
  }
  lines.push(`血糖报告：${plan.report.id ? `更新 ${plan.report.id}` : '新建'}「${reportName(analysis)}」写入 ${Object.keys(plan.report.fields).length} 个字段${plan.report.skipped.length ? `，跳过 ${plan.report.skipped.length} 个（${reasonsText(tally([plan.report]))}）` : ''}`);
  lines.push(`时段达标：更新 ${s.slotUpdates} 条、新建 ${s.slotCreates} 条，写入 ${s.slotFields} 个字段（${plan.slots.map((item) => `${item.name} ${item.values['正常%'] ?? '—'}/${item.values['高血糖%'] ?? '—'}/${item.values['低血糖%'] ?? '—'}`).join('；')}）`);
  lines.push(`周期：MG ${round(analysis.period.mean, 2)} · SD ${round(analysis.period.sd, 2)} · CV ${round(analysis.period.cv)} · TIR/TAR/TBR ${round(analysis.period.tir)}/${round(analysis.period.tar)}/${round(analysis.period.tbr)} · GMI ${round(analysis.period.gmi, 2)} · 餐前1h ${round(analysis.period.preMeal, 2)} · 早餐前1h ${round(analysis.period.breakfastPre, 2)} · 餐后1h/2h/3h ${analysis.period.post.map((value) => round(value, 2)).join('/')}`);
  for (const day of analysis.days) lines.push(`  ${day.date}：${day.stats.count} 点 · 均值 ${day.stats.mean.toFixed(2)} · 最低 ${day.stats.min}（${localClock(day.stats.minAt)}）· 最高 ${day.stats.max}（${localClock(day.stats.maxAt)}）· TIR ${day.stats.tir.toFixed(1)} · 波动 ${day.stats.swing.toFixed(1)} · 8 点 ${eightPointKeys.map((key) => round(day.points[key]) ?? '—').join('/')}`);
  return lines.join('\n');
}

const dayMap = (rows) => new Map(rows.map((row) => [shanghaiDateOf(row['日期']), row]).filter(([date]) => date));
// 键用记录编号：同一分钟的两条（主人手记 + 导入生成）不能被 Map 吞掉一条，否则去重时看不见。
const mealMap = (rows) => new Map(rows.filter((row) => Number.isFinite(Date.parse(row['进食时间'] ?? ''))).map((row) => [row.record_id ?? `${localDay(Date.parse(row['进食时间']))} ${localClock(Date.parse(row['进食时间']))}`, row]));
const stamp = (at) => iso(at).replace('T', ' ').slice(0, 19);
const readDays = (analysis) => records('每日总览', [['日期', '>', `ExactDate(${stamp(midnight(analysis.dates[0]) - 60000)})`], ['日期', '<', `ExactDate(${stamp(midnight(analysis.dates.at(-1)) + dayMs)})`]]);
// 导入生成的餐次行主人已改成记录类型「纯血糖」（不进 计入日记），匹配时两种都要认，否则会重复建。
const readMeals = (ids) => ids.length ? records('餐次记录', [['所属日记', 'intersects', ids.map((id) => ({ id }))], ['记录类型', 'intersects', ['实际', '纯血糖']]]) : [];

async function readExisting(analysis) {
  const dayRows = await readDays(analysis);
  return {
    days: dayMap(dayRows), meals: mealMap(await readMeals(dayRows.map((row) => row.record_id))),
    report: (await records('血糖报告', [['报告名称', '==', reportName(analysis)]], reportFields))[0] ?? null,
    slots: new Map((await records('时段达标', [['报告名称', '==', reportName(analysis)]], slotFields)).map((row) => [row['时段']?.[0], row])),
  };
}

const directory = stateDirectory();
const lockPath = join(directory, 'import-glucose.lock');
const progressPath = join(directory, 'import-glucose.progress.json');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
const readJson = async (path) => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 读锁文件：若读到空文件（并发方刚创建尚未刷盘），短暂重试后再判断是否损坏，避免误删活锁。
async function readLockInfo(path) {
  for (let retry = 0; retry < 3; retry += 1) {
    try {
      const raw = await readFile(path, 'utf8');
      if (raw.trim()) return JSON.parse(raw);
      await sleep(20);
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      return null;
    }
  }
  return null;
}

// 原子创建锁文件：先写含 PID 的临时文件再通过 link 原子抢占目标路径，杜绝「空文件窗口」竞态；不支持硬链接时退回 wx。
async function createLockFile(path, payload) {
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temp, payload, { mode: 0o600, flag: 'wx' });
  try {
    await link(temp, path);
  } catch (error) {
    if (error.code === 'EXDEV' || error.code === 'EPERM' || error.code === 'ENOTSUP') {
      const handle = await open(path, 'wx');
      try {
        await handle.writeFile(payload);
      } finally {
        await handle.close();
      }
    } else {
      throw error;
    }
  } finally {
    await unlink(temp).catch(() => {});
  }
}

// 单实例锁：两个导入同时跑时第二个直接退出，不并行写。锁里记 PID，进程已经不在的锁视为残留并接管。
export async function acquireLock(path = lockPath) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const payload = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() });
  for (let attempt = 0; ; attempt += 1) {
    try {
      await createLockFile(path, payload);
      return { release: () => unlink(path).catch((error) => { if (error.code !== 'ENOENT') throw error; }) };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const pid = number((await readLockInfo(path))?.pid);
      if (attempt || (Number.isInteger(pid) && alive(pid))) throw new Error(`已有导入在进行（PID ${pid ?? '未知'}，锁文件 ${path}），请等它结束后再试。`);
      await unlink(path).catch((unlinkError) => { if (unlinkError.code !== 'ENOENT') throw unlinkError; });
    }
  }
}

// 进度文件记每一步完成到哪、新建记录的编号和已上传的日期：中断后重跑接着做，飞书索引没跟上时也不会重复建。
async function loadProgress(file) {
  const saved = await readJson(progressPath);
  return saved?.file === file.name && saved.size === file.size ? saved : { file: file.name, size: file.size, steps: [], ids: {}, attachments: [] };
}
const saveProgress = (progress) => writeFile(progressPath, JSON.stringify(progress));
const clearProgress = () => unlink(progressPath).catch((error) => { if (error.code !== 'ENOENT') throw error; });

// 每一步写之前都重新读一次：上一次中断的运行或飞书索引延迟都可能让计划里的「新建」其实已经存在，找到就改成更新，不重复建。
async function execute(plan, analysis, file, options, existing, progress) {
  const context = { file, overwrite: options.overwrite, attach: options.attach, forceAttach: options.forceAttach, meals: existing.meals, resumed: progress };
  const dayOf = (date) => analysis.days.find((day) => day.date === date);
  const record = async (step, created) => {
    Object.assign(progress.ids, created);
    progress.steps = [...progress.steps.filter((done) => done !== step), step];
    await saveProgress(progress);
  };
  const assign = (items, ids) => { for (const [index, id] of ids.entries()) items[index].id = id; };

  const freshDays = dayMap(await readDays(analysis));
  for (const item of plan.dayUpserts) if (!item.id && freshDays.has(item.date)) Object.assign(item, planDay(dayOf(item.date), freshDays.get(item.date), context));
  planAttachments(plan.dayUpserts, freshDays, context);
  const existingDays = plan.dayUpserts.filter((item) => item.id);
  const createDays = plan.dayUpserts.filter((item) => !item.id);
  assign(createDays, createDays.length ? await createRecords('每日总览', createDays.map((item) => item.fields)) : []);
  await record('每日总览', Object.fromEntries(createDays.map((item) => [`day:${item.date}`, item.id])));
  const updateDays = Object.fromEntries(existingDays.filter((item) => Object.keys(item.fields).length).map((item) => [item.id, item.fields]));
  if (Object.keys(updateDays).length) await updateRecords('每日总览', updateDays);

  const freshMeals = mealMap(await readMeals(plan.dayUpserts.map((item) => item.id)));
  for (const item of plan.mealUpserts) if (!item.id) {
    const day = dayOf(item.day);
    const reaction = day.reactions.find((candidate) => mealKey(day.date, candidate) === item.key);
    const match = matchMeal(freshMeals, day.date, reaction.meal);
    if (match.row) Object.assign(item, planMeal(day, reaction, match, context));
  }
  const existingMeals = plan.mealUpserts.filter((item) => item.id);
  const createMeals = plan.mealUpserts.filter((item) => !item.id);
  const dayId = new Map(plan.dayUpserts.map((item) => [item.date, item.id]));
  assign(createMeals, createMeals.length ? await createRecords('餐次记录', createMeals.map((item) => ({ ...item.fields, 所属日记: [{ id: dayId.get(item.day) }] }))) : []);
  await record('餐次记录', Object.fromEntries(createMeals.map((item) => [`meal:${item.key}`, item.id])));
  const updateMeals = Object.fromEntries(existingMeals.filter((item) => Object.keys(item.fields).length).map((item) => [item.id, item.fields]));
  if (Object.keys(updateMeals).length) await updateRecords('餐次记录', updateMeals);
  // 历史遗留的重复空行等保留行写完再删；挂着食物明细的不删，报告里说明。
  const redundant = plan.mealUpserts.flatMap((item) => item.duplicates);
  if (redundant.length) {
    const linked = new Set((await records('食物明细', [['所属餐次', 'intersects', redundant.map((row) => ({ id: row.record_id }))]], ['所属餐次'])).flatMap((row) => row['所属餐次'] ?? []).map((link) => link.id));
    const remove = redundant.filter((row) => !linked.has(row.record_id));
    if (remove.length) await deleteRecords('餐次记录', remove.map((row) => row.record_id));
    plan.removed = remove.map((row) => row.record_id);
    plan.kept = redundant.filter((row) => linked.has(row.record_id)).map((row) => row.record_id);
  }

  // 带事件备注的餐次：备注 → 食物明细（匹配/新建常吃食物）→ 北京价格补全。已有手工明细的餐次不重复建。
  const noted = plan.mealUpserts.filter((item) => item.note?.trim());
  const foods = noted.length ? await applyFoods({ meals: noted }, { price: options.price, log: (line) => console.log(line) }) : null;
  await record('食物明细', {});

  if (!plan.report.id) plan.report.id = (await records('血糖报告', [['报告名称', '==', reportName(analysis)]], ['报告名称']))[0]?.record_id ?? null;
  if (plan.report.id && Object.keys(plan.report.fields).length) await updateRecords('血糖报告', { [plan.report.id]: plan.report.fields });
  else if (!plan.report.id) await createRecords('血糖报告', [plan.report.fields]).then(([id]) => { plan.report.id = id; });
  await record('血糖报告', plan.report.id ? { report: plan.report.id } : {});

  if (plan.slots.some((item) => !item.id)) {
    const fresh = new Map((await records('时段达标', [['报告名称', '==', reportName(analysis)]], ['时段'])).map((row) => [row['时段']?.[0], row]));
    for (const item of plan.slots) item.id ??= fresh.get(item.name)?.record_id ?? null;
  }
  const existingSlots = plan.slots.filter((item) => item.id);
  const createSlots = plan.slots.filter((item) => !item.id);
  assign(createSlots, createSlots.length ? await createRecords('时段达标', createSlots.map((item) => item.fields)) : []);
  await record('时段达标', Object.fromEntries(createSlots.map((item) => [`slot:${item.name}`, item.id])));
  const updateSlots = Object.fromEntries(existingSlots.filter((item) => Object.keys(item.fields).length).map((item) => [item.id, item.fields]));
  if (Object.keys(updateSlots).length) await updateRecords('时段达标', updateSlots);

  const uploading = plan.dayUpserts.filter((item) => item.attach);
  if (uploading.length) {
    // 上传前按记录编号再读一次附件字段：上次运行传过的、或用户手动传的同名同大小文件不再传。
    const current = new Map((await recordsByIds('每日总览', uploading.map((item) => item.id), ['血糖 Excel'])).map((row) => [row.record_id, row]));
    for (const item of uploading) {
      if (hasSameFile(current.get(item.id), file)) {
        item.attach = false;
        item.attachReason = `已有同名同大小附件 ${file.name}`;
        continue;
      }
      await uploadAttachment('每日总览', item.id, '血糖 Excel', file.path);
      progress.attachments.push(item.date);
      await saveProgress(progress);
    }
  }
  await record('附件', {});
  plan.summary = summarize(plan);
  const uploaded = plan.dayUpserts.filter((item) => progress.attachments.includes(item.date)).map((item) => item.date);
  await clearProgress();
  return { ...plan.summary, uploaded, foods };
}

// 带事件备注的餐次先算一份食物计划给 dry-run / --json 看：解析、匹配、要查的价（会访问新发地官网，不写飞书）。
// 与正式导入一样走兜底模式：未收录的食物也按类别默认值列出要建的明细，预览看到的就是会写进去的。
export async function previewFoods(plan, options) {
  const noted = plan.mealUpserts.filter((item) => item.note?.trim());
  if (!noted.length) return null;
  const context = await readFoodContext(noted.map((item) => item.id).filter(Boolean));
  const planned = planFoods({ meals: noted, catalog: context.catalog, details: context.details });
  const food = withDetailRows(planned, { catalog: context.catalog, preview: true, fallback: true });
  const prices = await planPrices(touchedEntries(food), { priceRows: context.priceRows, price: options.price });
  return { food, prices };
}

const usage = '用法：node apps/health-diary/import-glucose.mjs --file <xlsx> [--dry-run] [--no-attach] [--force-attach] [--overwrite] [--no-price] [--json]';

function parseArgs(argv) {
  const options = { dryRun: false, attach: true, forceAttach: false, overwrite: false, price: true, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === '--file' && argv[index + 1]) options.file = argv[++index];
    else if (key === '--dry-run') options.dryRun = true;
    else if (key === '--no-attach') options.attach = false;
    else if (key === '--force-attach') options.forceAttach = true;
    else if (key === '--overwrite') options.overwrite = true;
    else if (key === '--no-price') options.price = false;
    else if (key === '--json') options.json = true;
    else throw new Error(`参数无效：${key || '(空)'}\n${usage}`);
  }
  if (!options.file) throw new Error(`请指定 --file <xlsx>\n${usage}`);
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const lock = options.dryRun || options.json ? null : await acquireLock();
  try {
    const file = await parseGlucoseFile(options.file);
    if (!file.samples.length) throw new Error('Excel 里没有血糖采样。');
    const analysis = analyze(file);
    const progress = lock ? await loadProgress(file) : { ids: {}, attachments: [], steps: [] };
    if (progress.steps.length) console.log(`上次运行已完成：${progress.steps.join('、')}${progress.attachments.length ? `，附件 ${progress.attachments.join('、')}` : ''}。本次接着做。`);
    const existing = await readExisting(analysis);
    const plan = buildPlan({ analysis, file, existing, overwrite: options.overwrite, attach: options.attach, forceAttach: options.forceAttach, resumed: progress });
    const foods = await previewFoods(plan, options);
    if (options.json) return console.log(JSON.stringify({ summary: plan.summary, plan, metrics: analysis.period, days: analysis.days.map((day) => ({ date: day.date, stats: day.stats, points: day.points })), foods: foods && { plan: foods.food, prices: foods.prices.map(({ entry, ...item }) => ({ food: entry['食物名称'], ...item })) } }, null, 2));
    if (options.dryRun) return console.log(`[dry-run] 不会写入飞书。\n${describePlan(plan, analysis, file)}${foods ? `\n${describeFoodPlan(foods.food, foods.prices)}` : ''}`);
    console.log(describePlan(plan, analysis, file));
    if (foods) console.log(describeFoodPlan(foods.food, foods.prices));
    const result = await execute(plan, analysis, file, options, existing, progress);
    const s = result;
    console.log(`已完成：每日总览 更新 ${s.dayUpdates}/新建 ${s.dayCreates}，餐次记录 更新 ${s.mealUpdates}/新建 ${s.mealCreates}，血糖报告 1，时段达标 更新 ${s.slotUpdates}/新建 ${s.slotCreates}，附件 ${result.uploaded.length} 个${result.uploaded.length ? `（${result.uploaded.join('、')}）` : ''}。`);
    if (result.removed?.length || result.kept?.length) console.log(`重复餐次行：已删除空行 ${result.removed?.length ?? 0} 条${result.removed?.length ? `（${result.removed.join('、')}）` : ''}${result.kept?.length ? `；${result.kept.join('、')} 挂有食物明细未删除，请人工合并` : ''}。`);
    if (result.foods) {
      const { details, updates, notes, prices } = result.foods;
      const pending = pendingEntries(result.foods);
      const written = prices.filter((item) => item.status === '写入');
      const missing = prices.filter((item) => /^(查不到|无查价渠道)/.test(item.status)).map((item) => item.entry['食物名称']);
      // 待补条目在导入结束时打印：没收录的食物名与推断类别——这些已按类别默认值建了明细，补条目后重跑就地校正（updates）。
      console.log(`食物明细：食物明细新建 ${details.length} 条${updates.length ? `、就地更新兜底明细 ${updates.length} 条` : ''}、餐次备注补写 ${notes.length} 餐、待补条目 ${pending.length} 项${pending.length ? `（${pendingText(pending)}，未收录，已按类别默认值建明细，补条目后重跑可校正）` : ''}；价格：写入 ${written.length} 条（${written.map((item) => `${item.entry['食物名称']} ${item.catalog['最近购入价（元）']}`).join('、') || '无'}），查不到/留空 ${missing.length} 项${missing.length ? `（${missing.join('、')}）` : ''}。`);
    }
  } catch (error) {
    if (lock) console.error(`进度文件：${progressPath}（重跑同一文件会接着做）。`);
    throw error;
  } finally {
    await lock?.release();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
