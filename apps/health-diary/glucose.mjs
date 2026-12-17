// 血糖采样统计：diary.mjs 的 dayView 与 report.mjs 共用同一套函数，同一天只出一组数。
export const target = [3.9, 10.0];

// 合并各附件里同一天的采样点；同一时刻读数冲突时该点留空。
export function mergedSamples(date, workbooks) {
  const samples = new Map();
  const conflicts = new Set();
  for (const source of Object.values(workbooks)) {
    for (const [at, value] of source.byDate[date] ?? []) {
      if (conflicts.has(at)) continue;
      if (samples.has(at) && samples.get(at) !== value) {
        conflicts.add(at);
        samples.delete(at);
      } else {
        samples.set(at, value);
      }
    }
  }
  return { samples: [...samples].sort(([a], [b]) => a - b), conflicts };
}

export function glucoseStats(samples) {
  if (!samples.length) return null;
  const values = samples.map(([, value]) => value);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const sd = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
  const share = (test) => (values.filter(test).length / values.length) * 100;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const at = (value) => samples.find(([, reading]) => reading === value)[0];
  return {
    mean, min, max, minAt: at(min), maxAt: at(max), count: values.length, sd, cv: mean ? (sd / mean) * 100 : null,
    tir: share((value) => value >= target[0] && value <= target[1]), tar: share((value) => value > target[1]),
    tbr: share((value) => value < target[0]), swing: max - min,
  };
}

const hourMs = 3600000;
const dayMs = 24 * hourMs;
const shanghai = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', dateStyle: 'short' });
const shanghaiClock = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const localDay = (at) => shanghai.format(at);
export const localClock = (at) => at == null ? null : shanghaiClock.format(at);
export const midnight = (date) => Date.parse(`${date}T00:00:00+08:00`);
export const mealTypes = ['早餐', '午餐', '晚餐'];
const round = (value, digits = 1) => value == null || !Number.isFinite(value) ? null : Number(value.toFixed(digits));

// 最接近 at 的采样；距离相同时取更早的一条，超过 maxGap（默认 30 分钟）视为没有采样。
export function nearest(samples, at, maxGap = 30 * 60000) {
  let low = 0;
  let high = samples.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (samples[middle][0] < at) low = middle + 1;
    else high = middle;
  }
  const after = samples[low];
  const before = samples[low - 1];
  if (!after) return null;
  const pick = before && at - before[0] <= after[0] - at ? before : after;
  return Math.abs(pick[0] - at) <= maxGap ? pick : null;
}

// 不晚于 at 的最近一条采样；超过 maxGap（默认 30 分钟）视为没有采样。APP 的 8 点就是这种取法（12-01 02:58=7.3 / 03:01=7.4，APP 凌晨显示 7.3）。
export function floor(samples, at, maxGap = 30 * 60000) {
  let low = 0;
  let high = samples.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (samples[middle][0] <= at) low = middle + 1;
    else high = middle;
  }
  const pick = samples[low - 1];
  return pick && at - pick[0] <= maxGap ? pick : null;
}

export function windowSamples(samples, start, end) {
  return samples.filter(([at]) => at >= start && at < end);
}

export function tierShares(samples) {
  if (!samples.length) return null;
  const share = (test) => (samples.filter(([, value]) => test(value)).length / samples.length) * 100;
  return {
    veryHigh: share((value) => value > 13.9), high: share((value) => value > target[1] && value <= 13.9),
    normal: share((value) => value >= target[0] && value <= target[1]), low: share((value) => value >= 3.0 && value < target[0]),
    veryLow: share((value) => value < 3.0),
  };
}

export const gmi = (mean) => mean == null ? null : 3.31 + 0.02392 * mean * 18.016;

// 8 点血糖里「凌晨」那一格取 03:00 的采样；它和时段达标里的「凌晨」窗口是两个口径，不要共用。
export const dawnPointHour = 3;

// 鱼跃安耐糖 8 点：凌晨 = 不晚于 03:00 的最近采样；睡前 = 22:00–23:00 的算术平均；
// 餐前/餐后2h 取同类饮食事件最早一条的时刻及其 +2h，各取不晚于目标时刻的最近采样（30 分钟内），与 APP 抄录的取法一致。
export const eightPointKeys = ['凌晨', '早餐前', '早餐后2h', '午餐前', '午餐后2h', '晚餐前', '晚餐后2h', '睡前'];
export function eightPoints(date, samples, meals) {
  const start = midnight(date);
  const dayMeals = meals.filter((meal) => localDay(meal.start) === date);
  const first = (type) => dayMeals.find((meal) => meal.slot === type) ?? null;
  const read = (at) => floor(samples, at)?.[1] ?? null;
  const night = windowSamples(samples, start + 22 * hourMs, start + 23 * hourMs);
  const points = {};
  const times = {};
  for (const type of mealTypes) {
    const meal = first(type);
    points[`${type}前`] = meal ? read(meal.start) : null;
    points[`${type}后2h`] = meal ? read(meal.start + 2 * hourMs) : null;
    times[type] = meal ? meal.start : null;
  }
  const dawn = floor(samples, start + dawnPointHour * hourMs);
  return {
    凌晨: dawn?.[1] ?? null, ...points,
    睡前: night.length ? night.reduce((sum, [, value]) => sum + value, 0) / night.length : null,
    meals: Object.fromEntries(mealTypes.map((type) => [type, times[type]])),
  };
}

// 每顿饮食事件的餐后反应：餐前 = 进食时或此前 5 分钟内最近的采样（AGENTS.md「餐次血糖」，取不到留空）；
// 餐后 0–4 小时各取最近采样；峰值窗口 = 进食时刻 → +2 小时，或到下一次正餐（早餐/午餐/晚餐），取先到的，加餐不截断；
// 峰值取窗口内最高值，取最早出现；波动值 = 餐后 2 小时 − 餐前（与餐次记录的 2h变化 公式同口径，主人已用 4 条 APP 饮食分析验证）。
export const preMealGap = 5 * 60000;
export const peakWindow = 2 * hourMs;
export function mealReactions(date, samples, meals) {
  const sorted = [...meals].sort((left, right) => left.start - right.start);
  return sorted.filter((meal) => localDay(meal.start) === date).map((meal) => {
    const next = sorted.find((other) => other.start > meal.start) ?? null;
    const nextMain = sorted.find((other) => other.start > meal.start && mealTypes.includes(other.slot)) ?? null;
    const points = [floor(samples, meal.start, preMealGap), ...[1, 2, 3, 4].map((hours) => nearest(samples, meal.start + hours * hourMs))];
    const window = windowSamples(samples, meal.start, Math.min(meal.start + peakWindow, nextMain?.start ?? midnight(date) + dayMs));
    let peak = null;
    for (const sample of window) if (!peak || sample[1] > peak[1]) peak = sample;
    return {
      meal, next, points, peak, rise: peak && points[0] ? round(peak[1] - points[0][1]) : null,
      swing: points[0] && points[2] ? round(points[2][1] - points[0][1]) : null,
      crossed: points.flatMap((point, hours) => (hours && point && next && point[0] >= next.start) ? [hours] : []),
    };
  });
}
