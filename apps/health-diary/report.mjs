// 日报/周报导出：复用本机缓存的快照与曲线，只做数据与趋势陈述，不含任何医疗建议。
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDiaryCache, defaultCacheLocation } from './cache.mjs';
import { validDate } from './diary.mjs';
import { glucoseStats, target } from './glucose.mjs';
import { dietCost } from './pricing.mjs';
import { localClock, localDay } from './utils.mjs';

const dayMs = 86400000;
const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const clock = (at) => localClock(at) ?? '时间未记';
const stamp = (at) => at == null ? '未记录' : `${localDay(at)} ${clock(at)}`;
const dateMs = (value) => Date.parse(`${value}T00:00:00Z`);
const isoDay = (at) => new Date(at).toISOString().slice(0, 10);
const weekday = (value) => weekdays[(new Date(dateMs(value)).getUTCDay() + 6) % 7];
const fixed = (value, digits) => value == null ? '未记录' : value.toFixed(digits);
const glucose = (value) => fixed(value, 1);
const money = (value) => fixed(value, 2);
const percent = (value) => value == null ? '未记录' : `${value.toFixed(1)}%`;
const text = (value) => value == null || value === '' ? '未记录' : String(value).replace(/\|/g, '｜').replace(/\r?\n/g, ' ');
const signed = (value) => value == null ? '未记录' : `${value > 0 ? '+' : ''}${value.toFixed(1)}`;
const table = (head, rows) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n');
const average = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
function weightedAverage(entries) {
  const valid = entries.filter((entry) => entry.value != null);
  if (!valid.length) return null;
  const knownWeights = valid.filter((entry) => entry.weight != null && entry.weight > 0);
  const fallbackWeight = knownWeights.length ? average(knownWeights.map((entry) => entry.weight)) : 1;
  let weightedSum = 0;
  let totalWeight = 0;
  for (const entry of valid) {
    const weight = entry.weight != null && entry.weight > 0 ? entry.weight : fallbackWeight;
    weightedSum += entry.value * weight;
    totalWeight += weight;
  }
  return totalWeight > 0 ? weightedSum / totalWeight : null;
}
const deficitText = (record) => record?.deficit == null ? '未记录' : `${fixed(record.deficit, 0)}${record?.complete === true ? '' : '（未完整）'}`;
const mealCostText = (meal) => {
  const { cost, missing } = dietCost([meal]);
  if (cost == null) return '未记录';
  return `${money(cost)}${missing > 0 ? '（已知部分）' : ''}`;
};
// 没有热量的餐次是 null，先过滤再求和；全是 null 时返回 null，报告显示「未记录」而不是 0。
const total = (values) => { const known = values.filter((value) => value != null); return known.length ? known.reduce((sum, value) => sum + value, 0) : null; };
const range = `${target[0].toFixed(1)}–${target[1].toFixed(1)}`;
const excel = 'Excel 采样';
const app = 'APP 汇总值';

function isoWeek(at) {
  const thursday = at - ((new Date(at).getUTCDay() + 6) % 7) * dayMs + 3 * dayMs;
  const year = new Date(thursday).getUTCFullYear();
  const jan4 = Date.UTC(year, 0, 4);
  const first = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * dayMs + 3 * dayMs;
  return { year, week: Math.round((thursday - first) / (7 * dayMs)) + 1 };
}

function weekStart(value) {
  const keyed = /^(\d{4})-W(\d{2})$/.exec(value ?? '');
  if (keyed) {
    const jan4 = Date.UTC(Number(keyed[1]), 0, 4);
    const start = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * dayMs + (Number(keyed[2]) - 1) * 7 * dayMs;
    const actual = isoWeek(start);
    if (actual.year !== Number(keyed[1]) || actual.week !== Number(keyed[2])) throw new Error(`周编号无效：${value}`);
    return isoDay(start);
  }
  if (!validDate(value)) throw new Error('周参数需为 YYYY-Www 或 YYYY-MM-DD');
  return isoDay(dateMs(value) - ((new Date(dateMs(value)).getUTCDay() + 6) % 7) * dayMs);
}

// 三层取数：有归档 Excel 就按采样点计算；没有就用每日总览里的 APP 汇总字段；两者都没有写未记录。
export function glucoseSummary(record, samples) {
  const stats = glucoseStats(samples);
  const summary = record?.glucose ?? {};
  const row = (label, computed, field, format = glucose) => {
    const value = stats ? computed : field;
    return [label, value == null ? '未记录' : format(value), value == null ? '' : stats ? excel : app];
  };
  const withTime = (at) => (value) => `${glucose(value)}${at == null ? '' : `（${clock(at)}）`}`;
  const rows = [
    row('均值', stats?.mean, summary.mean),
    row('最低', stats?.min, summary.min, withTime(stats ? stats.minAt : summary.minAt)),
    row('最高', stats?.max, summary.max, withTime(stats ? stats.maxAt : summary.maxAt)),
    row(`TIR（${range}）`, stats?.tir, summary.tir, percent),
    row(`TAR（>${target[1].toFixed(1)}）`, stats?.tar, summary.tar, percent),
    row(`TBR（<${target[0].toFixed(1)}）`, stats?.tbr, summary.tbr, percent),
    row('最大波动', stats?.swing, summary.swing),
    row('标准差', stats?.sd, summary.sd),
    row('变异系数', stats?.cv, summary.cv, percent),
    row('血糖监测点数', stats?.count, summary.count, String),
    ['血糖统计截至', stamp(summary.until), summary.until == null ? '' : app],
  ];
  const heading = stats ? `连续血糖统计（mmol/L，按归档 Excel 采样点计算，目标 ${range}）`
    : rows.some(([, , source]) => source === app) ? `血糖统计（mmol/L，APP 汇总值：当日无归档 Excel，目标 ${range}）`
      : `血糖统计（mmol/L，未记录，目标 ${range}）`;
  return { heading, rows };
}

// 每天最高值出现的小时分桶（Asia/Shanghai），按次数降序、小时升序取前 3；没有时刻就不输出。
export function peakHours(peaks) {
  const known = peaks.filter((at) => at != null);
  const buckets = new Map();
  for (const at of known) {
    const hour = Number(clock(at).slice(0, 2));
    buckets.set(hour, (buckets.get(hour) ?? 0) + 1);
  }
  const ranked = [...buckets].sort((left, right) => right[1] - left[1] || left[0] - right[0]).slice(0, 3);
  return ranked.length ? `${ranked.map(([hour, count]) => `${String(hour).padStart(2, '0')} 点 ${count} 次`).join('、')}（${known.length} 天有时刻）` : null;
}

// 周极值文案：有采样点时 item 是 [时刻, 读数, 日期]，否则是 { record } 行并退回 APP 汇总的极值与时刻。
export function extremeText(item, field, sampled) {
  const reading = sampled ? item?.[1] : item?.record?.glucose?.[field];
  if (reading == null) return '未记录';
  if (sampled) return `${glucose(reading)} mmol/L（${item[2]} ${clock(item[0])}）`;
  const at = item.record.glucose[`${field}At`];
  return `${glucose(reading)} mmol/L（${item.record.date}${at == null ? '，时间未记录' : ` ${clock(at)}`}）`;
}

const usage = '用法：node apps/health-diary/report.mjs (--date YYYY-MM-DD | --week YYYY-Www 或 YYYY-MM-DD) [--out 文件] [--refresh]';

function parse(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === '--refresh' || key === '--help') options[key.slice(2)] = true;
    else if (['--date', '--week', '--out'].includes(key) && argv[index + 1] && !argv[index + 1].startsWith('--')) options[key.slice(2)] = argv[++index];
    else throw new Error(`参数无效：${key || '(空)'}\n${usage}`);
  }
  if (options.help) return options;
  if (Boolean(options.date) === Boolean(options.week)) throw new Error(`请指定 --date YYYY-MM-DD 或 --week YYYY-Www 之一\n${usage}`);
  if (options.date && !validDate(options.date)) throw new Error('日期需为 YYYY-MM-DD');
  return options;
}

export function dayReport(data, curves, key) {
  const record = data.days.find((item) => item.date === key);
  const meals = data.meals.filter((meal) => meal.date === key).sort((left, right) => (left.ate ?? Infinity) - (right.ate ?? Infinity));
  const purchases = data.purchases.filter((item) => item.date === key);
  const slots = record?.slots ?? Array.from({ length: 8 }, () => ({ value: null }));
  // 当天未确认完整时，全天摄入公式为空，按已记录餐次之和显示。
  const energy = record?.energy ?? total(meals.map((meal) => meal.energy));
  const summary = glucoseSummary(record, curves.get(key).samples);
  return [
    `# 膳笺健康日报 · ${key}（${weekday(key)}）`,
    `饮食记录状态：${record?.complete ? '已记完整' : '未确认完整，摄入与缺口按已记录值显示'}`,
    '## 血糖',
    '### 8 点血糖（mmol/L）',
    table(['凌晨', '早餐前', '早餐后2h', '午餐前', '午餐后2h', '晚餐前', '晚餐后2h', '睡前'], [slots.map((slot) => glucose(slot.value))]),
    `### ${summary.heading}`,
    table(['指标', '值', '来源'], summary.rows),
    '## 体重',
    table(['体重（kg）', '称重时间'], [[glucose(record?.weightKg), stamp(record?.weighedAt)]]),
    '## 餐次',
    meals.length ? table(['餐次', '进食时间', '热量（kcal）', '碳水（g）', '成本（元）', '餐前', '餐后1h', '餐后2h', '餐后3h', '餐后4h', '2h变化'],
      meals.map((meal) => [text(meal.type), meal.ate == null ? '未记录' : clock(meal.ate), fixed(meal.energy, 0), fixed(meal.carbs, 0),
        mealCostText(meal), ...meal.samples.map((point) => glucose(point.value)), signed(meal.change2h)]))
      : '当日未记录餐次。',
    '## 购物花费',
    purchases.length ? `${table(['物品', '分类', '数量', '金额（元）', '备注'], purchases.map((item) =>
      [text(item.item), text(item.category), text(item.quantity), money(item.amount), text(item.note)]))}\n\n当日合计：${money(total(purchases.map((item) => item.amount)))} 元。`
      : '当日未记录购物花费。',
    '## 热量（kcal）',
    table([record?.complete ? '全天摄入' : '已记录摄入', '全天总消耗', '热量缺口'], [[fixed(energy, 0), fixed(record?.expenditure, 0), deficitText(record)]]),
    '## 活动',
    [
      `- 活动时长：${fixed(record?.activity.minutes, 0)} 分钟；步数：${fixed(record?.activity.steps, 0)}；活动热量：${fixed(record?.activity.energy, 0)} kcal`,
      `- 运动明细：${text(record?.activity.note)}`,
      `- 运动后血糖：${record?.activity.afterGlucose == null ? '未记录' : `${glucose(record.activity.afterGlucose)} mmol/L（${stamp(record.activity.afterAt)}）`}`,
    ].join('\n'),
  ];
}

export function weekReport(data, curves, start) {
  const days = Array.from({ length: 7 }, (_, index) => isoDay(dateMs(start) + index * dayMs));
  const rows = days.map((key) => {
    const record = data.days.find((item) => item.date === key);
    const stats = glucoseStats(curves.get(key)?.samples ?? []);
    const spent = total(data.purchases.filter((item) => item.date === key).map((item) => item.amount));
    const energy = record?.energy ?? total(data.meals.filter((meal) => meal.date === key).map((meal) => meal.energy));
    return { key, record, stats, spent, cells: [
      `${key.slice(5)} ${weekday(key)}`, glucose(stats?.mean ?? record?.glucose?.mean), glucose(stats?.min ?? record?.glucose?.min),
      glucose(stats?.max ?? record?.glucose?.max), percent(stats?.tir ?? record?.glucose?.tir), glucose(record?.weightKg), money(spent),
      fixed(energy, 0), fixed(record?.expenditure, 0), deficitText(record),
    ] };
  });
  const known = (select) => rows.map(select).filter((value) => value != null);
  const meanEntries = rows.map((row) => ({
    value: row.stats?.mean ?? row.record?.glucose?.mean ?? null,
    weight: row.stats?.count ?? row.record?.glucose?.count ?? null,
  }));
  const tirEntries = rows.map((row) => ({
    value: row.stats?.tir ?? row.record?.glucose?.tir ?? null,
    weight: row.stats?.count ?? row.record?.glucose?.count ?? null,
  }));
  const meanCount = meanEntries.filter((entry) => entry.value != null).length;
  const tirCount = tirEntries.filter((entry) => entry.value != null).length;
  const weights = known((row) => row.record?.weightKg);
  const spent = known((row) => row.spent);
  // 周极值同时比较有 Excel 采样的天与无采样日的 APP 汇总极值。
  const pickExtreme = (field, better) => {
    let best = null;
    for (const row of rows) {
      const value = row.stats ? row.stats[field] : row.record?.glucose?.[field];
      if (value == null) continue;
      const at = row.stats ? row.stats[`${field}At`] : (row.record?.glucose?.[`${field}At`] ?? null);
      if (!best || better(value, best.value)) best = { value, date: row.key, at };
    }
    return best;
  };
  const low = pickExtreme('min', (a, b) => a < b);
  const high = pickExtreme('max', (a, b) => a > b);
  const formatExtreme = (item, field) => {
    if (!item) return '未记录';
    if (item.at != null) return extremeText([item.at, item.value, item.date], field, true);
    return extremeText({ record: { date: item.date, glucose: { [field]: item.value, [`${field}At`]: null } } }, field, false);
  };
  const { year, week } = isoWeek(dateMs(start));
  const peaks = peakHours(rows.map((row) => (row.stats ? row.stats.maxAt : row.record?.glucose?.maxAt)));
  return [
    `# 膳笺健康周报 · ${year}-W${String(week).padStart(2, '0')}（${days[0]} – ${days[6]}）`,
    table(['日期', '血糖均值', '最低', '最高', 'TIR', '体重（kg）', '花费（元）', '摄入（kcal）', '消耗（kcal）', '缺口（kcal）'], rows.map((row) => row.cells)),
    '摄入在当天未确认完整时为已记录餐次之和。',
    [
      `- 日均血糖的平均：${glucose(weightedAverage(meanEntries))} mmol/L（${meanCount} 天有记录，按采样点数加权）`,
      `- TIR 平均：${percent(weightedAverage(tirEntries))}（${tirCount} 天有 TIR 记录，按采样点数加权，Excel 采样优先，其次 APP 汇总值）`,
      `- 体重平均：${weights.length ? `${glucose(average(weights))} kg（${weights.length} 天有称重）` : '未记录'}`,
      `- 花费合计：${money(total(spent))} 元（${spent.length} 天有购物记录）`,
      `- 最高血糖：${formatExtreme(high, 'max')}`,
      `- 最低血糖：${formatExtreme(low, 'min')}`,
      ...(peaks ? [`- 日最高值出现时段 Top 3：${peaks}`] : []),
    ].join('\n'),
  ];
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.help) return console.log(usage);
  const cache = createDiaryCache({ location: defaultCacheLocation });
  const data = await cache.load(Boolean(options.refresh));
  const start = options.date ?? weekStart(options.week);
  const days = options.date ? [options.date] : Array.from({ length: 7 }, (_, index) => isoDay(dateMs(start) + index * dayMs));
  const curves = new Map(await Promise.all(days.map(async (key) => [key, await cache.curve(key)])));
  const warnings = [...new Set(days.flatMap((key) => curves.get(key).warnings))];
  const [title, ...sections] = options.date ? dayReport(data, curves, options.date) : weekReport(data, curves, start);
  const sync = `${data.sync.syncedAt == null ? '本机缓存' : `同步于 ${stamp(data.sync.syncedAt)}`}${data.sync.error ? `；本次同步失败，使用上次缓存：${data.sync.error}` : ''}`;
  const markdown = [title, '', `数据来源：飞书健康日记（${sync}）。`, ...sections.flatMap((section) => ['', section]),
    ...warnings.flatMap((item) => ['', `- ${item}`]), '', '> 以上为数据记录，不构成医疗建议。', ''].join('\n');
  if (options.out) await writeFile(options.out, markdown, 'utf8');
  else process.stdout.write(markdown);
}

// 作为脚本直接运行时才执行；被测试 import 时只导出纯函数。
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
