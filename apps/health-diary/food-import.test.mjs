import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoNote, describeFoodPlan, detailRow, mealNoteText, planFoods, planPrices, touchedEntries, withDetailRows } from './food-import.mjs';
import { planMeal } from './import-glucose.mjs';

// 常吃食物的真实形状（12-03 的条目）；价格：鸡蛋/威化/酸奶/黑巧/餐包是主人购入价，洋葱是之前写进去的武汉价，鲤鱼/生可可粉/紫苏籽油没价。
const catalog = [
  { record_id: 'recTomato', 食物名称: '西红柿', 别名: null, 每份单位: 'g', '每份重量（g）': 1, '最近购入价（元）': 2, '包装净重（g）': 500, '每100g能量（kcal）': 20, '每100g碳水（g）': 4, '每100g膳食纤维（g）': 0.5, 营养资料来源: '中国食物成分表通用值' },
  { record_id: 'recEgg', 食物名称: '鸡蛋', 别名: null, 每份单位: '个', '每份重量（g）': 55.4, '最近购入价（元）': 4, '包装净重（g）': 500, '包装份数': 9, '每100g能量（kcal）': 143, '每100g碳水（g）': 1.3, '每100g膳食纤维（g）': null, 营养资料来源: '主人提供的清单' },
  { record_id: 'recYogurt', 食物名称: '散牧散养水牛酸奶', 别名: '散养水牛酸奶', 每份单位: '杯', '每份重量（g）': 120, '最近购入价（元）': 37.9, '包装净重（g）': 1200, '包装份数': 10, '每100g能量（kcal）': 101, '每100g碳水（g）': 9.1, '每100g膳食纤维（g）': null, 营养资料来源: '包装营养成分表', 品牌或规格: '散牧 · 120g/杯' },
  { record_id: 'recWafer', 食物名称: '糖友厨房乳清蛋白威化（清新柠檬味）', 别名: '糖学友乳清蛋白威化', 每份单位: '支', '每份重量（g）': 12, '最近购入价（元）': 38.9, '包装净重（g）': 120, '包装份数': 10, '每100g能量（kcal）': 500, '每100g碳水（g）': 33.3, '每100g膳食纤维（g）': 13.3, 营养资料来源: '包装营养成分表', 品牌或规格: '糖友厨房 · 120g/盒' },
  { record_id: 'recChoc', 食物名称: '森昀100%黑巧克力', 别名: null, 每份单位: '袋', '每份重量（g）': 5, '最近购入价（元）': 11.25, '包装净重（g）': 120, '包装份数': 24, '每100g能量（kcal）': 594.4, '每100g碳水（g）': null, '每100g膳食纤维（g）': null, 营养资料来源: '主人清单', 品牌或规格: '森昀 · 5g/袋' },
  { record_id: 'recBun', 食物名称: '糖学友咸乳酪夹心餐包', 别名: null, 每份单位: '个', '每份重量（g）': 48, '最近购入价（元）': 36.9, '包装净重（g）': 1056, '包装份数': 22, '每100g能量（kcal）': 274.7, '每100g碳水（g）': 35.6, '每100g膳食纤维（g）': 3.9, 营养资料来源: '包装营养成分表' },
  { record_id: 'recCorn', 食物名称: '真空免煮水果甜玉米段', 别名: '水果甜玉米段', 每份单位: '段', '每份重量（g）': 60, '最近购入价（元）': 1.75, '包装净重（g）': 500, '包装份数': 10, '每100g能量（kcal）': 73.8, '每100g碳水（g）': 14.2, 营养资料来源: '去芯纯粒每100g基准' },
  { record_id: 'recCocoa', 食物名称: '生可可粉', 别名: null, 每份单位: 'g', '每份重量（g）': 1, '最近购入价（元）': null, '每100g能量（kcal）': 400, '每100g碳水（g）': 26, 营养资料来源: '生可可粉包装标签通行值' },
  { record_id: 'recOil', 食物名称: '紫苏籽油', 别名: null, 每份单位: 'g', '每份重量（g）': 1, '最近购入价（元）': null, '每100g能量（kcal）': 899, '每100g碳水（g）': 0 },
  { record_id: 'recOnion', 食物名称: '洋葱', 别名: null, 每份单位: 'g', '每份重量（g）': 1, '最近购入价（元）': 1.4, '包装净重（g）': 500, '每100g能量（kcal）': 40, '每100g碳水（g）': 9 },
  { record_id: 'recCarp', 食物名称: '鲤鱼', 别名: null, 每份单位: 'g', '每份重量（g）': 1, '最近购入价（元）': null, '每100g能量（kcal）': 109, '每100g碳水（g）': 0.5 },
];
const meal = (id, slot, time, note, existingNote = null) => ({ id, key: `2026-12-03 ${time}`, date: '2026-12-03', slot, time, note, existingNote });
const meals = [
  meal('recBreakfast', '早餐', '09:25', '一个西红柿 两个煮鸡蛋 半个散养水牛酸奶。5g 生可可粉 5g 紫苏籽油。一个甜玉米段', '一个西红柿 两个煮鸡蛋 半个散养水牛酸奶。5g 生可可粉 5g 紫苏籽油。一个甜玉米段'),
  meal('recCoffee', '加餐', '10:20', '热美式咖啡 210g', '热美式咖啡 210g'),
  meal('recChoc', '加餐', '13:46', '一个百分百黑巧', '一个百分百黑巧'),
  meal('recWafer', '加餐', '14:13', '威化饼干 1 个', '威化饼干 1 个'),
  meal('recBun', '加餐', '14:33', '咸奶酪味餐包 1 个', '咸奶酪味餐包 1 个'),
  meal('recPartial', '加餐', '16:00', '1 支威化 + 咸乳酪餐包', null),
  meal('recDone', '加餐', '16:30', '威化饼干 1 个', '威化饼干 1 个'),
];
const details = [
  ...['西红柿', '鸡蛋', '散牧散养水牛酸奶', '生可可粉', '紫苏籽油', '真空免煮水果甜玉米段'].map((食物, index) => ({ record_id: `recD${index}`, 食物, 所属餐次: [{ id: 'recBreakfast' }], '实际重量（g）': index, 备注: '来源：主人在血糖仪事件备注中记录（早餐 2026-12-03）' })),
  { record_id: 'recAuto', 食物: '糖友厨房乳清蛋白威化（清新柠檬味）', 所属餐次: [{ id: 'recDone' }], '实际重量（g）': 12, 备注: `${autoNote}（加餐 2026-12-03 16:30）；上次运行建的` },
];
const priceRows = [
  { 食物名称: '西红柿', 记录日期: '2026-12-02T00:00:00.000+08:00', 市场或渠道: '北京新发地（爱查询 · 2026-12-02 报价）' },
  { 食物名称: '洋葱', 记录日期: '2026-12-03T00:00:00.000+08:00', 市场或渠道: '武汉白沙洲农副产品市场（武汉市农业农村局公示）' },
  { 食物名称: '真空免煮水果甜玉米段', 记录日期: '2026-12-03T00:00:00.000+08:00', 市场或渠道: '武汉白沙洲农副产品市场（武汉市农业农村局公示）' },
];

test('食物计划：有手工明细的餐次整餐跳过；没明细的按解析结果建，匹配不到的新建常吃食物；自动明细按键补缺', () => {
  const food = planFoods({ meals, catalog, details });
  const byId = Object.fromEntries(food.plans.map((plan) => [plan.meal.id, plan]));
  assert.equal(byId.recBreakfast.skip, '已有 6 条手工明细');
  assert.deepEqual(byId.recBreakfast.resolved.map((item) => [item.名称, item.grams, item.entry.record_id]), [['西红柿', 150, 'recTomato'], ['鸡蛋', 110.8, 'recEgg'], ['水牛酸奶', 60, 'recYogurt'], ['生可可粉', 5, 'recCocoa'], ['紫苏籽油', 5, 'recOil'], ['甜玉米段', 60, 'recCorn']]);
  assert.equal(byId.recCoffee.skip, null);
  assert.equal(byId.recCoffee.resolved[0].entry, null);
  assert.equal(byId.recCoffee.resolved[0].newName, '美式咖啡');
  assert.equal(byId.recChoc.resolved[0].entry.record_id, 'recChoc');
  assert.equal(byId.recChoc.resolved[0].grams, 5);
  assert.equal(byId.recWafer.resolved[0].entry.record_id, 'recWafer');
  assert.equal(byId.recBun.resolved[0].entry.record_id, 'recBun');
  assert.equal(byId.recBun.resolved[0].grams, 48);
  assert.deepEqual(byId.recPartial.unparsed.map((item) => [item.名称, item.原因]), [['咸乳酪餐包', '缺份量']]);
  assert.deepEqual(byId.recDone.autoKeys, new Set(['糖友厨房乳清蛋白威化（清新柠檬味）|12']));
  assert.deepEqual(food.newEntries.map((row) => row['食物名称']), ['美式咖啡']);
  const full = withDetailRows(food, { catalog: [...catalog, { ...food.newEntries[0], record_id: 'recCoffeeNew' }] });
  assert.deepEqual(full.details.map((item) => [item.meal.id, item.fields.食物, item.fields['实际重量（g）']]), [['recCoffee', '美式咖啡', 210], ['recChoc', '森昀100%黑巧克力', 5], ['recWafer', '糖友厨房乳清蛋白威化（清新柠檬味）', 12], ['recBun', '糖学友咸乳酪夹心餐包', 48], ['recPartial', '糖友厨房乳清蛋白威化（清新柠檬味）', 12]]);
  // 备注只补没写过的餐次；已有原文的只追加未解析行；手工明细的餐次不动。
  assert.deepEqual(full.notes.map((item) => [item.meal.id, item.fields['豆包原文或备注']]), [
    ['recPartial', '血糖仪事件备注（加餐 16:00）：1 支威化 + 咸乳酪餐包\n未解析（份量未知或量词无法换算）：咸乳酪餐包（缺份量）'],
  ]);
});

test('明细行：营养按常吃食物每 100 g × 重量，成本按最近购入价 × 重量 / 包装净重，没价留空；一个威化记成一支', () => {
  const food = planFoods({ meals, catalog, details });
  const [wafer] = withDetailRows(food, { catalog, preview: true }).details.filter((item) => item.meal.id === 'recWafer');
  assert.deepEqual(wafer.fields, {
    食物: '糖友厨房乳清蛋白威化（清新柠檬味）', 所属餐次: [{ id: 'recWafer' }], 常吃食物: [{ id: 'recWafer' }], 实际份量: 1, 份量单位: '支', '实际重量（g）': 12,
    '热量录入（kcal）': 60, '碳水录入（g）': 4, '纤维录入（g）': 1.6, '本次成本（元）': 3.89, 估算方式: ['包装标签'],
    备注: `${autoNote}（加餐 2026-12-03 14:13）；原文「威化饼干1 个」→ 糖友厨房乳清蛋白威化（清新柠檬味），常吃食物每支 12 g`,
  });
  const coffee = detailRow({ 名称: '美式咖啡', 份量: 210, 单位: 'g', 原文: '热美式咖啡210g', grams: 210, basis: '称重' }, meals[1], { record_id: 'recNew', 食物名称: '美式咖啡', 每份单位: 'g', '每100g能量（kcal）': 1, '每100g碳水（g）': 0, '每100g膳食纤维（g）': 0 });
  assert.deepEqual([coffee.食物, coffee['实际重量（g）'], coffee['热量录入（kcal）'], coffee['碳水录入（g）'], coffee['纤维录入（g）'], coffee['本次成本（元）'], coffee.估算方式], ['美式咖啡', 210, 2.1, 0, 0, undefined, ['其他估算']]);
  const egg = detailRow({ 名称: '鸡蛋', 份量: 2, 单位: '个', 原文: '两个 煮鸡蛋', grams: 110.8, basis: '常吃食物每个 55.4 g' }, meals[0], catalog[1]);
  assert.deepEqual([egg.份量单位, egg['热量录入（kcal）'], egg['本次成本（元）']], ['个', 158.44, 0.89]);
});

test('餐次备注：原文整段保留，未解析单列一行，重复运行不叠加', () => {
  const unknown = [{ 名称: '鸡胸', 原文: '原味鸡胸', 原因: '缺份量' }];
  assert.equal(mealNoteText(null, meals[0], unknown), `血糖仪事件备注（早餐 09:25）：${meals[0].note}\n未解析（份量未知或量词无法换算）：原味鸡胸（缺份量）`);
  const once = mealNoteText(meals[0].note, meals[0], unknown);
  assert.equal(once, `${meals[0].note}\n未解析（份量未知或量词无法换算）：原味鸡胸（缺份量）`);
  assert.equal(mealNoteText(once, meals[0], unknown), once);
  assert.equal(mealNoteText(meals[0].note, meals[0], []), meals[0].note);
});

test('价格计划：武汉价重查新发地，没价的查，主人购入价和已有北京价的保留，查不到的留空', async () => {
  const food = planFoods({ meals, catalog, details });
  const rows = [
    { prodName: '葱头', specInfo: '黄', lowPrice: '0.75', avgPrice: '0.8', highPrice: '0.85', unitInfo: '斤', pubDate: '2026-12-03 00:00:00' },
    { prodName: '鲤鱼', specInfo: '750g-1000g', lowPrice: '5.5', avgPrice: '5.5', highPrice: '5.5', unitInfo: '斤', pubDate: '2026-12-03 00:00:00' },
    { prodName: '鲤鱼', specInfo: '>1000g', lowPrice: '5.5', avgPrice: '5.75', highPrice: '6.0', unitInfo: '斤', pubDate: '2026-12-03 00:00:00' },
  ];
  const fetchImpl = async (url, options) => ({ text: async () => JSON.stringify({ list: rows.filter((row) => row.prodName === Object.fromEntries(options.body.entries()).prodName) }) });
  const prices = await planPrices(touchedEntries(food).concat([{ 食物名称: '鲤鱼' }, { 食物名称: '洋葱', '最近购入价（元）': 1.4 }]), { priceRows, fetchImpl, date: '2026-12-03' });
  const status = Object.fromEntries(prices.map((item) => [item.entry['食物名称'], item.status]));
  assert.deepEqual(status, {
    西红柿: '主人购入价或已有北京价，保留', 鸡蛋: '主人购入价或已有北京价，保留', 散牧散养水牛酸奶: '主人购入价或已有北京价，保留', 生可可粉: '查不到：抖音商城没有核过的同款价（需人工用 smart-search 查后登记）',
    紫苏籽油: '写入', 真空免煮水果甜玉米段: '写入', 美式咖啡: '查不到：抖音商城没有核过的同款价（需人工用 smart-search 查后登记）', '森昀100%黑巧克力': '主人购入价或已有北京价，保留',
    '糖友厨房乳清蛋白威化（清新柠檬味）': '主人购入价或已有北京价，保留', '糖学友咸乳酪夹心餐包': '主人购入价或已有北京价，保留', 鲤鱼: '写入', 洋葱: '写入',
  });
  const onion = prices.find((item) => item.entry['食物名称'] === '洋葱');
  assert.deepEqual([onion.channel, onion.fields['单价（元/500g）'], onion.catalog], ['xinfadi', 0.8, { '最近购入价（元）': 0.8, '包装净重（g）': 500 }]);
  assert.equal(prices.find((item) => item.entry['食物名称'] === '鲤鱼').quote.avg, 5.5);
  const off = await planPrices([{ 食物名称: '洋葱', '最近购入价（元）': 1.4 }], { priceRows, price: false, fetchImpl });
  assert.equal(off[0].status, '--no-price 跳过');
  const text = describeFoodPlan(withDetailRows(food, { catalog: [...catalog, { ...food.newEntries[0], record_id: 'recNew' }] }), prices);
  assert.match(text, /2026-12-03 09:25 早餐：已有 6 条手工明细，不重复建/);
  assert.match(text, /西红柿 1 个 ≈ 150 g → 西红柿（精确）/);
  assert.match(text, /2026-12-03 14:13 加餐：新建 1 条明细/);
  assert.match(text, /常吃食物：新建 1 条（美式咖啡）/);
  assert.match(text, /洋葱：新发地 2026-12-03 葱头（黄）最低 0.75 \/ 平均 0.8 \/ 最高 0.85 元\/斤 → 0.8 元\/500g；最近购入价 1.4 → 0.8/);
  assert.match(text, /生可可粉（抖音）：查不到/);
});

test('餐次计划项带上事件备注、餐次与时刻，供食物解析使用', () => {
  const reaction = { meal: { start: Date.parse('2026-12-03T14:13:00+08:00'), slot: '加餐', note: '威化饼干 1 个' }, points: [], crossed: [], next: null, peak: null };
  const row = { record_id: 'recWafer', 进食时间: '2026-12-03T14:13:00.000+08:00', '豆包原文或备注': '威化饼干 1 个', '血糖采样详情': '来源：连续血糖 Excel（grid.xlsx）。' };
  // planMeal 的第三个参数是 matchMeal 的匹配结果（含 row / duplicates / conflicts）
  const item = planMeal({ date: '2026-12-03' }, reaction, { row, duplicates: [], conflicts: [] }, { file: { name: 'grid.xlsx' }, overwrite: false, resumed: { ids: {}, attachments: [] } });
  assert.deepEqual([item.id, item.key, item.date ?? item.day, item.slot, item.time, item.note, item.existingNote], ['recWafer', '2026-12-03 14:13', '2026-12-03', '加餐', '14:13', '威化饼干 1 个', '威化饼干 1 个']);
});
