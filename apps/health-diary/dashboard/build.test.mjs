import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { F, I, compute, escapeScriptJson, extractData, extractJsonObject, fmean, isoWeekKey, num, pstdev, pyDumps, pyFloatRepr, pyRound, render } from './build.mjs';

const at = (date, time) => Date.parse(`${date}T${time}:00+08:00`);

// 数字口径必须与 Python 版逐字节一致：旧看板由 build_dash_v2.py 生成，dist/index.html 要能和它逐字节比对。
test('rounds like Python round(): exact binary value, ties to even, floats stay floats', () => {
  assert.equal(pyFloatRepr(pyRound(0.125, 2)), '0.12');
  assert.equal(pyFloatRepr(pyRound(0.375, 2)), '0.38');
  assert.equal(pyFloatRepr(pyRound(2.675, 2)), '2.67');
  assert.equal(pyFloatRepr(pyRound(13.103, 0)), '13.0');
  // 负数舍到零要留负号，与 Python 的 -0.0 一致。
  assert.ok(Object.is(pyRound(-0.001, 2), -0));
  assert.equal(pyFloatRepr(pyRound(-0.001, 2)), '-0.0');
  // 商超过 2^53 时要先正确舍入再缩小，不能先 Number()。
  assert.equal(pyRound(894963741719240.25, 2), 894963741719240.25);
  assert.equal(pyFloatRepr(pyRound(1000010967720305.125, 1)), '1000010967720305.1');
  assert.equal(pyFloatRepr(pyRound(1e16, 2)), '1e+16');
});

test('prints floats like Python repr(): integral floats get .0, exponent past 1e16 and below 1e-4', () => {
  assert.equal(pyFloatRepr(5), '5.0');
  assert.equal(pyFloatRepr(5.25), '5.25');
  assert.equal(pyFloatRepr(0.1), '0.1');
  assert.equal(pyFloatRepr(-0), '-0.0');
  assert.equal(pyFloatRepr(NaN), 'NaN');
  assert.equal(pyFloatRepr(1e15), '1000000000000000.0');
  assert.equal(pyFloatRepr(1e16), '1e+16');
  assert.equal(pyFloatRepr(2.793172599185804e16), '2.793172599185804e+16');
  assert.equal(pyFloatRepr(0.0001), '0.0001');
  assert.equal(pyFloatRepr(1e-5), '1e-05');
});

test('serializes like json.dumps(ensure_ascii=False, separators=(",", ":")) with int/float tags and insertion order', () => {
  assert.equal(pyDumps({ b: I(1), a: F(2), c: new Map([['10', I(3)], ['x', null]]), d: 'q"\\\n\t' }),
    '{"b":1,"a":2.0,"c":{"10":3,"x":null},"d":"q\\"\\\\\\n\\t\\u0001"}');
  // 裸数字分不清 50 和 50.0；整数样式的键会被 JS 排到最前，只能放在 Map 里。
  assert.throws(() => pyDumps({ a: 1 }), /裸数字 1/);
  assert.throws(() => pyDumps({ 10: I(1) }), /Map/);
});

test('matches statistics.fmean and statistics.pstdev bit for bit', () => {
  assert.equal(pyFloatRepr(fmean([3.5, 4.0, 5.25])), '4.25');
  // 逐项相加会先丢掉 1 再减回 0；fsum 精确求和后是 1/3。
  assert.equal(pyFloatRepr(fmean([1e50, 1, -1e50])), '0.3333333333333333');
  assert.equal(pyFloatRepr(pstdev([1.5, 2.5, 2.5, 2.75, 3.25, 4.75])), '0.986893273527251');
  assert.equal(pyFloatRepr(pstdev([7.3])), '0.0');
  assert.equal(pyFloatRepr(pstdev([5.1, 5.1, 5.1])), '0.0');
  // 含 0 采样（12-24 采集器脱落读到 0）：0 不能让公共指数拉到 2^-1074 把 Number(BigInt) 溢出成 Infinity。
  assert.equal(pyFloatRepr(fmean([0, 6.8, 6.9])), '4.566666666666666');
  assert.equal(pyFloatRepr(pstdev([0, 6.8, 6.9])), '3.2293790252754304');
  assert.equal(pyFloatRepr(fmean([0, 0])), '0.0');
  assert.equal(pyFloatRepr(pstdev([0, 0])), '0.0');
});

test('keys ISO weeks by Shanghai calendar date with week 1 holding the first Thursday', () => {
  assert.equal(isoWeekKey(at('2026-01-01', '00:00')), '2026-W01');
  assert.equal(isoWeekKey(at('2026-12-31', '23:30')), '2026-W53');
  assert.equal(isoWeekKey(at('2027-01-01', '12:00')), '2026-W53');
  assert.equal(isoWeekKey(at('2027-01-04', '00:30')), '2027-W01');
  assert.equal(isoWeekKey(at('2024-12-30', '08:00')), '2025-W01');
  assert.equal(isoWeekKey(at('2021-01-01', '08:00')), '2020-W53');
});

test('reads Feishu cell values the way float() does, falling back to 0 for blanks and prose', () => {
  assert.equal(num(' 12.5 '), 12.5);
  assert.equal(num('1e3'), 1000);
  assert.equal(num(''), 0);
  assert.equal(num('约200'), 0);
  assert.equal(num(null), 0);
  assert.equal(num(['306']), 0);
  assert.equal(num(true), 1);
});

test('replaces only the first window.__D assignment and can read the data back', () => {
  const template = '<script>window.__D = {};</script>\n<p>window.__D = {x};</p>';
  const html = render(template, { days: [I(1)], tir: F(100) });
  assert.equal(html, '<script>window.__D = {"days":[1],"tir":100.0};</script>\n<p>window.__D = {x};</p>');
  assert.equal(extractData(html), '{"days":[1],"tir":100.0}');
});

// 金标准源自合成输入 parity-input.json，覆盖多峰、人工/真实低血糖、没有餐次的日子、整数与浮点两种中位数 lag 等分支。
// 后续同步修订说明：修复了多日聚合 cover 未除以天数、lowEv 缺 d 字段、agp.days 硬编码 14、lowStat.tbrClean 分母未对齐
// cleanPts.length、以及无血糖采样日（2026-11-20 仅称重）被丢弃且未向 2026-11-29 继承 weightUsed 的算法缺陷后更新金标准。
test('computes the same window.__D as the Python dashboard script, byte for byte', async () => {
  const input = JSON.parse(await readFile(new URL('./testdata/parity-input.json', import.meta.url), 'utf8'));
  // 金标准末尾带一个换行；Windows 上 core.autocrlf 会把它变成 CRLF，读出来去掉。
  const golden = (await readFile(new URL('./testdata/parity-golden.txt', import.meta.url), 'utf8')).replace(/\r?\n$/, '');
  assert.equal(pyDumps(compute(input)), golden);
  const html = render(await readFile(new URL('./template.html', import.meta.url), 'utf8'), compute(input));
  assert.equal(extractData(html), golden);
  assert.ok(!html.includes('window.__D = {};'));
});

// 计入日记 是飞书公式，值是字符串 '0'/'1'。'0' 是非空字符串，用 !r['计入日记'] 判断会把
// 纯血糖模板行当成有效餐次（曾让 71 行幽灵餐次混进看板）。
test("skips pure-glucose template meals whose 计入日记 is the string '0'", () => {
  const iso = (d, t) => `${d}T${t}:00.000+08:00`;
  const row = (id, time, diary, kcal) => ({
    record_id: id, 进食时间: iso('2026-12-05', time), 餐次: ['早餐'],
    计入日记: diary, '热量（kcal）': kcal, '碳水（g）': 0, '蛋白质（g）': 0, '脂肪（g）': 0, '纤维（g）': 0,
  });
  const base = {
    samples: [[Date.parse('2026-12-05T00:00:00+08:00'), 6.0], [Date.parse('2026-12-05T20:00:00+08:00'), 6.5]],
    events: [], foodRows: [], dayRows: [], archiveRows: [], glylogRows: [],
  };
  const kept = compute({ ...base, mealRows: [row('a', '09:38', '1', 400)] });
  const mixed = compute({ ...base, mealRows: [row('a', '09:38', '1', 400), row('b', '10:00', '0', 0)] });
  const day = (D) => D.days.find((d) => d.d === '2026-12-05');
  // compute 的数值是 PyNum 包装（为了和 Python 逐字节一致），比较要取 .value。
  const v = (x) => (x != null && typeof x === 'object' && 'value' in x ? x.value : x);
  assert.equal(v(day(kept).mealsCount), 1);
  // '0' 的纯血糖模板行必须被排除，不能变成第二顿。
  assert.equal(v(day(mixed).mealsCount), 1);
  assert.equal(v(day(mixed).intake), v(day(kept).intake));
});

test('每日总览里没有 CGM 运动事件的运动明细补进运动列表，血糖前后留空', () => {
  const t = Date.parse('2025-05-15T08:00:00+08:00');
  const row = { 日期: '2025-05-15T00:00:00+08:00', 日记: '2025-05-15', '活动时长（分钟）': 30, '活动热量（kcal）': 180, 活动次数: 1, 步数: 4200,
    '运动明细': '示例运动截图（2025-05-15 11:40）：健走 2.50 公里，时长 30 分钟，活动热量 180 kcal，平均配速 9\'22"/公里，平均心率 118 BPM、最大心率 140 BPM，步数 4200；每公里配速 9\'10" / 9\'40"（最快）/ 10\'20"；平均步频 150、最高 162，平均步幅 95 cm、最大 120 cm；心率区间 热身 00:05:00、燃脂 00:25:00。' };
  const base = { samples: [[t, 6.0], [t + 60_000, 6.2]], events: [], mealRows: [], foodRows: [], dayRows: [row], archiveRows: [], glylogRows: [] };
  const d = JSON.parse(pyDumps(compute(base)));
  assert.equal(d.ex.length, 1);
  assert.equal(d.ex[0].d, '2025-05-15');
  assert.deepEqual([d.ex[0].t0, d.ex[0].t1, d.ex[0].mins, d.ex[0].name, d.ex[0].kcal], ['11:40', '12:10', 30, '健走', 180]);
  assert.deepEqual([d.ex[0].pre, d.ex[0].end, d.ex[0].drop, d.ex[0].r30, d.ex[0].r60, d.ex[0].pts.length], [null, null, null, null, null, 0]);
  assert.deepEqual(d.ex[0].detail, {
    distanceKm: 2.5, avgPace: '9\'22"', avgHr: 118, maxHr: 140, steps: 4200, cadenceAvg: 150, cadenceMax: 162, strideAvg: 95, strideMax: 120,
    splits: [{ label: '第 1 公里', pace: '9\'10"', fastest: false }, { label: '第 2 公里', pace: '9\'40"', fastest: true }, { label: '余下 0.5 公里', pace: '10\'20"', fastest: false }],
    zones: [{ name: '热身', duration: '00:05:00' }, { name: '燃脂', duration: '00:25:00' }],
  });
  // 当天已经有 CGM 运动事件时不重复补。
  const withEvent = JSON.parse(pyDumps(compute({ ...base, events: [{ t, end: t + 60_000, name: '快走', energy: 60 }] })));
  assert.equal(withEvent.ex.length, 1);
  assert.equal(withEvent.ex[0].name, '快走');
});

test('extractJsonObject / render / extractData safely handle embedded }; and script-breaking characters', () => {
  const raw = 'window.__D = {"a":"x};y","b":"a\\"b};c","nested":{"k":"</script>\u2028\u2029"}};';
  const start = raw.indexOf('{');
  const { json } = extractJsonObject(raw, start);
  assert.equal(JSON.parse(json).a, 'x};y');
  assert.equal(JSON.parse(json).b, 'a\"b};c');

  const tpl = '<script>window.__D = {};</script>';
  const payload = { text: 'a};b</script><tag>\u2028\u2029', n: I(1) };
  const html = render(tpl, payload);
  assert.ok(!html.includes('</script><tag>'));
  assert.ok(!html.includes('\u2028'));
  assert.ok(!html.includes('\u2029'));
  assert.equal(escapeScriptJson('<a\u2028\u2029>'), '\\u003ca\\u2028\\u2029\\u003e');
  assert.deepEqual(JSON.parse(extractData(html)), { text: 'a};b</script><tag>\u2028\u2029', n: 1 });
});

test('keeps non-glucose days, inherits earlier weight, guards empty samples, and rejects duplicate profiles', () => {
  const t = Date.parse('2025-05-16T08:00:00+08:00');
  const d = JSON.parse(pyDumps(compute({
    samples: [[t, 6.2]],
    events: [],
    mealRows: [{ record_id: 'm1', 进食时间: '2025-05-15T12:00:00+08:00', 餐次: ['午餐'], 计入日记: '1', '热量（kcal）': 600 }],
    foodRows: [],
    dayRows: [
      { 日期: '2025-05-10', '体重（kg）': 72 },
      { 日期: '2025-05-15', '全天总消耗（kcal）': 2000 },
    ],
    archiveRows: [],
    glylogRows: [],
    profileRows: [{ '身高（cm）': 170, '性别': ['男'], '出生年份': 1990, '活动系数': 1.4 }],
  })));
  assert.deepEqual(d.days.map((x) => x.d), ['2025-05-10', '2025-05-15', '2025-05-16']);
  const noBg = d.days[1];
  assert.equal(noBg.n, 0);
  assert.deepEqual(noBg.pts, []);
  assert.equal(noBg.cover, 0);
  assert.equal(noBg.mg, null);
  assert.equal(noBg.sRaw, null);
  assert.equal(noBg.weightUsed, 72);
  assert.equal(noBg.intake, 600);
  assert.equal(noBg.deficit, 1400);

  // 极端无任何血糖采样时不崩溃。
  const empty = JSON.parse(pyDumps(compute({
    samples: [], events: [], mealRows: [], foodRows: [],
    dayRows: [{ 日期: '2025-05-15', '体重（kg）': 70 }],
    archiveRows: [], glylogRows: [], profileRows: [],
  })));
  assert.equal(empty.days.length, 1);
  assert.equal(empty.overall, null);
  assert.equal(empty.lowStat.worst, null);
  assert.equal(empty.meta.first, '2025-05-15');

  // 多条个人档案抛错。
  assert.throws(() => compute({
    samples: [], events: [], mealRows: [], foodRows: [], dayRows: [], archiveRows: [], glylogRows: [],
    profileRows: [{}, {}],
  }), /个人档案多于一条/);
});

test('workoutDetail does not capture max HR as cadenceMax, dailyWorkout fallback ignores long prose, and 0 glucose is preserved', () => {
  const t = Date.parse('2025-05-15T08:00:00+08:00');
  const row = {
    日期: '2025-05-15', '活动时长（分钟）': 20, '活动热量（kcal）': 100, 活动次数: 1,
    '运动明细': '运动记录（2025-05-15 08:00）：这是一段很长很长超过十二个字的非运动名称备注说明，平均心率 120 BPM、最高 155 BPM；步数 2000。',
  };
  const d = JSON.parse(pyDumps(compute({
    samples: [[t, 0], [t + 20 * 60_000, 0]],
    events: [], mealRows: [], foodRows: [], dayRows: [row], archiveRows: [], glylogRows: [],
  })));
  assert.equal(d.ex.length, 1);
  assert.equal(d.ex[0].name, '运动');
  assert.equal(d.ex[0].detail.cadenceMax, null);
  assert.equal(d.ex[0].pre, 0);
  assert.equal(d.ex[0].end, 0);
  assert.equal(d.ex[0].drop, 0);
});
