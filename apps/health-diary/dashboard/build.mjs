#!/usr/bin/env node
// 重建健康看板：飞书归档的血糖 xlsx + 飞书表格记录
// → 算出页面要的 window.__D → 写进 template.html → dist/index.html。
//
// 用法：node apps/health-diary/dashboard/build.mjs [--template <html>] [--out <html>] [--compare <html>]
//   飞书为唯一数据源，附件下载到临时目录解析后清理，不读取本地 Excel 目录。
//   --template  页面模板，默认 dashboard/template.html。
//   --out       输出文件，默认 dashboard/dist/index.html。
//   --compare   另外把输出里的 window.__D 与这个 html 里的逐字节比对，只用来校验，不影响输出。
//
// 飞书走 ../feishu.mjs：按工作区绑定的多维表格（git config shanjian.feishu-base-url）和表名解析，不写死表 id。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFeishuSource } from './source.mjs';
import { summary } from './summary.mjs';

const USAGE = `用法：node apps/health-diary/dashboard/build.mjs [--template <html>] [--out <html>] [--compare <html>]`;
const here = dirname(fileURLToPath(import.meta.url));

// ---------- 数值：沿用 Python 版 json.dumps 的写法 ----------
// 看板最初由 Python 脚本生成，页面脚本读的是那套数字，「与旧版逐字节比对」也要求一字不差：
// 整数写成 5，浮点数写成 5.0 / 5.25；round() 按二进制精确值在十进制上逢五取偶；均值、标准差按 statistics 模块的算法。
class PyNum {
  constructor(value, float) {
    this.value = value;
    this.float = float;
  }
}
// 进 window.__D 的每个数字都要用 I()/F() 标明是 int 还是 float；裸数字在序列化时报错，免得 50.0 被悄悄写成 50。
export const I = (value) => new PyNum(value, false);
export const F = (value) => new PyNum(value, true);
const fOrNull = (value) => (value === null ? null : F(value));

const f64 = new Float64Array(1);
const u64 = new BigUint64Array(f64.buffer);
// |x| = mantissa × 2^exponent；exponent ≥ 0 时 x 已经是整数。
function decompose(x) {
  f64[0] = Math.abs(x);
  const bits = u64[0];
  const exponent = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & 0xfffffffffffffn;
  if (exponent === 0) return { mantissa: fraction, exponent: -1074 };
  return { mantissa: fraction | 0x10000000000000n, exponent: exponent - 1075 };
}

// Python round(x, ndigits)：把 x 按二进制精确值展开成十进制，在第 ndigits 位逢五取偶，再取最接近的 double。
export function pyRound(x, ndigits) {
  if (!Number.isFinite(x) || x === 0) return x;
  const { mantissa, exponent } = decompose(x);
  if (exponent >= 0 || -exponent <= ndigits) return x;
  const places = BigInt(-exponent);
  const numerator = mantissa * 5n ** places;
  const divisor = 10n ** (places - BigInt(ndigits));
  let quotient = numerator / divisor;
  const remainder = numerator % divisor;
  if (remainder * 2n > divisor || (remainder * 2n === divisor && quotient % 2n === 1n)) quotient += 1n;
  // quotient / 10^ndigits 按 strtod 的口径正确舍入；quotient 超过 2^53 时不能先 Number() 再除。
  const rounded = quotientToDouble(quotient, 10n ** BigInt(ndigits));
  return x < 0 ? -rounded : rounded;
}
// 最接近 a / b 的 double（a ≥ 0、b > 0 为整数）：把 a 左移到商至少 56 位，保留 53 位、按丢掉的位和余数逢五取偶，再乘回 2 的幂。
function quotientToDouble(a, b) {
  if (a === 0n) return 0;
  const shift = BigInt(Math.max(64, 56 + bitLength(b) - bitLength(a)));
  const scaled = a << shift;
  let quotient = scaled / b;
  const rest = scaled % b;
  const drop = BigInt(bitLength(quotient) - 53);
  const kept = quotient >> drop;
  const lost = quotient & ((1n << drop) - 1n);
  const half = 1n << (drop - 1n);
  quotient = lost > half || (lost === half && (rest !== 0n || (kept & 1n) === 1n)) ? kept + 1n : kept;
  return Number(quotient) * 2 ** (Number(drop) - Number(shift));
}

// Python repr(float)：最短可往返的数字串；十进制小数点落在第 -4 位之前或第 16 位之后改用科学计数法，整数形式的浮点数补 .0。
export function pyFloatRepr(x) {
  if (Number.isNaN(x)) return 'NaN';
  if (!Number.isFinite(x)) return x > 0 ? 'Infinity' : '-Infinity';
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const text = Math.abs(x).toString();
  const cut = text.indexOf('e');
  const [whole, fraction = ''] = (cut < 0 ? text : text.slice(0, cut)).split('.');
  let digits = whole + fraction;
  let point = whole.length + (cut < 0 ? 0 : Number(text.slice(cut + 1)));
  const leading = digits.length - digits.replace(/^0+/, '').length;
  digits = digits.slice(leading);
  point -= leading;
  if (cut < 0 && !fraction && point > 16) {
    // JS 把 1e16～1e21 的整数按完整整数位打印，末尾的 0 只是补位；Python 这里用科学计数法，只留最短的有效数字。
    const trailing = digits.length - digits.replace(/0+$/, '').length;
    digits = digits.slice(0, digits.length - trailing);
  }
  let out;
  if (point <= -4 || point > 16) {
    const exponent = point - 1;
    out = `${digits[0]}${digits.length > 1 ? `.${digits.slice(1)}` : ''}e${exponent >= 0 ? '+' : '-'}${String(Math.abs(exponent)).padStart(2, '0')}`;
  } else if (point <= 0) out = `0.${'0'.repeat(-point)}${digits}`;
  else if (point >= digits.length) out = `${digits}${'0'.repeat(point - digits.length)}.0`;
  else out = `${digits.slice(0, point)}.${digits.slice(point)}`;
  return x < 0 ? `-${out}` : out;
}

// json.dumps(D, ensure_ascii=False, separators=(',', ':')) 的等价物：紧凑、键按插入顺序、字符串转义同 JSON。
export function pyDumps(value) {
  const out = [];
  const write = (item) => {
    if (item === null) out.push('null');
    else if (typeof item === 'boolean') out.push(item ? 'true' : 'false');
    else if (typeof item === 'string') out.push(JSON.stringify(item));
    else if (item instanceof PyNum) out.push(item.float ? pyFloatRepr(item.value) : String(item.value));
    else if (Array.isArray(item)) {
      out.push('[');
      item.forEach((entry, index) => { if (index) out.push(','); write(entry); });
      out.push(']');
    } else if (item instanceof Map || isPlainObject(item)) {
      const entries = item instanceof Map ? [...item] : Object.entries(item);
      // JS 对象会把整数样式的键排到最前，与 Python 的插入顺序不同；这类键只允许出现在 Map 里。
      const numeric = item instanceof Map ? null : entries.find(([key]) => /^(0|[1-9]\d*)$/.test(key));
      if (numeric) throw new TypeError(`对象键「${numeric[0]}」是数字，请改用 Map。`);
      out.push('{');
      entries.forEach(([key, entry], index) => {
        if (index) out.push(',');
        if (typeof entry === 'number') throw new TypeError(`「${key}」是裸数字 ${entry}，请用 I()/F() 标明 int 还是 float。`);
        out.push(JSON.stringify(key), ':');
        write(entry);
      });
      out.push('}');
    } else throw new TypeError(`window.__D 里出现了不能序列化的值：${String(item)}`);
  };
  write(value);
  return out.join('');
}
const isPlainObject = (item) => typeof item === 'object' && item !== null && ![PyNum, Map, Date].some((type) => item instanceof type);

// statistics.fmean = fsum(xs) / n：先精确求和再取最接近的 double，最后做一次除法。
function ratios(xs) {
  // 0 不是 2^-1074 的整数倍：混进来会把公共指数拉到 1074 位，Number(BigInt) 溢出成 Infinity（12-24 的 0 读数）。
  // 0 对求和与平方和没有贡献，去掉后除以的仍是原数组长度 xs.length。
  const parts = xs.filter((x) => x !== 0).map((x) => {
    const { mantissa, exponent } = decompose(x);
    return { mantissa: x < 0 ? -mantissa : mantissa, exponent };
  });
  const bits = parts.reduce((most, part) => (part.exponent < 0 ? Math.max(most, -part.exponent) : most), 0);
  return { numerators: parts.map((part) => (part.exponent >= 0 ? part.mantissa << BigInt(part.exponent) : part.mantissa << BigInt(bits + part.exponent))), bits };
}
// 精确值 numerator / 2^bits → double：Number(BigInt) 本身就是正确舍入，再乘 2 的幂是精确的。
const toDouble = (numerator, bits) => (bits ? Number(numerator) * 2 ** -bits : Number(numerator));
export const fmean = (xs) => {
  const { numerators, bits } = ratios(xs);
  return toDouble(numerators.reduce((sum, n) => sum + n, 0n), bits) / xs.length;
};

// statistics.pstdev：方差取精确的 (n·Σx² − (Σx)²) / n²，再按 statistics._float_sqrt_of_frac 正确舍入地开方。
export function pstdev(xs) {
  const { numerators, bits } = ratios(xs);
  const n = BigInt(xs.length);
  let sx = 0n, sxx = 0n;
  for (const value of numerators) { sx += value; sxx += value * value; }
  let numerator = n * sxx - sx * sx;
  let denominator = (n * n) << BigInt(2 * bits);
  const divisor = gcd(numerator, denominator);
  numerator /= divisor;
  denominator /= divisor;
  const shift = Math.floor((bitLength(numerator) - bitLength(denominator) - 109) / 2);
  if (shift >= 0) return Number(sqrtRoundToOdd(numerator, denominator << BigInt(2 * shift)) << BigInt(shift));
  return Number(sqrtRoundToOdd(numerator << BigInt(-2 * shift), denominator)) * 2 ** shift;
}
const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
const bitLength = (value) => value.toString(2).length;
// sqrt(n / m) 四舍五入到整数，末位用 round-to-odd 标记是否恰好整开。
const sqrtRoundToOdd = (n, m) => { const a = isqrt(n / m); return a | (a * a * m !== n ? 1n : 0n); };
function isqrt(value) {
  if (value < 2n) return value;
  let x = 1n << BigInt((bitLength(value) + 1) >> 1);
  for (; ;) {
    const y = (x + value / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}
// statistics.median：奇数个取中间，偶数个取中间两个的平均。元素全是整数时结果可能是整数也可能是浮点，所以分开标类型。
const medianOf = (values) => { const sorted = [...values].sort((a, b) => a - b); const n = sorted.length; return n % 2 ? sorted[n >> 1] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2; };
const med = (values) => (values.length ? F(pyRound(medianOf(values), 2)) : null);
const medInts = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  return n % 2 ? I(sorted[n >> 1]) : F(pyRound((sorted[n / 2 - 1] + sorted[n / 2]) / 2, 2));
};

// Python float(v)，转不了的（空串、文字、None、列表）按旧脚本的 num() 算 0.0。
export function num(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v !== 'string') return 0;
  const text = v.trim();
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return Number(text);
  if (/^[+-]?inf(?:inity)?$/i.test(text)) return text[0] === '-' ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(text)) return NaN;
  return 0;
}
const trunc = Math.trunc;
const firstOf = (v) => (Array.isArray(v) ? (v.length ? v[0] : '') : v || '');
const clip = (v, n) => [...String(v || '')].slice(0, n).join('');

// ---------- 时间：全部按 +08:00 的墙上时间 ----------
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const TZ_MIN = 8 * 60; // 上海全年无夏令时，等价于固定 +08:00
const BASE0 = Date.UTC(2026, 10, 9) - TZ_MIN * MIN; // 2026-11-09 00:00 +08:00
const HIGH = 10.0, LOW = 3.9, HIGH2 = 13.9;
const pad2 = (n) => String(n).padStart(2, '0');
// 往后平移 8 小时再用 UTC 取值器，读到的就是 +08:00 的年月日时分。
const wall = (ms) => new Date(ms + TZ_MIN * MIN);
export const daykey = (ms) => { const d = wall(ms); return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`; };
export const hhmm = (ms) => { const d = wall(ms); return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`; };
const hourOf = (ms) => wall(ms).getUTCHours();
const minuteOfDay = (ms) => { const d = wall(ms); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const mm = (ms) => Math.floor((ms - BASE0) / MIN);
// date.isocalendar()：周一起算一周，含当年第一个周四的那周是第 1 周。
export function isoWeekKey(ms) {
  const year0 = wall(ms).getUTCFullYear();
  const today = Math.floor(wall(ms).getTime() / DAY);
  const week1monday = (year) => {
    const first = Math.floor(Date.UTC(year, 0, 1) / DAY); // 1970-01-01 是周四，之后每 7 天一循环
    const weekday = ((first + 3) % 7 + 7) % 7;
    return first - weekday + (weekday > 3 ? 7 : 0);
  };
  let year = year0, monday = week1monday(year);
  let week = Math.floor((today - monday) / 7);
  if (week < 0) {
    year -= 1; monday = week1monday(year);
    week = Math.floor((today - monday) / 7);
  } else if (week >= 52 && today >= week1monday(year + 1)) {
    year += 1; week = 0;
  }
  return `${year}-W${pad2(week + 1)}`;
}
// 飞书日期时间「2026-12-09T09:22:00.000+08:00」→ epoch 毫秒；只有日期的按当天 00:00 +08:00；认不出的返回 null（旧脚本同样跳过这一行）。
export function toMs(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return Date.parse(`${text}T00:00:00+08:00`);
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? null : ms;
}

// 每日总览的运动明细可能来自设备/APP 截图（如小米运动健康健走），没有进 CGM 事件导出。
// 当天没有 CGM 运动事件时补一条运动事件；只提取白名单展示数值，不发布运动明细原文。
const toNumOrNull = (value) => {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};
function parseSplits(raw, distanceKm) {
  if (!raw) return null;
  const parts = raw.split('/').map((part) => part.trim()).filter(Boolean);
  const splits = [];
  for (const [index, part] of parts.entries()) {
    const pace = /(\d+)'(\d+)"/.exec(part)?.[0];
    if (!pace) continue;
    const partial = index === parts.length - 1 && distanceKm !== null && distanceKm > index && distanceKm < index + 1;
    splits.push({ label: partial ? `余下 ${Number((distanceKm - index).toFixed(2))} 公里` : `第 ${index + 1} 公里`, pace, fastest: /最快/.test(part) });
  }
  return splits.length ? splits : null;
}
function parseZones(raw) {
  if (!raw) return null;
  const zones = [];
  for (const match of raw.matchAll(/([^\s、，,]+)\s+(\d{1,2}:\d{2}:\d{2})/g)) zones.push({ name: match[1], duration: match[2] });
  return zones.length ? zones : null;
}
function workoutDetail(text) {
  const read = (re, src = text) => { const match = re.exec(src); return match ? match[1].trim() : null; };
  const number = (re, src = text) => { const value = read(re, src); return value === null ? null : Number(value); };
  const cadenceClause = /(?:平均步频|步频)[^，,；;。\n]*/.exec(text)?.[0] ?? '';
  const strideClause = /(?:平均步幅|步幅)[^，,；;。\n]*/.exec(text)?.[0] ?? '';
  const distanceKm = number(/([\d.]+)\s*公里/);
  const detail = {
    distanceKm,
    avgPace: read(/平均配速\s*([\d'"]+)/),
    avgHr: number(/平均心率\s*(\d+)\s*BPM/i),
    maxHr: number(/最大心率\s*(\d+)\s*BPM/i),
    steps: number(/步数\s*(\d+)/),
    cadenceAvg: number(/平均步频\s*(\d+)/, cadenceClause),
    cadenceMax: number(/最高步频\s*(\d+)/) ?? number(/最高\s*(\d+)/, cadenceClause),
    strideAvg: number(/平均步幅\s*([\d.]+)\s*cm/i, strideClause),
    strideMax: number(/最大步幅\s*([\d.]+)\s*cm/i) ?? number(/最大\s*([\d.]+)\s*cm/i, strideClause),
    splits: parseSplits(read(/每公里配速\s*([^；;。\n]+)/), distanceKm),
    zones: parseZones(read(/心率区间\s*([^；;。\n]+)/)),
  };
  return Object.values(detail).some((value) => value !== null) ? detail : null;
}
function dailyWorkout(row, day) {
  const text = String(row['运动明细'] ?? '').trim();
  if (!text) return null;
  const stamp = /(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T]+(\d{1,2}):(\d{2})/.exec(text);
  if (!stamp) return null;
  const date = `${stamp[1]}-${pad2(Number(stamp[2]))}-${pad2(Number(stamp[3]))}`;
  if (date !== day) return null;
  const start = Date.parse(`${date}T${pad2(Number(stamp[4]))}:${stamp[5]}:00+08:00`);
  const mins = toNumOrNull(row['活动时长（分钟）']);
  const count = toNumOrNull(row['活动次数']);
  if (!Number.isFinite(start) || mins === null || mins <= 0 || (count !== null && count > 1)) return null;
  const name = /小米运动健康\s*([^\s（(：:，,；;。]{1,12}?)(?:截图|记录)/.exec(text)?.[1]
    ?? /[：:]\s*([\p{Script=Han}A-Za-z]{1,12})(?=[\s，,；;。0-9]|$)/u.exec(text)?.[1]
    ?? '运动';
  const kcalMatch = /([\d.]+)\s*kcal/i.exec(text)?.[1];
  const energy = toNumOrNull(row['活动热量（kcal）']) ?? (kcalMatch === undefined ? null : Number(kcalMatch));
  return { t: start, end: start + Math.round(mins) * MIN, name, energy: Number.isFinite(energy) ? energy : null, detail: workoutDetail(text) };
}
const wrapWorkoutDetail = (detail) => ({
  distanceKm: detail.distanceKm === null ? null : F(pyRound(detail.distanceKm, 2)),
  avgPace: detail.avgPace,
  avgHr: detail.avgHr === null ? null : I(detail.avgHr),
  maxHr: detail.maxHr === null ? null : I(detail.maxHr),
  steps: detail.steps === null ? null : I(detail.steps),
  cadenceAvg: detail.cadenceAvg === null ? null : I(detail.cadenceAvg),
  cadenceMax: detail.cadenceMax === null ? null : I(detail.cadenceMax),
  strideAvg: detail.strideAvg === null ? null : F(pyRound(detail.strideAvg, 1)),
  strideMax: detail.strideMax === null ? null : F(pyRound(detail.strideMax, 1)),
  splits: detail.splits,
  zones: detail.zones,
});

// ---------- 计算：输入原始行，输出 window.__D ----------
export function compute({ samples, events, mealRows, foodRows, dayRows, archiveRows, glylogRows, profileRows = [] }) {
  if (profileRows.length > 1) throw new Error('飞书个人档案多于一条，请核对当前档案，避免混用个人目标。');
  // 1. 血糖采样与运动事件：同一时间戳保留最后读到的
  const seen = new Map();
  for (const [t, v] of samples) seen.set(t, v);
  const S = [...seen].sort((a, b) => a[0] - b[0]);
  const evSeen = new Map();
  for (const e of events) evSeen.set(`${e.t}|${e.kind ?? ''}`, e);
  const EV = [...evSeen.values()].sort((a, b) => a.t - b.t);

  const times = S.map(([t]) => t);
  const floorIndex = (tm) => { let lo = 0, hi = times.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (times[mid] <= tm) lo = mid + 1; else hi = mid; } return lo - 1; };
  const ceilIndex = (tm) => { let lo = 0, hi = times.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (times[mid] < tm) lo = mid + 1; else hi = mid; } return lo; };
  const between = (from, to) => S.slice(ceilIndex(from), floorIndex(to) + 1);
  // 不晚于 tm 的最近一条采样，超过 pm 分钟视为没有。
  const atOrBefore = (tm, pm = 10) => { const i = floorIndex(tm); return i >= 0 && tm - times[i] <= pm * MIN ? S[i][1] : null; };
  // tm 前后 pm 分钟内的算术平均。
  const near = (tm, pm = 8) => { const c = between(tm - pm * MIN, tm + pm * MIN); return c.length ? fmean(c.map(([, v]) => v)) : null; };
  const firstMax = (pts) => pts.reduce((best, x) => (x[1] > best[1] ? x : best));
  const firstMin = (pts) => pts.reduce((best, x) => (x[1] < best[1] ? x : best));
  const sum = (values) => values.reduce((total, v) => total + v, 0);
  const knownNumber = (value) => {
    if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const total = (values, digits = 1) => {
    const known = values.filter((value) => value !== null);
    return known.length ? pyRound(sum(known), digits) : null;
  };
  const nutrientFields = { kcal: '热量（kcal）', carb: '碳水（g）', prot: '蛋白质（g）', fat: '脂肪（g）', fiber: '纤维（g）', cost: '本次成本（元）' };
  const wholeFields = { kcal: '整餐热量录入（kcal）', carb: '整餐碳水录入（g）', prot: '整餐蛋白质录入（g）', fat: '整餐脂肪录入（g）', fiber: '整餐纤维录入（g）' };
  const profile = profileRows[0] ?? {};
  const profileHeight = knownNumber(profile['身高（cm）']);
  const profileBirthYear = knownNumber(profile['出生年份']);
  const profileSexValue = Array.isArray(profile['性别']) ? profile['性别'][0] : profile['性别'];
  const profileSex = String(profileSexValue?.text ?? profileSexValue ?? '').trim();
  const overviewByDay = new Map();
  for (const row of dayRows) {
    const day = String(row['日期'] || row['日记'] || row['日'] || '').slice(0, 10);
    if (day) overviewByDay.set(day, row);
  }
  // 当天有每日总览运动记录但 CGM 事件表里没有对应运动时，补一条运动事件（无血糖采样时前后血糖留空）。
  const workoutDays = new Set(EV.filter((e) => e.end).map((e) => daykey(e.t)));
  for (const row of dayRows) {
    const day = String(row['日期'] || row['日记'] || row['日'] || '').slice(0, 10);
    if (!day || workoutDays.has(day)) continue;
    const extra = dailyWorkout(row, day);
    if (!extra) continue;
    EV.push(extra);
    workoutDays.add(day);
  }
  EV.sort((a, b) => a.t - b.t);

  // 2. 飞书餐次与明细
  const foodsByMeal = new Map();
  for (const f of foodRows) {
    for (const link of f['所属餐次'] || []) {
      if (!foodsByMeal.has(link.id)) foodsByMeal.set(link.id, []);
      foodsByMeal.get(link.id).push(f);
    }
  }
  const mealList = [];
  for (const r of mealRows) {
    const t = r['进食时间'];
    if (!t) continue;
    const t0 = toMs(t);
    // 计入日记 是飞书公式，值是字符串 '0'/'1'；'0' 是非空字符串，用 !r['计入日记'] 判断
    // 会把纯血糖模板行当成有效餐次（曾让 71 行幽灵餐次混入）。显式按 0 排除。
    const inDiary = String(r['计入日记'] ?? '').trim();
    if (t0 === null || inDiary === '' || inDiary === '0' || inDiary === 'false') continue;
    const slots = r['餐次'] || [];
    const det = foodsByMeal.get(r.record_id) || [];
    const foods = [];
    for (const f of det) {
      foods.push({ name: f['食物'] || '', qty: fOrNull(knownNumber(f['实际份量'])), unit: f['份量单位'] || '', w: fOrNull(knownNumber(f['实际重量（g）'])),
        ...Object.fromEntries(Object.entries(nutrientFields).map(([key, field]) => [key, fOrNull(knownNumber(f[field]))])) });
    }
    const nutrition = {}, partial = {};
    for (const [key, field] of Object.entries(nutrientFields)) {
      const values = det.map((food) => knownNumber(food[field]));
      const whole = knownNumber(r[wholeFields[key]]);
      nutrition[key] = key === 'cost' ? total(values, 2) : whole ?? knownNumber(r[field]) ?? total(values);
      partial[key] = nutrition[key] !== null && whole === null && values.some((value) => value === null);
    }
    mealList.push({ t: t0, d: daykey(t0), slot: slots.length ? slots[0] : '加餐',
      ...nutrition, partial, nDetail: det.length, foods });
  }
  mealList.sort((a, b) => a.t - b.t);

  const weightByDay = new Map();
  for (const r of dayRows) {
    const d = r['日期'] || r['日记'] || r['日'];
    const w = knownNumber(r['体重（kg）']);
    if (d && w !== null && w > 0) weightByDay.set(clip(d, 10), w);
  }

  // 3. 压迫低血糖（运动后迅速回落造成的）识别，这些采样不进统计
  const byday = new Map();
  for (const [t, v] of S) {
    if (!byday.has(daykey(t))) byday.set(daykey(t), []);
    byday.get(daykey(t)).push([t, v]);
  }
  const dayKeySet = new Set([...byday.keys(), ...overviewByDay.keys(), ...mealList.map((m) => m.d)]);
  dayKeySet.delete('');
  const dayKeys = [...dayKeySet].sort();
  const lowRecord = (cur) => {
    const start = cur[0][0], stop = cur[cur.length - 1][0];
    const nad = Math.min(...cur.map(([, v]) => v));
    const pre = between(start - HOUR, start);
    const hi = pre.length ? firstMax(pre) : [start, nad];
    const post = between(stop, stop + HOUR);
    const pk = post.length ? firstMax(post) : [stop, nad];
    const ft = Math.max((start - hi[0]) / MIN, 1);
    const rt = Math.max((pk[0] - stop) / MIN, 1);
    const rr = pyRound((pk[1] - nad) / (rt / 60), 1);
    return { rec: [start, stop], t0: hhmm(start), t1: hhmm(stop), d: daykey(start), nad, n: cur.length,
      dur: Math.floor((stop - start) / MIN), fall: pyRound(hi[1] - nad, 1), fr: pyRound((hi[1] - nad) / (ft / 60), 1),
      rise: pyRound(pk[1] - nad, 1), rr, art: rr >= 3.0 ? 1 : 0 };
  };
  const lowMeta = [];
  for (const d of dayKeys) {
    let cur = [];
    for (const point of byday.get(d) ?? []) {
      if (point[1] < LOW) cur.push(point);
      else if (cur.length) { lowMeta.push(lowRecord(cur)); cur = []; }
    }
    if (cur.length) lowMeta.push(lowRecord(cur));
  }
  const coarse = new Set();
  for (const e of lowMeta) {
    if (!e.art) continue;
    for (let t = e.rec[0]; t <= e.rec[1]; t += MIN) coarse.add(t);
  }
  const filt = (pts) => pts.filter(([t]) => !coarse.has(t));

  // 4. 统计
  const stat = (xs) => {
    const n = xs.length;
    if (!n) return null;
    const mg = fmean(xs), sd = pstdev(xs);
    const [mn, mx] = xs.reduce(([lo, hi], v) => [v < lo ? v : lo, v > hi ? v : hi], [Infinity, -Infinity]);
    const count = (test) => xs.reduce((total, v) => total + (test(v) ? 1 : 0), 0);
    return { n: I(n), mg: F(pyRound(mg, 2)), sd: F(pyRound(sd, 2)), cv: mg ? F(pyRound(100 * sd / mg, 1)) : null,
      tir: F(pyRound(100 * count((v) => LOW <= v && v <= HIGH) / n, 1)), tar: F(pyRound(100 * count((v) => v > HIGH) / n, 1)),
      tbr: F(pyRound(100 * count((v) => v < LOW) / n, 2)), tar2: F(pyRound(100 * count((v) => v > HIGH2) / n, 1)),
      tbr2: F(pyRound(100 * count((v) => v < 3.0) / n, 2)), gmi: F(pyRound(3.31 + 0.02392 * (mg * 18.016), 2)),
      mn: F(pyRound(mn, 1)), mx: F(pyRound(mx, 1)), swing: F(pyRound(mx - mn, 1)) };
  };
  const weightDays = [...weightByDay.keys()].sort();
  let weightIdx = 0;
  const days = [];
  let curWeight = null;
  for (const d of dayKeys) {
    const pts = byday.get(d) ?? [];
    let rec;
    if (pts.length) {
      const allx = pts.map(([, v]) => v);
      const cl = filt(pts);
      const clx = cl.length ? cl.map(([, v]) => v) : allx;
      const clt = cl.length ? cl : pts;
      rec = {
        d, ...stat(clx),
        mnAt: hhmm(firstMin(clt)[0]),
        mxAt: hhmm(firstMax(clt)[0]),
        pts: pts.map(([t, v]) => [I(mm(t)), F(pyRound(v, 1))]),
        cover: F(pyRound(100 * pts.length / (24 * 20), 1)), // 约 3 分钟一采
        sRaw: stat(allx),
      };
    } else {
      rec = {
        d, n: I(0), mg: null, sd: null, cv: null, tir: null, tar: null, tbr: null, tar2: null, tbr2: null, gmi: null, mn: null, mx: null, swing: null,
        mnAt: null, mxAt: null, pts: [], cover: F(0), sRaw: null,
      };
    }
    while (weightIdx < weightDays.length && weightDays[weightIdx] <= d) {
      curWeight = weightByDay.get(weightDays[weightIdx]);
      weightIdx += 1;
    }
    rec.weight = fOrNull(weightByDay.get(d) ?? null);
    rec.weightUsed = fOrNull(curWeight);
    const overview = overviewByDay.get(d) ?? {};
    const estimatedBmr = curWeight !== null && profileHeight > 0 && profileBirthYear !== null && (profileSex === '男' || profileSex === '女') && /^\d{4}/.test(d)
      ? pyRound(10 * curWeight + 6.25 * profileHeight - 5 * (Number(d.slice(0, 4)) - profileBirthYear) + (profileSex === '男' ? 5 : -161), 1)
      : null;
    rec.bmr = fOrNull(knownNumber(overview['基础代谢（kcal）']) ?? estimatedBmr ?? knownNumber(profile['基础代谢（kcal）']));
    rec.activityFactor = fOrNull(knownNumber(profile['活动系数']));
    rec.tdee = fOrNull(knownNumber(overview['全天总消耗（kcal）']));
    rec.complete = overview['饮食已记完整'] === true || overview['饮食已记完整'] === 'true' || overview['饮食已记完整'] === 1 || overview['饮食已记完整'] === '1';
    const ms = mealList.filter((m) => m.d === d);
    rec.partial = {};
    for (const [key, from] of Object.entries({ intake: 'kcal', cost: 'cost', carb: 'carb', prot: 'prot', fat: 'fat', fiber: 'fiber' })) {
      const values = ms.map((m) => m[from]);
      rec[key] = fOrNull(total(values, key === 'cost' ? 2 : 1));
      rec.partial[key] = rec[key] !== null && ms.some((m) => m[from] === null || m.partial[from]);
    }
    const fullIntake = knownNumber(overview['全天摄入（kcal）']);
    if (rec.complete && fullIntake !== null) { rec.intake = F(fullIntake); rec.partial.intake = false; }
    rec.mealsCount = I(ms.length);
    rec.mealsWithDetail = I(ms.filter((m) => m.nDetail > 0).length);
    rec.mealSlots = ms.map((m) => ({ slot: m.slot, time: hhmm(m.t), kcal: fOrNull(m.kcal), carb: fOrNull(m.carb), prot: fOrNull(m.prot), fat: fOrNull(m.fat), fiber: fOrNull(m.fiber), cost: fOrNull(m.cost), partial: m.partial, foods: m.foods }));
    const ex = EV.filter((e) => e.end && daykey(e.t) === d);
    rec.activityKcal = fOrNull(knownNumber(overview['活动热量（kcal）']) ?? total(ex.map((e) => knownNumber(e.energy))));
    // 以已记录餐次为口径：总消耗和已记录摄入都有数、没有缺热量的餐次就计算缺口，不要求先勾选「饮食已记完整」。
    // 飞书没有全天总消耗时，按个人档案基础代谢 × 活动系数估算（页面显示时也标「≈」），不能因为字段空着就把缺口留空。
    // 当天进行中的实时折算在页面里按当前时间计算，这里保留截至构建时的记录口径。
    const estimatedTdee = rec.tdee === null && rec.bmr !== null && rec.activityFactor !== null && rec.activityFactor.value > 0
      ? Math.round(rec.bmr.value * rec.activityFactor.value) : null;
    const burn = rec.tdee !== null ? rec.tdee.value : estimatedTdee;
    rec.deficit = burn !== null && rec.intake !== null && !rec.partial.intake
      ? F(pyRound(burn - rec.intake.value, 1)) : null;
    days.push(rec);
  }

  // 5. 餐次反应
  const uniq = mealList;
  const meals = [];
  for (const m of uniq) {
    const t0 = m.t;
    const next = uniq.find((x) => x.t > t0);
    const end = Math.min(next ? next.t : t0 + 4 * HOUR, t0 + 4 * HOUR);
    const win = between(t0, end);
    const base = atOrBefore(t0, 10);
    if (base === null || !win.length) continue;
    const pk = firstMax(win);
    const lo = firstMin(win);
    const hs = {};
    for (const k of [1, 2, 3, 4]) hs[`h${k}`] = fOrNull(atOrBefore(t0 + k * HOUR, 15));
    const rise = win.find(([, v]) => v >= base + 0.3) ?? null;
    const fall = win.find(([t, v]) => t > pk[0] && v <= base + 0.3) ?? null;
    const hold = win.filter(([, v]) => v >= pk[1] - 0.3).map(([t]) => t);
    // 局部峰：比左右都高、比餐前高出 0.5 以上，相邻两峰至少隔 20 分钟。
    const peaks = [];
    for (let j = 1; j < win.length - 1; j++) {
      const [t, v] = win[j];
      if (v > win[j - 1][1] && v > win[j + 1][1] && v - base >= 0.5) {
        if (!peaks.length || t - peaks[peaks.length - 1].at >= 20 * MIN) peaks.push({ at: t, t: hhmm(t), v: pyRound(v, 1), min: Math.floor((t - t0) / MIN) });
      }
    }
    const shape = peaks.length <= 1 ? '单峰' : (peaks.length === 2 ? '双峰' : `多峰 ×${peaks.length}`);
    meals.push({ d: m.d, t: hhmm(t0), slot: m.slot, base: F(pyRound(base, 1)), peak: F(pyRound(pk[1], 1)), peakAt: hhmm(pk[0]), mnAt: hhmm(lo[0]),
      amp: F(pyRound(pk[1] - base, 2)), lag: I(Math.floor((pk[0] - t0) / MIN)),
      riseAt: rise ? hhmm(rise[0]) : null, riseLag: rise ? I(Math.floor((rise[0] - t0) / MIN)) : null,
      fallAt: fall ? hhmm(fall[0]) : null, fallLag: fall ? I(Math.floor((fall[0] - t0) / MIN)) : null,
      highDur: I(win.filter(([, v]) => v > HIGH).length * 3),
      peakHold: I(hold.length ? Math.floor((Math.max(...hold) - Math.min(...hold)) / MIN) : 0),
      swing: F(pyRound(Math.max(...win.map(([, v]) => v)) - Math.min(...win.map(([, v]) => v)), 1)),
      shape, nPeaks: I(peaks.length), peaks: peaks.map((peak) => ({ t: peak.t, v: F(peak.v), min: I(peak.min) })), ...hs });
  }

  // 6. 运动
  const exs = [];
  for (const e of EV) {
    if (!e.end) continue;
    const a = near(e.t, 6), z = near(e.end, 6);
    const energy = knownNumber(e.energy);
    const after30 = near(e.end + 30 * MIN, 10), after60 = near(e.end + 60 * MIN, 10);
    const item = { d: daykey(e.t), t0: hhmm(e.t), t1: hhmm(e.end), mins: I(Math.floor((e.end - e.t) / MIN)), name: e.name || '运动',
      // 热量是纯数字才记，文字描述（「约 200」）留空。
      kcal: energy === null ? null : I(trunc(energy)),
      pre: a !== null ? F(pyRound(a, 2)) : null, end: z !== null ? F(pyRound(z, 2)) : null,
      drop: a !== null && z !== null ? F(pyRound(a - z, 2)) : null,
      r30: z !== null && after30 !== null ? F(pyRound(after30 - z, 2)) : null,
      r60: z !== null && after60 !== null ? F(pyRound(after60 - z, 2)) : null,
      pts: between(e.t - 40 * MIN, e.t + 180 * MIN).map(([t, v]) => [I(Math.floor((t - e.t) / MIN)), F(pyRound(v, 1))]) };
    if (e.detail) item.detail = wrapWorkoutDetail(e.detail);
    exs.push(item);
  }

  // 7. 八点血糖 / 周月 / AGP
  const eight = [];
  for (const d of dayKeys) {
    const midnight = Date.parse(`${d}T00:00:00+08:00`);
    const x22 = (byday.get(d) ?? []).filter(([t]) => hourOf(t) >= 22 && hourOf(t) < 23).map(([, v]) => v);
    const e = { 凌晨: fOrNull(atOrBefore(midnight + 3 * HOUR, 30)) };
    e['睡前'] = x22.length ? F(pyRound(fmean(x22), 1)) : null;
    for (const [slot, before, after] of [['早餐', '早餐前', '早餐后2h'], ['午餐', '午餐前', '午餐后2h'], ['晚餐', '晚餐前', '晚餐后2h']]) {
      const first = uniq.find((m) => m.slot === slot && m.d === d);
      e[before] = fOrNull(first ? atOrBefore(first.t, 30) : null);
      e[after] = fOrNull(first ? atOrBefore(first.t + 2 * HOUR, 30) : null);
    }
    eight.push({ d, ...e });
  }

  const cleanPts = S.filter(([t]) => !coarse.has(t));
  const rawPts = S;
  const dayCount = (pts) => new Set(pts.map(([t]) => daykey(t))).size;
  const agg = (pts) => {
    const st = stat(pts.map(([, v]) => v));
    if (st) {
      st.days = I(dayCount(pts));
      st.cover = F(pyRound(100 * st.n.value / (st.days.value * 24 * 20), 1));
    }
    return st;
  };
  const wkC = new Map(), wkR = new Map(), moC = new Map(), moR = new Map();
  const push = (map, key, item) => { if (!map.has(key)) map.set(key, []); map.get(key).push(item); };
  for (const [t, v] of cleanPts) { push(wkC, isoWeekKey(t), [t, v]); push(moC, daykey(t).slice(0, 7), [t, v]); }
  for (const [t, v] of rawPts) { push(wkR, isoWeekKey(t), [t, v]); push(moR, daykey(t).slice(0, 7), [t, v]); }
  const periods = (clean, raw) => [...clean.keys()].sort().map((key) => {
    const a = agg(clean.get(key)), r = agg(raw.get(key));
    if (a) { a.k = key; a.sRaw = r; }
    return a;
  }).filter(Boolean);
  const weeks = periods(wkC, wkR), months = periods(moC, moR);
  const overall = agg(cleanPts), overallRaw = agg(rawPts);

  const quantile = (xs, p) => pyRound(xs[Math.min(xs.length - 1, trunc(p * (xs.length - 1)))], 2);
  const levelOf = (iqr) => (iqr < 1.0 ? 'stable' : (iqr <= 1.5 ? 'mid' : 'wide'));
  const agpBuild = (pts, step = 15) => {
    const buckets = new Map();
    for (const [t, v] of pts) push(buckets, Math.floor(minuteOfDay(t) / step) * step, v);
    const out = [];
    for (let slot = 0; slot < 1440; slot += step) {
      const xs = buckets.get(slot);
      if (!xs) continue;
      xs.sort((a, b) => a - b);
      const iqr = pyRound(quantile(xs, 0.75) - quantile(xs, 0.25), 2);
      out.push({ t: I(slot), p5: F(quantile(xs, 0.05)), p25: F(quantile(xs, 0.25)), p50: F(quantile(xs, 0.5)), p75: F(quantile(xs, 0.75)),
        p95: F(quantile(xs, 0.95)), iqr: F(iqr), level: levelOf(iqr), n: I(xs.length) });
    }
    return out;
  };

  const last = S.length ? S[S.length - 1][0] : null;
  const window = (daysBack) => { if (last === null) return []; const from = last - daysBack * DAY; return cleanPts.filter(([t]) => t >= from); };
  const hoursOf = (pts) => {
    const hours = new Map();
    for (const [t, v] of pts) push(hours, hourOf(t), v);
    const out = [];
    for (let h = 0; h < 24; h++) {
      const xs = hours.get(h);
      if (!xs) continue;
      xs.sort((a, b) => a - b);
      const iqr = pyRound(quantile(xs, 0.75) - quantile(xs, 0.25), 2);
      out.push({ h: I(h), med: F(quantile(xs, 0.5)), iqr: F(iqr), p5: F(quantile(xs, 0.05)), p95: F(quantile(xs, 0.95)), level: levelOf(iqr) });
    }
    return out;
  };
  const hourSummary = (hours) => {
    if (!hours.length) return { worstHour: null, worstIqr: null, bestHour: null, bestIqr: null, wideHours: [], stableHours: [], worstBand: [null, null], bestBand: [null, null] };
    const worst = hours.reduce((a, x) => (x.iqr.value > a.iqr.value ? x : a));
    const best = hours.reduce((a, x) => (x.iqr.value < a.iqr.value ? x : a));
    return { worstHour: worst.h, worstIqr: worst.iqr, bestHour: best.h, bestIqr: best.iqr,
      wideHours: hours.filter((x) => x.level === 'wide').map((x) => x.h), stableHours: hours.filter((x) => x.level === 'stable').map((x) => x.h),
      worstBand: [worst.p5, worst.p95], bestBand: [best.p5, best.p95] };
  };
  const winMeta = (daysBack, hours) => ({ fromDay: last === null ? null : daykey(last - daysBack * DAY), toDay: last === null ? null : daykey(last), days: I(dayCount(window(daysBack))), ...hourSummary(hours) });
  const h7 = hoursOf(window(7));
  const agp7 = { agp: agpBuild(window(7)), agpHours: h7, days: I(7), agpSummary: winMeta(7, h7) };
  const h14 = hoursOf(window(14));
  const agp14 = { agp: agpBuild(window(14)), agpHours: h14, days: I(14), agpSummary: winMeta(14, h14) };
  const agpHours = hoursOf(cleanPts);
  const agpAll = { agp: agpBuild(cleanPts), agpHours, days: I(dayCount(cleanPts)),
    agpSummary: { fromDay: S.length ? daykey(S[0][0]) : null, toDay: last === null ? null : daykey(last), days: I(dayCount(cleanPts)), ...hourSummary(agpHours) } };
  const agpSummary = hourSummary(agpHours);

  // 8. 派生面板
  const reacted = meals.filter((m) => m.amp.value !== null);
  const mealAmp = [];
  for (const slot of ['早餐', '午餐', '晚餐', '加餐']) {
    const g = reacted.filter((x) => x.slot === slot);
    if (g.length) mealAmp.push({ k: slot, n: I(g.length), amp: med(g.map((x) => x.amp.value)), lag: medInts(g.map((x) => x.lag.value)) });
  }
  const hb = new Map();
  for (const x of reacted) push(hb, Math.floor(Number(x.t.slice(0, 2)) / 3), x.amp.value);
  const hourAmp = [...hb.keys()].sort((a, b) => a - b).map((k) => ({ k: `${pad2(k * 3)}–${pad2(k * 3 + 3)} 点`, n: I(hb.get(k).length), amp: med(hb.get(k)) }));
  const dropped = exs.filter((e) => e.drop !== null);
  const glance = [];
  for (const x of days) {
    // 餐前 + 餐后 1/2/3/4 小时（按餐次分组，供「血糖一览」用）
    const row = { d: x.d, dawn: null, sleep: null, meals: {} };
    for (const e of eight) {
      if (e.d === x.d) { row.dawn = e['凌晨']; row.sleep = e['睡前']; break; }
    }
    for (const m of meals) {
      if (m.d !== x.d) continue;
      row.meals[m.slot] = { t: m.t, pre: m.base, h1: m.h1, h2: m.h2, h3: m.h3, h4: m.h4, peak: m.peak, amp: m.amp, mx: m.peak,
        mn: m.peak.value !== null && m.swing.value !== null ? F(pyRound(m.peak.value - m.swing.value, 1)) : null,
        mxAt: m.peakAt, mnAt: m.mnAt };
    }
    glance.push(row);
  }

  // 食物升糖档案（飞书表，按食物名聚合）；升糖记录（逐次观测）
  const gly = new Map();
  for (const r of archiveRows) {
    const name = r['食物名称'];
    if (!name) continue;
    const lag = knownNumber(r['平均起峰（分钟）']);
    gly.set(name, { n: I(trunc(num(r['观察次数']))), mn: fOrNull(knownNumber(r['幅度下限（mmol/L）'])), mx: fOrNull(knownNumber(r['幅度上限（mmol/L）'])),
      med: fOrNull(knownNumber(r['幅度中位数（mmol/L）'])), s: I(trunc(num(r['单一食物次数']))), lag: lag === null ? null : I(trunc(lag)) });
  }
  const optional = (v, digits) => (v == null || v === '' ? null : F(pyRound(num(v), digits)));
  const glyLog = new Map();
  for (const r of glylogRows) {
    const name = String(r['食物名称'] || '').trim();
    if (!name) continue;
    const lag = r['起峰时间（分钟）'];
    if (!glyLog.has(name)) glyLog.set(name, []);
    glyLog.get(name).push({ d: clip(r['记录日期'], 10), slot: firstOf(r['餐次']),
      amp: optional(r['升糖幅度（mmol/L）'], 2), base: optional(r['起始血糖（mmol/L）'], 2), peak: optional(r['峰值血糖（mmol/L）'], 2),
      lag: lag == null || lag === '' ? null : I(trunc(num(lag))),
      qty: String(r['实测份量'] || '').trim() || null, cond: firstOf(r['观察条件']) || null, others: clip(String(r['本餐其他食物'] || '').trim(), 60) || null });
  }
  for (const list of glyLog.values()) list.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));

  const latestWeight = weightDays.length ? weightByDay.get(weightDays[weightDays.length - 1]) : null;
  const startWeight = knownNumber(profile['起始体重（kg）']);
  const goalWeight = knownNumber(profile['目标体重（kg）']);
  const lost = startWeight !== null && latestWeight !== null ? pyRound(startWeight - latestWeight, 2) : null;
  const wt = { start: fOrNull(startWeight), goal: fOrNull(goalWeight), now: fOrNull(latestWeight), lost: fOrNull(lost), pct: fOrNull(lost !== null && startWeight > 0 ? pyRound(lost / startWeight * 100, 1) : null),
    pts: weightDays.map((d) => [d, F(weightByDay.get(d))]), n: I(weightDays.length) };
  // 旧脚本按真值判断「这天有没有运动 / 体重」：activityKcal 为 0.0 的日子不算有运动。
  const cov = { total: I(days.length), bg: I(days.filter((x) => x.pts.length).length), meal: I(days.filter((x) => x.mealsWithDetail.value > 0).length),
    w: I(days.filter((x) => x.weight && x.weight.value).length), ex: I(days.filter((x) => x.activityKcal && x.activityKcal.value).length),
    days: days.map((x) => ({ d: x.d, bg: x.pts.length > 0, meal: x.mealsWithDetail, w: Boolean(x.weight && x.weight.value), ex: Boolean(x.activityKcal && x.activityKcal.value) })) };

  const below = S.filter(([, v]) => v < LOW).length;
  const artSamples = lowMeta.filter((e) => e.art).reduce((total, e) => total + e.n, 0);
  // tbrClean 以排除压迫伪低后的有效采样数 cleanPts.length 为分母。
  const lowStat = { total: I(S.length), below: I(below), below30: I(S.filter(([, v]) => v < 3.0).length),
    artSamples: I(artSamples), artEvents: I(lowMeta.filter((e) => e.art).length),
    realEvents: I(lowMeta.filter((e) => !e.art).length),
    tbrRaw: S.length ? F(pyRound(100 * below / S.length, 2)) : F(0),
    tbrClean: cleanPts.length ? F(pyRound(100 * (below - artSamples) / cleanPts.length, 2)) : F(0),
    worst: S.length ? F(S.reduce((low, [, v]) => (v < low ? v : low), Infinity)) : null };
  const lowEv = lowMeta.map((e) => ({ d: e.d, t0: e.t0, t1: e.t1, nad: F(e.nad), n: I(e.n), dur: I(e.dur), fall: F(e.fall), fr: F(e.fr), rise: F(e.rise), rr: F(e.rr), art: I(e.art) }));

  // 9. 组装（键顺序与旧版一致）
  return {
    days, meals, ex: exs, weeks, months, eight, overall, overallRaw,
    agp7, agp14, agp: { agp: agpAll.agp, days: agpAll.days }, agpAll, agpHours, agpSummary,
    meta: {
      first: S.length ? daykey(S[0][0]) : (dayKeys[0] ?? null),
      last: last !== null ? daykey(last) : (dayKeys[dayKeys.length - 1] ?? null),
      samples: I(S.length), meals: I(meals.length), ex: I(exs.length),
    },
    gly, glyLog, glance, wt, cov,
    find: { mealAmp, hourAmp, ex: { n: I(dropped.length), drop: med(dropped.map((e) => e.drop.value)), r30: med(dropped.filter((e) => e.r30 !== null).map((e) => e.r30.value)) },
      singleFoods: I([...gly.values()].filter((v) => v.s.value > 0).length), glyRows: I(gly.size), glyObs: I([...gly.values()].reduce((total, v) => total + v.n.value, 0)) },
    lowEv, lowStat, lowFilter: { excludedSamples: lowStat.artSamples, events: lowStat.artEvents, threshold: F(3.0), totalSamples: lowStat.total },
  };
}

// ---------- 页面 ----------
export function extractJsonObject(text, startIndex) {
  if (text[startIndex] !== '{') throw new Error('JSON 对象必须以 { 开头。');
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startIndex; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return { json: text.slice(startIndex, i + 1), end: i + 1 };
    }
  }
  throw new Error('JSON 对象未闭合。');
}

export function escapeScriptJson(json) {
  return json
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

const DATA_PREFIX = /window\.__D\s*=\s*\{/;
function locateData(html, label) {
  const match = DATA_PREFIX.exec(html);
  if (!match) throw new Error(`${label}里找不到 window.__D = {…};。`);
  const start = match.index + match[0].length - 1;
  const { json, end } = extractJsonObject(html, start);
  if (!/^\s*;/.test(html.slice(end))) throw new Error(`${label}里找不到 window.__D = {…};。`);
  return { start, end, json };
}
export function extractData(html) {
  return locateData(html, '页面').json;
}
export function render(template, data) {
  const { start, end } = locateData(template, '模板');
  return template.slice(0, start) + escapeScriptJson(pyDumps(data)) + template.slice(end);
}

export async function buildPage(template, data, extra) {
  const [theme, core, ...parts] = await Promise.all(
    ['theme', 'core', 'references', 'food', 'body', 'insights', 'overview', 'home'].map((name) => readFile(join(here, `${name}.html`), 'utf8')),
  );
  const payload = escapeScriptJson(JSON.stringify(extra));
  const rendered = render(template, data);

  const themeMarker = '<!-- SJ:THEME -->';
  const themeMarkerIdx = rendered.indexOf(themeMarker);
  let out;
  if (themeMarkerIdx >= 0) {
    out = rendered.slice(0, themeMarkerIdx) + `${theme}\n${core}` + rendered.slice(themeMarkerIdx + themeMarker.length);
  } else {
    const headCloseIdx = rendered.lastIndexOf('</head>');
    if (headCloseIdx < 0) throw new Error('模板中缺少 </head>，不能装入显示主题。');
    out = rendered.slice(0, headCloseIdx) + `${theme}\n${core}\n` + rendered.slice(headCloseIdx);
  }

  const modulesBlock = `<script>window.SJ=${payload};</script>\n${parts.join('\n')}`;
  const modulesMarker = '<!-- SJ:MODULES -->';
  const modulesMarkerIdx = out.indexOf(modulesMarker);
  if (modulesMarkerIdx >= 0) {
    out = out.slice(0, modulesMarkerIdx) + modulesBlock + out.slice(modulesMarkerIdx + modulesMarker.length);
  } else {
    const bodyCloseIdx = out.lastIndexOf('</body>');
    if (bodyCloseIdx < 0) throw new Error('模板中缺少 </body>，不能装入健康视图。');
    out = out.slice(0, bodyCloseIdx) + modulesBlock + '\n' + out.slice(bodyCloseIdx);
  }
  return out;
}

// ---------- 命令行 ----------
const show = (v) => (v === null || v === undefined ? 'None' : pyFloatRepr(v));

async function main(argv) {
  const options = { template: join(here, 'template.html'), out: join(here, 'dist', 'index.html'), compare: null };
  const names = { '--template': 'template', '--out': 'out', '--compare': 'compare' };
  const args = [...argv];
  while (args.length) {
    const arg = args.shift();
    if (arg === '-h' || arg === '--help') { console.log(USAGE); return 0; }
    if (!names[arg]) throw new Error(`不认识的参数：${arg}\n${USAGE}`);
    if (!args.length) throw new Error(`${arg} 后面要跟一个值。\n${USAGE}`);
    options[names[arg]] = resolve(args.shift());
  }

  const input = await loadFeishuSource({ log: console.log });
  console.log(`飞书：餐次 ${input.mealRows.length}  明细 ${input.foodRows.length}  每日总览 ${input.dayRows.length}  升糖档案 ${input.archiveRows.length}  升糖记录 ${input.glylogRows.length}`);

  const D = compute(input);
  const html = await buildPage(await readFile(options.template, 'utf8'), D, summary(input));
  await mkdir(dirname(options.out), { recursive: true });
  await writeFile(options.out, html, 'utf8');
  const pretty = (file) => relative(process.cwd(), file) || file;
  console.log(`\n写出 ${pretty(options.out)}  ${(Buffer.byteLength(html) / 1048576).toFixed(2)} MB`);
  console.log(`日期 ${D.meta.first} → ${D.meta.last}  采样 ${D.meta.samples.value}  餐次 ${D.meta.meals.value}  运动 ${D.meta.ex.value}`);
  console.log(`整体 TIR ${show(D.overall?.tir?.value)}%  TBR(排除) ${show(D.overall?.tbr?.value)}%  TBR(原始) ${show(D.overallRaw?.tbr?.value)}%`);
  console.log(`体重 ${D.wt.pts.map(([d, w]) => `['${d}', ${show(w.value)}]`).join(', ')}  覆盖 血糖${D.cov.bg.value} 饮食${D.cov.meal.value} 体重${D.cov.w.value} 运动${D.cov.ex.value} / ${D.cov.total.value}`);
  console.log('近期每日：');
  for (const x of D.days.slice(-4)) {
    console.log(`  ${x.d} TIR ${show(x.tir?.value)}% 峰值 ${show(x.mx?.value)}@${x.mxAt ?? '-'} 摄入 ${show(x.intake?.value)} 成本 ${show(x.cost?.value)} 运动 ${show(x.activityKcal?.value ?? null)}`);
  }

  if (options.compare) {
    const reference = extractData(await readFile(options.compare, 'utf8'));
    const mine = extractData(html);
    if (reference === mine) console.log(`\nwindow.__D 与 ${pretty(options.compare)} 逐字节一致（${Buffer.byteLength(mine)} 字节）`);
    else {
      let at = 0;
      while (at < mine.length && mine[at] === reference[at]) at++;
      console.error(`\nwindow.__D 与 ${pretty(options.compare)} 不一致：从第 ${at} 个字符起不同（本次 ${Buffer.byteLength(mine)} 字节，参照 ${Buffer.byteLength(reference)} 字节）`);
      console.error(`  本次：${mine.slice(Math.max(0, at - 80), at + 120)}\n  参照：${reference.slice(Math.max(0, at - 80), at + 120)}`);
      return 2;
    }
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => { console.error(`错误：${error.message}`); process.exitCode = 1; });
}
