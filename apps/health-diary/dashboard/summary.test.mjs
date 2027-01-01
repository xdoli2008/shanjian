import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { Script, runInNewContext } from 'node:vm';
import { summary } from './summary.mjs';
import { buildPage, extractData } from './build.mjs';

test('展示字段只含必要数据，空白与零分开，报告按名称配对', () => {
  const data = summary({
    profileRows:[{ '身高（cm）':165, 病情说明:'private' }],
    dayRows:[{ 日记:'2025-05-15', 步数:'0', '睡眠时长（分钟）':'', record_id:'private' }],
    reportRows:[{ 报告名称:'A', 周期止:'2025-05-16' }],
    slotRows:[{ 报告名称:'B', 时段:['午餐'] },{ 报告名称:'A', 时段:['早餐'], '低血糖%':0 }],
    curveRows:[{ '跨餐采样（mmol/L）':5 },{}],
  });
  assert.equal(data.profile.height,165);
  assert.equal(data.daily[0].steps,0);
  assert.equal(data.daily[0].sleep,null);
  assert.equal(data.archive.crossMeal,1);
  assert.deepEqual(data.reports[0].slots,[{name:'早餐',normal:null,high:null,low:0}]);
  assert.ok(!JSON.stringify(data).includes('private'));
  assert.throws(() => summary({profileRows:[{},{}]}),/档案/);
});

test('人体成分报告数值从每日总览备注按固定标签提取，原文不进入页面', () => {
  const note = '人体成分：示例健康人体成分分析报告截图，测量日期 2025-05-15。身体指标评分 80 分；体重 70 kg、BMI 22.1、体脂率 22.5%、心率 66 次/分（测量时）；体水分量 40.1 kg、蛋白质质量 9.8 kg、脂肪量 15.1 kg、骨盐量 2.9 kg、肌肉量 51.2 kg、内脏脂肪等级 5、基础代谢率 1501 kcal（设备读数）、腰臀比 0.82、身体年龄 28、骨骼肌指数 7.9、建议热量摄入 1900 kcal（设备建议）；身体形态 倒三角型，体型评估 标准；节段脂肪 左上肢 0.8 / 右上肢 0.8 / 躯干 7.1 / 左下肢 3.2 / 右下肢 3.2 kg（均衡）；节段肌肉 左上肢 2.6 / 右上肢 2.6 / 躯干 24.6 / 左下肢 9.2 / 右下肢 9.2 kg（均衡）；私密原文不应发布。';
  const data = summary({ dayRows:[{ 日记:'2025-05-15', '数据来源和备注': note }] });
  assert.equal(data.daily[0].bodyFat,22.5);
  assert.deepEqual(data.daily[0].bodyComp,{
    source:'示例健康人体成分分析报告', score:80, bodyFat:22.5, water:40.1, protein:9.8, fat:15.1, bone:2.9, muscle:51.2,
    visceral:5, bmr:1501, whr:0.82, bodyAge:28, smi:7.9, intake:1900, shape:'倒三角型', bodyType:'标准',
    segmentFat:{ parts:{ 左上肢:0.8, 右上肢:0.8, 躯干:7.1, 左下肢:3.2, 右下肢:3.2 }, balance:'均衡' },
    segmentMuscle:{ parts:{ 左上肢:2.6, 右上肢:2.6, 躯干:24.6, 左下肢:9.2, 右下肢:9.2 }, balance:'均衡' },
  });
  assert.ok(!JSON.stringify(data).includes('私密原文'));
});

test('内联页面模块可解析，字符串不能提前结束数据脚本', async () => {
  const template = await readFile(new URL('./template.html',import.meta.url),'utf8');
  const name = '</script><b>test</b>';
  const html = await buildPage(template,{days:[],name},{catalog:[{name}]});
  assert.equal(JSON.parse(extractData(html)).name,name);
  assert.ok(!html.includes(name));
  for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(match[1]);
  for (const route of ['sjInsights','sjFood','sjBody','sjOverview']) {
    const start = html.indexOf('window.'+route);
    assert.ok(start > 0 && start < html.indexOf('id="sj-app"'), route+' 必须在导航初始化前载入');
  }
  assert.ok(html.includes('window.sjNavigate'));
  assert.equal(html.match(/id="sj-app"/g).length,1);
  assert.ok(html.indexOf('shanjian.theme') < html.indexOf('</head>'));
});

test('主题只恢复已知偏好，无法访问本地存储时仍可加载浅色页面', async () => {
  const theme = await readFile(new URL('./theme.html',import.meta.url),'utf8');
  const script = theme.match(/<script>([\s\S]*?)<\/script>/)[1];
  for (const [saved,expected] of [['dark','dark'],['light','light'],['other','light'],[null,'light'],[undefined,'light']]) {
    const document = {documentElement:{dataset:{}}};
    const localStorage = { getItem(key) {
      if (saved === undefined) throw new Error('禁用存储');
      return key === 'shanjian.theme' ? saved : null;
    }};
    runInNewContext(script,{document,localStorage});
    assert.equal(document.documentElement.dataset.mode,expected);
  }
});

test('首页血糖趋势的 GMI 与看板口径一致并注明估算性质', async () => {
  const overview = await readFile(new URL('./overview.html', import.meta.url), 'utf8');
  const template = await readFile(new URL('./template.html', import.meta.url), 'utf8');
  assert.ok(overview.includes('gmi:finite(m)?3.31+0.02392*m*18.016:null'));
  assert.ok(overview.includes("item('GMI',fmt(a.gmi,2),'%'"));
  assert.ok(overview.includes('不是化验 HbA1c'));
  assert.ok(overview.includes('参考 3.9–7.8'));
  assert.ok(overview.includes('参考 ≤36%'));
  assert.ok(overview.includes('参考 <7.0%'));
  assert.ok(overview.includes("rangeState(a.m,a.m>=3.9&&a.m<=7.8)"));
  assert.ok(overview.includes("rangeState(a.gmi,a.gmi<7)"));
  assert.ok(template.includes('3.31 + 0.02392 * (mg * 18.016)'));
});

test('首页一日记录逐餐展示蛋白质、碳水、脂肪和纤维', async () => {
  const overview = await readFile(new URL('./overview.html', import.meta.url), 'utf8');
  assert.ok(overview.includes("[['蛋白质','prot'],['碳水','carb'],['脂肪','fat'],['纤维','fiber']]"));
  assert.ok(overview.includes('title="部分食物未填该项，数值为已知部分"'));
  assert.ok(overview.includes('.sjo .record .summary .macros{display:flex;flex-wrap:wrap'));
});

test('个人档案导出基础代谢、活动系数、性别与出生年份', () => {
  const data = summary({ profileRows: [{ '身高（cm）': 170, '性别': ['男'], '出生年份': 1990, '基础代谢（kcal）': '1650.5', '活动系数': 1.4, '当前体重（kg）': 75, '目标体重（kg）': 70, '起始体重（kg）': 80 }] });
  assert.deepEqual(data.profile, { height: 170, goal: 70, start: 80, sex: '男', birthYear: 1990, bmr: 1650.5, activityFactor: 1.4, weight: 75 });
});

test('身体页按个人档案与最新体重估算基础代谢和日常总消耗', async () => {
  const body = await readFile(new URL('./body.html', import.meta.url), 'utf8');
  assert.ok(body.includes('10*weight+6.25*height-5*estAge+(sex===\'男\'?5:-161)'));
  assert.ok(body.includes('基础代谢（估算）'));
  assert.ok(body.includes('日常总消耗（估算）'));
  assert.ok(body.includes('Mifflin-St Jeor · 最新体重'));
});

test('总览与饮食页都显示基础代谢和热量缺口', async () => {
  const overview = await readFile(new URL('./overview.html', import.meta.url), 'utf8');
  const food = await readFile(new URL('./food.html', import.meta.url), 'utf8');
  assert.ok(overview.includes('基础代谢与热量缺口'));
  assert.ok(overview.includes("['基础代谢',fmt(mealday.bmr,1)"));
  assert.ok(overview.includes("['热量缺口',fmt(view.deficit,1)"));
  assert.ok(overview.includes('实时'));
  assert.ok(overview.includes('按已过时间折算'));
  assert.ok(overview.includes('energyView'));
  assert.ok(food.includes('<small>基础代谢</small>'));
  assert.ok(food.includes("v.live?'热量缺口（实时）':'热量缺口'"));
  assert.ok(food.includes('balanceView'));
  assert.ok(food.includes('已过时间 ÷ 24'));
});

test('身体、周报与归档报告导出完整指标，购物记录按日期整理', () => {
  const data = summary({
    dayRows: [{ 日期: '2025-05-15', '收缩压（mmHg）': 118, '舒张压（mmHg）': 78, '心率（次/分钟）': 66, '血氧（%）': 98, 压力评分: 35, '听音时长（分钟）': 30 }],
    weekRows: [{ 周起始日: '2025-05-12', 周结束日: '2025-05-18', '周均清醒（分钟）': 51, '周总消耗（kcal）': 6234, 达标天数: 6, 运动次数: 3, '运动总时长（分钟）': 120, '运动消耗（kcal）': 900, '日均站立次数': 9 }],
    reportRows: [{ 报告名称: 'A', 周期起: '2025-05-01', 周期止: '2025-05-15', TIR: 100, GMI: 6.2, 有效测量: 100, 总测量: 110, 平均值MG: 6.1, 标准差SD: 0.7, 变异系数CV: 11.5, 最低值: 4.5, 最高值: 9.2, 最大波动LAGE: 4.7, TAR: 0, TBR: 0, '正常%': 100, '偏高%': 0, '偏低%': 0, '非常高%': 0, '非常低%': 0, '餐前1h平均': 6.0, '餐后1h平均': 6.3, '餐后2h平均': 6.5, '餐后3h平均': 6.6, '早餐前1h平均': 5.5 }],
    purchaseRows: [{ 物品: '活虾', 日期: '2025-05-15', 数量: '11 只', '金额（元）': 9.48, 分类: ['食材'], 备注: '私密备注' }],
  });
  assert.deepEqual(data.daily[0], { d: '2025-05-15', steps: null, sleep: null, minutes: null, active: null, waist: null, bodyFat: null, heart: 66, systolic: 118, diastolic: 78, spo2: 98, stress: 35, listen: 30, bodyComp: null });
  assert.deepEqual(data.weekly[0], { start: '2025-05-12', end: '2025-05-18', sleep: null, awake: 51, steps: null, stepsTotal: null, minutes: null, active: null, totalActive: 6234, stand: 9, days: null, metDays: 6, exCount: 3, exMinutes: 120, exKcal: 900 });
  assert.deepEqual(data.reports[0], { start: '2025-05-01', end: '2025-05-15', tir: 100, gmi: 6.2, count: 100, total: 110, mean: 6.1, sd: 0.7, cv: 11.5, min: 4.5, max: 9.2, lage: 4.7, tar: 0, tbr: 0, normal: 100, high: 0, low: 0, veryHigh: 0, veryLow: 0, pre1h: 6, post1h: 6.3, post2h: 6.5, post3h: 6.6, breakfastPre1h: 5.5, slots: [] });
  assert.deepEqual(data.shopping, [{ item: '活虾', d: '2025-05-15', category: '食材', qty: '11 只', amount: 9.48 }]);
  assert.ok(!JSON.stringify(data).includes('私密备注'));
});

test('label 支持飞书单选对象形态，bodyComposition 忽略单位大小写且不吞入私密原文', () => {
  const note = '人体成分：这是一段缺少逗号且非常非常长超过三十个字的私密备注不应该被当作来源提取。身体指标评分 82 分；体脂率 20.5%、体水分量 41.2 KG、蛋白质质量 10.1 Kg、脂肪量 14.0 KG、骨盐量 3.0 KG、肌肉量 52.0 KG、基础代谢率 1550 KCAL、建议热量摄入 1950 Kcal；身体形态 很长很长超过十二字带私密原文不该匹配，体型评估 标准；节段脂肪 左上肢 0.7 / 右上肢 0.7 / 躯干 6.8 / 左下肢 3.0 / 右下肢 3.0 KG（这里是很长很长的私密说明不应被匹配）。';
  const data = summary({
    profileRows: [{ 性别: { text: '女' } }],
    dayRows: [{ 日记: '2025-05-15', '数据来源和备注': note }],
    purchaseRows: [{ 物品: { text: '鸡蛋' }, 日期: '2025-05-15', 分类: [{ text: '食材' }], 数量: '10个', '金额（元）': 12 }],
  });
  assert.equal(data.profile.sex, '女');
  assert.deepEqual(data.shopping, [{ item: '鸡蛋', d: '2025-05-15', category: '食材', qty: '10个', amount: 12 }]);
  const comp = data.daily[0].bodyComp;
  assert.equal(comp.source, null);
  assert.equal(comp.water, 41.2);
  assert.equal(comp.bmr, 1550);
  assert.equal(comp.intake, 1950);
  assert.equal(comp.shape, null);
  assert.equal(comp.bodyType, '标准');
  assert.equal(comp.segmentFat.balance, null);
  assert.ok(!JSON.stringify(data).includes('私密'));
});
