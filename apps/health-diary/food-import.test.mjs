import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoNote, categoryEstimateMethod, describeFoodPlan, detailRow, mealEnergyFields, mealNoteText, nutritionOf, pendingEntries, planFoods, planPrices, touchedEntries, withDetailRows } from './food-import.mjs';
import { isMass } from './food-parse.mjs';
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

test('食物计划：有手工明细的餐次整餐跳过；没明细的按解析结果建，匹配不到的只列名不新建；自动明细按键补缺', () => {
  const food = planFoods({ meals, catalog, details });
  const byId = Object.fromEntries(food.plans.map((plan) => [plan.meal.id, plan]));
  assert.equal(byId.recBreakfast.skip, '已有 6 条手工明细');
  assert.deepEqual(byId.recBreakfast.resolved.map((item) => [item.名称, item.grams, item.entry.record_id]), [['西红柿', 150, 'recTomato'], ['鸡蛋', 110.8, 'recEgg'], ['水牛酸奶', 60, 'recYogurt'], ['生可可粉', 5, 'recCocoa'], ['紫苏籽油', 5, 'recOil'], ['甜玉米段', 60, 'recCorn']]);
  assert.equal(byId.recCoffee.skip, null);
  assert.equal(byId.recCoffee.resolved[0].entry, null);
  assert.deepEqual(byId.recCoffee.unmatched, ['美式咖啡']);
  assert.equal(food.newEntries, undefined);
  assert.equal(byId.recChoc.resolved[0].entry.record_id, 'recChoc');
  assert.equal(byId.recChoc.resolved[0].grams, 5);
  assert.equal(byId.recWafer.resolved[0].entry.record_id, 'recWafer');
  assert.equal(byId.recBun.resolved[0].entry.record_id, 'recBun');
  assert.equal(byId.recBun.resolved[0].grams, 48);
  // 只写名字的「咸乳酪餐包」不再进未解析：按条目每份估成一个（48 g），依据写明是默认估算。
  assert.deepEqual(byId.recPartial.unparsed, []);
  assert.deepEqual([byId.recPartial.resolved[1].名称, byId.recPartial.resolved[1].份量, byId.recPartial.resolved[1].单位, byId.recPartial.resolved[1].grams, byId.recPartial.resolved[1].basis], ['咸乳酪餐包', 1, '个', 48, '份量按默认值估算，主人未写克数：常吃食物每个 48 g']);
  assert.deepEqual(byId.recDone.autoKeys, new Set(['糖友厨房乳清蛋白威化（清新柠檬味）|12']));
  const full = withDetailRows(food, { catalog });
  assert.deepEqual(full.details.map((item) => [item.meal.id, item.fields.食物, item.fields['实际重量（g）']]), [['recChoc', '森昀100%黑巧克力', 5], ['recWafer', '糖友厨房乳清蛋白威化（清新柠檬味）', 12], ['recBun', '糖学友咸乳酪夹心餐包', 48], ['recPartial', '糖友厨房乳清蛋白威化（清新柠檬味）', 12], ['recPartial', '糖学友咸乳酪夹心餐包', 48]]);
  assert.match(full.details.at(-1).fields.备注, /原文「咸乳酪餐包」→ 糖学友咸乳酪夹心餐包，份量按默认值估算，主人未写克数：常吃食物每个 48 g$/);
  // 备注只补没写过的餐次；已有原文的只追加未解析/未匹配行；手工明细的餐次不动。
  assert.deepEqual(full.notes.map((item) => [item.meal.id, item.fields['豆包原文或备注']]), [
    ['recCoffee', '热美式咖啡 210g\n未匹配常吃食物（不自动新建，待补条目后重跑）：美式咖啡'],
    ['recPartial', '血糖仪事件备注（加餐 16:00）：1 支威化 + 咸乳酪餐包'],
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

test('餐次备注：原文整段保留，未解析与未匹配各单列一行，重复运行不叠加', () => {
  const unknown = [{ 名称: '鸡胸', 原文: '原味鸡胸', 原因: '缺份量' }];
  assert.equal(mealNoteText(null, meals[0], unknown), `血糖仪事件备注（早餐 09:25）：${meals[0].note}\n未解析（份量未知或量词无法换算）：原味鸡胸（缺份量）`);
  const once = mealNoteText(meals[0].note, meals[0], unknown);
  assert.equal(once, `${meals[0].note}\n未解析（份量未知或量词无法换算）：原味鸡胸（缺份量）`);
  assert.equal(mealNoteText(once, meals[0], unknown), once);
  assert.equal(mealNoteText(meals[0].note, meals[0], []), meals[0].note);
  assert.equal(mealNoteText(once, meals[0], unknown, ['鸡蛋酱', '罗马生菜']), `${once}\n未匹配常吃食物（不自动新建，待补条目后重跑）：鸡蛋酱、罗马生菜`);
  const missingOnce = mealNoteText(null, meals[0], [], ['鸡蛋酱']);
  assert.equal(mealNoteText(missingOnce, meals[0], [], ['鸡蛋酱']), missingOnce);
});

test('价格计划：武汉价重查新发地，没价的查，主人购入价和已有北京价的保留，查不到的留空', async () => {
  const food = planFoods({ meals, catalog, details });
  const rows = [
    { prodName: '葱头', specInfo: '黄', lowPrice: '0.75', avgPrice: '0.8', highPrice: '0.85', unitInfo: '斤', pubDate: '2026-12-03 00:00:00' },
    { prodName: '鲤鱼', specInfo: '750g-1000g', lowPrice: '5.5', avgPrice: '5.5', highPrice: '5.5', unitInfo: '斤', pubDate: '2026-12-03 00:00:00' },
    { prodName: '鲤鱼', specInfo: '>1000g', lowPrice: '5.5', avgPrice: '5.75', highPrice: '6.0', unitInfo: '斤', pubDate: '2026-12-03 00:00:00' },
  ];
  const fetchImpl = async (url, options) => ({ text: async () => JSON.stringify({ list: rows.filter((row) => row.prodName === Object.fromEntries(options.body.entries()).prodName) }) });
  const prices = await planPrices(touchedEntries(food).concat([{ 食物名称: '鲤鱼' }, { 食物名称: '洋葱', '最近购入价（元）': 1.4 }, { 食物名称: '查无此价', 每份单位: '个' }]), { priceRows, fetchImpl, date: '2026-12-03' });
  const status = Object.fromEntries(prices.map((item) => [item.entry['食物名称'], item.status]));
  assert.deepEqual(status, {
    西红柿: '主人购入价或已有北京价，保留', 鸡蛋: '主人购入价或已有北京价，保留', 散牧散养水牛酸奶: '主人购入价或已有北京价，保留', 生可可粉: '写入',
    紫苏籽油: '写入', 真空免煮水果甜玉米段: '写入', '森昀100%黑巧克力': '主人购入价或已有北京价，保留',
    '糖友厨房乳清蛋白威化（清新柠檬味）': '主人购入价或已有北京价，保留', '糖学友咸乳酪夹心餐包': '主人购入价或已有北京价，保留', 鲤鱼: '写入', 洋葱: '写入',
    查无此价: '查不到：抖音商城没有核过的同款价（需人工用 smart-search 查后登记）',
  });
  const onion = prices.find((item) => item.entry['食物名称'] === '洋葱');
  assert.deepEqual([onion.channel, onion.fields['单价（元/500g）'], onion.catalog], ['xinfadi', 0.8, { '最近购入价（元）': 0.8, '包装净重（g）': 500 }]);
  assert.equal(prices.find((item) => item.entry['食物名称'] === '鲤鱼').quote.avg, 5.5);
  const off = await planPrices([{ 食物名称: '洋葱', '最近购入价（元）': 1.4 }], { priceRows, price: false, fetchImpl });
  assert.equal(off[0].status, '--no-price 跳过');
  const text = describeFoodPlan(withDetailRows(food, { catalog }), prices);
  assert.match(text, /2026-12-03 09:25 早餐：已有 6 条手工明细，不重复建/);
  assert.match(text, /西红柿 1 个 ≈ 150 g → 西红柿（精确）/);
  assert.match(text, /2026-12-03 14:13 加餐：新建 1 条明细/);
  assert.match(text, /美式咖啡 210 g ≈ 210 g → 无条目（美式咖啡）（未匹配）/);
  assert.match(text, /未匹配常吃食物（不自动新建）：美式咖啡/);
  assert.match(text, /洋葱：新发地 2026-12-03 葱头（黄）最低 0.75 \/ 平均 0.8 \/ 最高 0.85 元\/斤 → 0.8 元\/500g；最近购入价 1.4 → 0.8/);
  assert.match(text, /查无此价（抖音）：查不到/);
});

test('餐次计划项带上事件备注、餐次与时刻，供食物解析使用', () => {
  const reaction = { meal: { start: Date.parse('2026-12-03T14:13:00+08:00'), slot: '加餐', note: '威化饼干 1 个' }, points: [], crossed: [], next: null, peak: null };
  const row = { record_id: 'recWafer', 进食时间: '2026-12-03T14:13:00.000+08:00', '豆包原文或备注': '威化饼干 1 个', '血糖采样详情': '来源：连续血糖 Excel（grid.xlsx）。' };
  // planMeal 的第三个参数是 matchMeal 的匹配结果（含 row / duplicates / conflicts）
  const item = planMeal({ date: '2026-12-03' }, reaction, { row, duplicates: [], conflicts: [] }, { file: { name: 'grid.xlsx' }, overwrite: false, resumed: { ids: {}, attachments: [] } });
  assert.deepEqual([item.id, item.key, item.date ?? item.day, item.slot, item.time, item.note, item.existingNote], ['recWafer', '2026-12-03 14:13', '2026-12-03', '加餐', '14:13', '威化饼干 1 个', '威化饼干 1 个']);
});

// 12-04 三餐涉及的常吃食物形状：虾/虾仁、奥尔良鸡排、鸡胸肉、杂粮饭、包菜都有条目；黄花鱼丸、小番茄、鹰嘴豆、鸡蛋酱、罗马生菜、青椒、黄瓜、杏鲍菇没有。
const realCatalog = [
  ...catalog.slice(0, 3), catalog[6], catalog[9],
  { record_id: 'recShrimp', 食物名称: '冷冻虾仁', 别名: '虾、虾仁', 每份单位: 'g', '每份重量（g）': 1, '每100g能量（kcal）': 48, '每100g蛋白质（g）': 10.3, '每100g脂肪（g）': 0.7, '每100g碳水（g）': 0, '每100g膳食纤维（g）': 0 },
  { record_id: 'recPatty', 食物名称: '饱饱博士奥尔良鸡排', 别名: '奥尔良鸡排、鸡排', 每份单位: '块', '每份重量（g）': 100, '每100g能量（kcal）': 170, '每100g蛋白质（g）': 20, '每100g脂肪（g）': 8, '每100g碳水（g）': 8, '每100g膳食纤维（g）': 0 },
  { record_id: 'recBreast', 食物名称: '鸡胸肉', 别名: null, 每份单位: 'g', '每份重量（g）': 1, '每100g能量（kcal）': 118, '每100g蛋白质（g）': 24.6, '每100g脂肪（g）': 1.9, '每100g碳水（g）': 0.6, '每100g膳食纤维（g）': 0 },
  { record_id: 'recRice', 食物名称: '杂粮饭', 别名: null, 每份单位: 'g', '每份重量（g）': 1, '每100g能量（kcal）': 151.5, '每100g蛋白质（g）': 4.2, '每100g脂肪（g）': 1.2, '每100g碳水（g）': 29.2, '每100g膳食纤维（g）': 2.8 },
  { record_id: 'recCabbage', 食物名称: '包菜', 别名: '卷心菜、圆白菜', 每份单位: 'g', '每份重量（g）': 1, '每100g能量（kcal）': 24, '每100g蛋白质（g）': 1.5, '每100g脂肪（g）': 0.2, '每100g碳水（g）': 4.6, '每100g膳食纤维（g）': 1.2 },
];
const realMeals = [
  meal('mBreakfast', '早餐', '07:30', '134g 西红柿。两个煮鸡蛋，两个黄花鱼丸，一杯散养水牛的酸奶，一个甜玉米段'),
  meal('mLunch', '午餐', '12:00', '5 只虾 一个奥尔良鸡排。 嗯 1/3 份儿包菜。 四个小番茄 100g 杂粮饭。烤鹰嘴豆 6 粒'),
  meal('mDinner', '晚餐', '18:00', '甜玉米鸡蛋酱罗马生菜5只虾仁洋葱青椒黄瓜鸡胸肉杏鲍菇370 kcal蛋白48g碳水26g'),
];

test('主人 12-04 的三条真实备注走完整计划：早餐 5 项、午餐 6 项、晚餐 9 项且合计以备注总计为准；匹配不到的只列名不新建', () => {
  const food = planFoods({ meals: realMeals, catalog: realCatalog });
  const full = withDetailRows(food, { catalog: realCatalog });
  const rows = (id) => full.details.filter((item) => item.meal.id === id).map((item) => [item.fields.食物, item.fields.实际份量, item.fields.份量单位, item.fields['实际重量（g）']]);
  const [breakfast, lunch, dinner] = food.plans;
  assert.deepEqual([breakfast.resolved.length, breakfast.unmatched, breakfast.total, breakfast.nutritionSource], [5, ['黄花鱼丸'], null, null]);
  assert.deepEqual(rows('mBreakfast'), [['西红柿', 134, 'g', 134], ['鸡蛋', 2, '个', 110.8], ['散牧散养水牛酸奶', 1, '杯', 120], ['真空免煮水果甜玉米段', 1, '段', 60]]);
  assert.deepEqual([lunch.resolved.length, lunch.unmatched, lunch.total], [6, ['小番茄', '鹰嘴豆'], null]);
  assert.deepEqual(rows('mLunch'), [['冷冻虾仁', 5, '只', 42.5], ['饱饱博士奥尔良鸡排', 1, '块', 100], ['包菜', 0.333, '份', 33.3], ['杂粮饭', 100, 'g', 100]]);
  assert.deepEqual([dinner.resolved.length, dinner.total, dinner.nutritionSource], [9, { kcal: 370, prot: 48, carb: 26, fat: null }, 'note-total']);
  assert.deepEqual(dinner.unmatched, ['鸡蛋酱', '罗马生菜', '青椒', '黄瓜', '杏鲍菇']);
  assert.deepEqual(rows('mDinner'), [['真空免煮水果甜玉米段', 1, '段', 60], ['冷冻虾仁', 5, '只', 42.5], ['洋葱', 1, '份', 100], ['鸡胸肉', 1, '份', 100]]);
  // 有未匹配食物时不按总计校准：它们的营养算不出来，缩放会把这份摊到别的食物上。
  assert.deepEqual([dinner.calibration.calibrated, dinner.calibration.reason], [false, '有未匹配常吃食物，未按总计校准']);
  const every = food.plans.flatMap((plan) => plan.resolved.map((item) => item.名称));
  for (const bad of ['嗯', '儿包菜', '碳水', '蛋白', 'kcal', '水牛的酸奶']) assert.ok(!every.includes(bad), bad);
  assert.ok(food.plans.every((plan) => plan.resolved.every((item) => item.grams <= 500 && (isMass(item.单位) || item.份量 <= 20))));
  assert.deepEqual(full.notes.map((item) => item.meal.id), ['mBreakfast', 'mLunch', 'mDinner']);
  assert.match(full.notes[2].fields['豆包原文或备注'], /未匹配常吃食物（不自动新建，待补条目后重跑）：鸡蛋酱、罗马生菜、青椒、黄瓜、杏鲍菇/);
  const text = describeFoodPlan(full, []);
  assert.match(text, /晚餐：新建 4 条明细/);
  assert.match(text, /甜玉米 1 段 ≈ 60 g → 真空免煮水果甜玉米段（包含）/);
  assert.match(text, /备注总计：370 kcal \/ 蛋白 48 g \/ 碳水 26 g（以此为准；有未匹配常吃食物，未按总计校准）/);
  assert.match(text, /未匹配常吃食物（不自动新建）：黄花鱼丸/);
});

test('备注有总计且全部匹配时：逐项累加偏差超过 10% 的营养项按比例缩放到总计，明细备注写「按主人备注总计校准」；重量不动', () => {
  const food = planFoods({ meals: [meal('mSnack', '加餐', '16:00', '鸡胸肉100g 杂粮饭150g 西红柿100g 热量 280 千卡 / 蛋白质 30 g / 碳水 30 g')], catalog: realCatalog });
  const [plan] = food.plans;
  assert.deepEqual([plan.total, plan.nutritionSource, plan.unmatched], [{ kcal: 280, prot: 30, carb: 30, fat: null }, 'note-total', []]);
  // 逐项累加 365.25 kcal / 蛋白 31.8 g / 碳水 48.4 g：热量、碳水偏差超过 10% 要缩放，蛋白 5.7% 在容忍内不缩；纤维跟热量同比例。
  assert.deepEqual([plan.calibration.computed.kcal, plan.calibration.computed.carb, plan.calibration.scaled, plan.calibration.reason], [365.25, 48.4, ['kcal', 'carb'], '按主人备注总计校准']);
  const breast = plan.resolved.find((item) => item.名称 === '鸡胸肉');
  assert.deepEqual([breast.scale.kcal, breast.scale.carb, breast.scale.prot, breast.scale.fiber], [280 / 365.25, 30 / 48.4, 1, 280 / 365.25]);
  const rows = withDetailRows(food, { catalog: realCatalog }).details.map((item) => item.fields);
  const sum = (field) => rows.reduce((acc, row) => acc + row[field], 0);
  assert.ok(Math.abs(sum('热量录入（kcal）') - 280) < 0.05, sum('热量录入（kcal）'));
  assert.ok(Math.abs(sum('碳水录入（g）') - 30) < 0.05, sum('碳水录入（g）'));
  assert.deepEqual(rows.map((row) => [row.食物, row['实际重量（g）']]), [['鸡胸肉', 100], ['杂粮饭', 150], ['西红柿', 100]]);
  assert.ok(rows.every((row) => row.备注.endsWith('；按主人备注总计校准')));
  // 偏差在 10% 以内不缩放，也不写校准。
  const close = planFoods({ meals: [meal('mClose', '加餐', '16:00', '鸡胸肉100g 118 kcal')], catalog: realCatalog }).plans[0];
  assert.deepEqual([close.total, close.calibration.calibrated, close.calibration.scaled], [{ kcal: 118, prot: null, carb: null, fat: null }, false, []]);
});

const entry = (kcal, low = null, high = null) => ({ '整餐热量录入（kcal）': kcal, '热量来源': ['豆包估算'], '热量区间下限（kcal）': low, '热量区间上限（kcal）': high });

test('整餐热量字段：事件表摄入热量优先；没有时备注的约数取值、区间取中位并记上下限；事件表有值时备注区间照补；有食物无热量为空，既无热量也无食物按默认 500 kcal', () => {
  const dinner = realMeals[2].note;
  assert.deepEqual(mealEnergyFields({ note: dinner, energy: 370 }), { ...entry(370), '整餐碳水录入（g）': 26, '整餐蛋白质录入（g）': 48 });
  // 连写「大卡蛋白25g碳水27g脂肪16g」：大卡/千卡后面紧贴营养标签也要正确识别，并写进整餐营养录入。
  assert.deepEqual(mealEnergyFields({ note: '米饭鸡蛋合计500大卡蛋白25g碳水27g脂肪16g膳食纤维6g', energy: null }),
    { ...entry(500), '整餐碳水录入（g）': 27, '整餐蛋白质录入（g）': 25, '整餐脂肪录入（g）': 16, '整餐纤维录入（g）': 6 });
  assert.deepEqual(mealEnergyFields({ note: '中午吃了炒菜和米饭，约 600 kcal', energy: null }), entry(600));
  assert.deepEqual(mealEnergyFields({ note: '晚餐 550–650 kcal', energy: null }), entry(600, 550, 650));
  assert.deepEqual(mealEnergyFields({ note: '约 600 kcal', energy: 500 }), entry(500));
  assert.deepEqual(mealEnergyFields({ note: '550–650 kcal', energy: 500 }), entry(500, 550, 650));
  // 11-26 早餐那种只填了热量、备注为空的事件行；数字字符串也认，0 当作没填。
  assert.deepEqual(mealEnergyFields({ note: '', energy: '450' }), entry(450));
  const fallback = { '整餐热量录入（kcal）': 500, '热量来源': ['其他估算'] };
  assert.deepEqual([mealEnergyFields({ note: realMeals[0].note, energy: null }), mealEnergyFields({ note: '', energy: 0 }), mealEnergyFields({ note: '', energy: undefined })], [{}, fallback, fallback]);
});

test('简述型备注：只写「吃了啥」加大致热量时不建明细、不新建条目、不报错；估算的热量即使全部匹配也不拿去缩放明细', () => {
  const vague = planFoods({ meals: [meal('mLunch2', '午餐', '12:00', '中午吃了炒菜和米饭，约 600 kcal')], catalog: realCatalog });
  const [plan] = vague.plans;
  assert.deepEqual([plan.resolved.map((item) => item.名称), plan.unmatched, plan.unparsed, plan.estimate], [['炒菜', '米饭'], ['炒菜', '米饭'], [], { low: null, high: null, hedged: true }]);
  const full = withDetailRows(vague, { catalog: realCatalog });
  assert.deepEqual([full.details, touchedEntries(vague)], [[], []]);
  assert.deepEqual(full.notes.map((item) => item.fields['豆包原文或备注']), ['血糖仪事件备注（午餐 12:00）：中午吃了炒菜和米饭，约 600 kcal\n未匹配常吃食物（不自动新建，待补条目后重跑）：炒菜、米饭']);
  assert.match(describeFoodPlan(full, []), /2026-12-03 12:00 午餐：新建 0 条明细\n    炒菜 1 份 ≈ 100 g → 无条目（炒菜）（未匹配）\n    米饭 1 份 ≈ 100 g → 无条目（米饭）（未匹配）\n    备注估算：600 kcal（大致估算，写整餐热量录入，明细不按它缩放）\n    未匹配常吃食物（不自动新建）：炒菜、米饭/);
  // 点了名的固定食物照常建明细，营养按条目每 100 g × 重量，不为了凑整餐估算缩放（炒菜里的油盐没列，估算的总和不是这几样的和）。
  const fixed = planFoods({ meals: [meal('mLunch3', '午餐', '12:00', '奥尔良鸡排 杂粮饭，约 600 kcal')], catalog: realCatalog });
  const [named] = fixed.plans;
  assert.deepEqual([named.unmatched, named.estimate, named.calibration.calibrated, named.calibration.reason], [[], { low: null, high: null, hedged: true }, false, '备注热量是大致估算，明细不按它缩放']);
  const rows = withDetailRows(fixed, { catalog: realCatalog }).details.map((item) => item.fields);
  assert.deepEqual(rows.map((row) => [row.食物, row.份量单位, row['实际重量（g）'], row['热量录入（kcal）'], row['碳水录入（g）']]), [['饱饱博士奥尔良鸡排', '块', 100, 170, 8], ['杂粮饭', '份', 100, 151.5, 29.2]]);
  assert.ok(rows.every((row) => !/校准/.test(row.备注)));
  // 什么食物都没写、只有区间：明细为空，餐次备注只有原文一行；区间在计划里带着。
  const only = planFoods({ meals: [meal('mRange', '晚餐', '18:00', '晚餐 550–650 kcal')], catalog: realCatalog });
  const planned = withDetailRows(only, { catalog: realCatalog });
  assert.deepEqual([planned.details, only.plans[0].resolved, planned.notes.map((item) => item.fields['豆包原文或备注'])], [[], [], ['血糖仪事件备注（晚餐 18:00）：晚餐 550–650 kcal']]);
  assert.deepEqual([only.plans[0].total, only.plans[0].estimate], [{ kcal: 600, prot: null, carb: null, fat: null }, { low: 550, high: 650, hedged: true }]);
  assert.match(describeFoodPlan(planned, []), /备注估算：600 kcal（区间 550–650）（大致估算，写整餐热量录入，明细不按它缩放）/);
});

test('回归（12-05 晚餐、12-06 午餐的脏数据）：备注里的营养短语不再变成「乳清蛋白威化」明细；营养词候选在匹配阶段丢弃，不列未匹配也不挡校准', () => {
  const kcal = meal('mKcal', '晚餐', '18:30', '咖喱鸡腿  418kcal,47.6g蛋白,7.9g脂肪,37.7g碳水,5.85g膳食纤维');
  const white = meal('mWhite', '早餐', '07:30', '鸡蛋 2 个 蛋白 2 个 370 kcal');
  const loose = meal('mLoose', '午餐', '12:00', '洋葱 55g 47.6g蛋白');
  const food = planFoods({ meals: [kcal, white, loose], catalog });
  const full = withDetailRows(food, { catalog });
  const [curry, egg, onion] = food.plans;
  const five = { kcal: 418, prot: 47.6, carb: 37.7, fat: 7.9, fiber: 5.85 };
  assert.deepEqual([curry.resolved.map((item) => item.名称), curry.unmatched, curry.unparsed, curry.total, curry.nutritionSource], [['咖喱鸡腿'], ['咖喱鸡腿'], [], five, 'note-total']);
  // 「蛋白 2 个」是蛋清，但「蛋白」本身不进匹配：不命中威化、不列未匹配，也不挡校准（鸡蛋按备注总计 370 kcal 缩放）。
  assert.deepEqual(egg.resolved.map((item) => [item.名称, item.entry?.食物名称]), [['鸡蛋', '鸡蛋']]);
  assert.deepEqual([egg.unmatched, egg.calibration.calibrated, egg.calibration.scaled], [[], true, ['kcal']]);
  // 没有热量值的单项：不算总计，不缩放，预览里写「备注营养单项」而不是「以此为准」。
  assert.deepEqual([onion.resolved.map((item) => [item.名称, item.entry?.食物名称]), onion.unmatched, onion.total, onion.nutritionSource, onion.calibration], [[['洋葱', '洋葱']], [], { kcal: null, prot: 47.6, carb: null, fat: null }, null, null]);
  assert.deepEqual(full.details.map((item) => [item.meal.id, item.fields.食物, item.fields['实际重量（g）'], item.fields['热量录入（kcal）']]), [['mWhite', '鸡蛋', 110.8, 370], ['mLoose', '洋葱', 55, 22]]);
  assert.match(full.details[0].fields.备注, /；按主人备注总计校准$/);
  assert.deepEqual(full.notes.map((item) => item.fields['豆包原文或备注']), [
    `血糖仪事件备注（晚餐 18:30）：${kcal.note}\n未匹配常吃食物（不自动新建，待补条目后重跑）：咖喱鸡腿`,
    `血糖仪事件备注（早餐 07:30）：${white.note}`,
    `血糖仪事件备注（午餐 12:00）：${loose.note}`,
  ]);
  const text = describeFoodPlan(full, []);
  assert.match(text, /备注总计：418 kcal \/ 蛋白 47.6 g \/ 碳水 37.7 g \/ 脂肪 7.9 g \/ 纤维 5.85 g（以此为准；有未匹配常吃食物，未按总计校准）/);
  assert.match(text, /备注营养单项：蛋白 47.6 g（没有热量值，不作为总计）/);
  assert.doesNotMatch(text, /威化|无条目（蛋白）/);
});

// 12-06 主人补齐的条目形状：纳豆按盒、全脂牛奶别名含「牛奶」、徐福烩饭按份、番茄并入西红柿（每个 130 g）、新疆烤包子按个、卫龙魔芋丝散装。
const stocked = [
  { record_id: 'recTomato130', 食物名称: '西红柿', 别名: '番茄', 每份单位: '个', '每份重量（g）': 130, '每100g能量（kcal）': 20, '每100g碳水（g）': 4 },
  { record_id: 'recNatto', 食物名称: '纳豆', 别名: null, 每份单位: '盒', '每份重量（g）': 50, '每100g能量（kcal）': 200, '每100g蛋白质（g）': 16, '每100g脂肪（g）': 10, '每100g碳水（g）': 10 },
  { record_id: 'recMilk', 食物名称: '全脂牛奶（通用）', 别名: '牛奶', 每份单位: 'ml', '每份重量（g）': 1, '每100g能量（kcal）': 65, '每100g脂肪（g）': 3.6, '每100g碳水（g）': 5 },
  { record_id: 'recRice2', 食物名称: '徐福烩饭', 别名: null, 每份单位: '份', '每份重量（g）': 350, '每100g能量（kcal）': 130, '每100g蛋白质（g）': 5, '每100g脂肪（g）': 3, '每100g碳水（g）': 22 },
  { record_id: 'recBun2', 食物名称: '新疆烤包子', 别名: null, 每份单位: '个', '每份重量（g）': 100, '每100g能量（kcal）': 250 },
  { record_id: 'recKonjac', 食物名称: '卫龙魔芋丝', 别名: null, 每份单位: 'g', '每份重量（g）': 1, '每100g能量（kcal）': 50 },
  { record_id: 'recCabbage', 食物名称: '包菜', 别名: '卷心菜、圆白菜', 每份单位: 'g', '每份重量（g）': 1, '每100g能量（kcal）': 24 },
  catalog[2],
];

test('12-06 真实备注走完整计划（主人已补齐条目）：只写名字的按条目每份估并在明细备注注明、重量上限看单个、「总」不泄漏、裸食物名配事件表热量', () => {
  const food = planFoods({ meals: [
    meal('mTomato', '午餐', '12:00', '4 个番茄 4 个小蓝莓 100g 的手撕包菜 一个新疆烤包子'),
    meal('mRice', '晚餐', '18:30', '徐福烩饭\n总热量：475 kcal总蛋白质：40.6 g总脂肪：19.6 g总碳水：27.9 g'),
    meal('mNatto', '早餐', '07:30', '三颗小番茄，纳豆，200ml 牛奶 半根香蕉'),
    meal('mKonjac', '晚餐', '19:00', '卫龙魔芋丝'),
  ], catalog: stocked });
  const full = withDetailRows(food, { catalog: stocked });
  const [tomato, rice, natto, konjac] = food.plans;
  const rows = (id) => full.details.filter((item) => item.meal.id === id).map((item) => item.fields);
  // 4 项全部保留：番茄按「西红柿 每个 130 g」= 520 g 不被拦；小蓝莓库里没有，只列名。
  assert.deepEqual(tomato.resolved.map((item) => [item.名称, item.entry?.食物名称, item.份量, item.单位, item.grams]), [['番茄', '西红柿', 4, '个', 520], ['小蓝莓', undefined, 4, '个', 6.8], ['手撕包菜', '包菜', 100, 'g', 100], ['新疆烤包子', '新疆烤包子', 1, '个', 100]]);
  assert.deepEqual([tomato.unmatched, tomato.unparsed], [['小蓝莓'], []]);
  // 食物 1 项，不得出现「总」；营养四项齐；条目按份计（350 g）时一份就是条目的一份。
  assert.deepEqual(rice.resolved.map((item) => [item.名称, item.份量, item.单位, item.grams]), [['徐福烩饭', 1, '份', 350]]);
  assert.deepEqual([rice.unmatched, rice.unparsed, rice.total, rice.nutritionSource], [[], [], { kcal: 475, prot: 40.6, carb: 27.9, fat: 19.6 }, 'note-total']);
  assert.doesNotMatch(describeFoodPlan(full, []), /无条目（总）|\n\s+总 /);
  // 4 项全部保留：纳豆按「每盒 50 g」估，明细备注写明是默认估算；牛奶走别名、毫升当克。
  assert.deepEqual(natto.resolved.map((item) => [item.名称, item.entry?.食物名称, item.份量, item.单位, item.grams]), [['小番茄', undefined, 3, '颗', 45], ['纳豆', '纳豆', 1, '盒', 50], ['牛奶', '全脂牛奶（通用）', 200, 'ml', 200], ['香蕉', undefined, 0.5, '根', 50]]);
  assert.deepEqual([natto.unmatched, natto.unparsed], [['小番茄', '香蕉'], []]);
  // 裸食物名 + 事件表热量 13.9：1 条食物，散装条目按一份 100 g 估；整餐热量录入来自事件表。
  assert.deepEqual(konjac.resolved.map((item) => [item.名称, item.entry?.食物名称, item.grams, item.basis]), [['卫龙魔芋丝', '卫龙魔芋丝', 100, '份量按默认值估算，主人未写克数：默认每份 100 g：通用兜底：一份按 100 g']]);
  assert.deepEqual(mealEnergyFields({ note: '卫龙魔芋丝', energy: 13.9 }), entry(13.9));
  assert.deepEqual(rows('mTomato').map((row) => [row.食物, row.实际份量, row.份量单位, row['实际重量（g）']]), [['西红柿', 4, '个', 520], ['包菜', 100, 'g', 100], ['新疆烤包子', 1, '个', 100]]);
  const nattoRow = rows('mNatto').find((row) => row.食物 === '纳豆');
  assert.deepEqual([nattoRow.实际份量, nattoRow.份量单位, nattoRow['实际重量（g）'], nattoRow['热量录入（kcal）']], [1, '盒', 50, 100]);
  assert.match(nattoRow.备注, /原文「纳豆」→ 纳豆，份量按默认值估算，主人未写克数：常吃食物每盒 50 g$/);
  assert.deepEqual(rows('mKonjac').map((row) => [row.食物, row['实际重量（g）'], row['热量录入（kcal）']]), [['卫龙魔芋丝', 100, 50]]);
  assert.match(describeFoodPlan(full, []), /番茄 4 个 ≈ 520 g → 西红柿（精确）/);
});

// 12-08：主人吃了目录里没有的东西（鲷鱼烧、烤肠、炒青菜、奇亚籽布丁、咖喱鸡腿）。realCatalog 里只有奥尔良鸡排能匹配上。
const openMeals = [
  meal('mTai', '加餐', '15:00', '今天吃了鲷鱼烧和一个不存在的菜'),
  meal('mSausage', '午餐', '12:00', '一根烤肠 一份炒青菜'),
  meal('mChia', '早餐', '07:30', '奇亚籽布丁 100g'),
  meal('mMix', '晚餐', '18:30', '奥尔良鸡排 咖喱鸡腿，约 600 kcal'),
];

test('兜底链：匹配不到常吃食物的也建明细——按类别默认值估营养与份量、不挂条目、估算方式记其他估算、备注写明未收录；名字进待补条目', () => {
  const planned = planFoods({ meals: openMeals, catalog: realCatalog });
  const byId = Object.fromEntries(planned.plans.map((plan) => [plan.meal.id, plan]));
  // 解析/匹配阶段不变：entry 仍是 null、unmatched 仍列名、nutrition 仍为 null；多出一份 fallback（类别 / 份量 / 每 100 g / 营养）。
  assert.equal(byId.mTai.resolved[0].entry, null);
  assert.deepEqual(byId.mTai.unmatched, ['鲷鱼烧', '不存在菜']);
  assert.equal(byId.mTai.resolved[0].nutrition, null);
  assert.deepEqual([byId.mTai.resolved[0].fallback.category, byId.mTai.resolved[0].fallback.grams, byId.mTai.resolved[0].fallback.nutrition], ['水产', 80, { kcal: 80, carb: 0.8, fiber: 0, prot: 13.6, fat: 1.6 }]);
  assert.equal(byId.mMix.resolved[0].fallback, null);
  // 严格模式（默认，旧行为）：只建匹配到的那一条。
  const strict = withDetailRows(planned, { catalog: realCatalog });
  assert.deepEqual(strict.details.map((item) => [item.meal.id, item.fields.食物]), [['mMix', '饱饱博士奥尔良鸡排']]);
  assert.equal(strict.fallback, false);
  // 兜底模式：7 项全建（6 条兜底 + 1 条匹配）。兜底行：食物写原名、不挂常吃食物、成本留空、估算方式「其他估算」（select 没有「类别默认值」选项）。
  const full = withDetailRows(planned, { catalog: realCatalog, fallback: true });
  assert.equal(full.fallback, true);
  assert.equal(categoryEstimateMethod, '其他估算');
  const rows = (id) => full.details.filter((item) => item.meal.id === id).map((item) => item.fields);
  assert.deepEqual(rows('mTai').map((row) => [row.食物, row.实际份量, row.份量单位, row['实际重量（g）'], row['热量录入（kcal）'], row['碳水录入（g）'], row['纤维录入（g）'], row.估算方式, row.常吃食物, row['本次成本（元）'], row.所属餐次]),
    [['鲷鱼烧', 1, '份', 80, 80, 0.8, 0, ['其他估算'], undefined, undefined, [{ id: 'mTai' }]], ['不存在菜', 1, '个', 150, 45, 6.75, 2.25, ['其他估算'], undefined, undefined, [{ id: 'mTai' }]]]);
  assert.deepEqual(rows('mSausage').map((row) => [row.食物, row.实际份量, row.份量单位, row['实际重量（g）'], row['热量录入（kcal）']]), [['烤肠', 1, '根', 100, 200], ['炒青菜', 1, '份', 100, 30]]);
  assert.deepEqual(rows('mChia').map((row) => [row.食物, row.实际份量, row.份量单位, row['实际重量（g）'], row['热量录入（kcal）'], row['碳水录入（g）']]), [['奇亚籽布丁', 100, 'g', 100, 450, 60]]);
  assert.deepEqual(rows('mMix').map((row) => [row.食物, row['实际重量（g）'], row['热量录入（kcal）'], row.估算方式, row.常吃食物]), [['饱饱博士奥尔良鸡排', 100, 170, ['其他估算'], [{ id: 'recPatty' }]], ['咖喱鸡腿', 80, 160, ['其他估算'], undefined]]);
  assert.equal(rows('mTai')[0].备注, `${autoNote}（加餐 2026-12-03 15:00）；原文「鲷鱼烧」→ 未收录，按水产默认值估算；待补条目后重跑可校正`);
  assert.equal(rows('mTai')[1].备注, `${autoNote}（加餐 2026-12-03 15:00）；原文「一个 不存在菜」→ 未收录，按蔬菜默认值估算；待补条目后重跑可校正`);
  assert.match(rows('mMix')[1].备注, /原文「咖喱鸡腿」→ 未收录，按肉类默认值估算；待补条目后重跑可校正$/);
  // 匹配到的那条备注与严格模式一字不差。
  assert.doesNotMatch(rows('mMix')[0].备注, /未收录/);
  assert.equal(rows('mMix')[0].备注, strict.details[0].fields.备注);
  // 待补条目：去重、带推断类别、按出现顺序；两种模式算出来一样。
  const pending = [{ 名称: '鲷鱼烧', category: '水产' }, { 名称: '不存在菜', category: '蔬菜' }, { 名称: '烤肠', category: '肉类' }, { 名称: '炒青菜', category: '蔬菜' }, { 名称: '奇亚籽布丁', category: '零食' }, { 名称: '咖喱鸡腿', category: '肉类' }];
  assert.deepEqual(pendingEntries(full), pending);
  assert.deepEqual(pendingEntries(strict), pending);
  // 餐次备注：兜底模式把「未匹配常吃食物（不自动新建）」那一行改写成「待补条目」，原文照旧；严格模式照旧。
  assert.deepEqual(full.notes.map((item) => item.fields['豆包原文或备注']), [
    '血糖仪事件备注（加餐 15:00）：今天吃了鲷鱼烧和一个不存在的菜\n待补条目（未收录，已按类别默认值建明细；补条目后重跑可校正）：鲷鱼烧、不存在菜',
    '血糖仪事件备注（午餐 12:00）：一根烤肠 一份炒青菜\n待补条目（未收录，已按类别默认值建明细；补条目后重跑可校正）：烤肠、炒青菜',
    '血糖仪事件备注（早餐 07:30）：奇亚籽布丁 100g\n待补条目（未收录，已按类别默认值建明细；补条目后重跑可校正）：奇亚籽布丁',
    '血糖仪事件备注（晚餐 18:30）：奥尔良鸡排 咖喱鸡腿，约 600 kcal\n待补条目（未收录，已按类别默认值建明细；补条目后重跑可校正）：咖喱鸡腿',
  ]);
  assert.match(strict.notes[0].fields['豆包原文或备注'], /未匹配常吃食物（不自动新建，待补条目后重跑）：鲷鱼烧、不存在菜$/);
  // 预览文本：兜底项按要建行的份量与克重显示，每餐一行待补条目，最后汇总一次（导入结束打印的就是这行的内容）。
  const text = describeFoodPlan(full, []);
  assert.match(text, /2026-12-03 15:00 加餐：新建 2 条明细\n    鲷鱼烧 1 份 ≈ 80 g → 无条目（鲷鱼烧）（未匹配，按水产默认值）\n    不存在菜 1 个 ≈ 150 g → 无条目（不存在菜）（未匹配，按蔬菜默认值）\n    待补条目（已按类别默认值建明细）：鲷鱼烧、不存在菜/);
  assert.match(text, /2026-12-03 07:30 早餐：新建 1 条明细\n    奇亚籽布丁 100 g ≈ 100 g → 无条目（奇亚籽布丁）（未匹配，按零食默认值）/);
  assert.match(text, /待补条目（未收录，已按类别默认值建明细，补条目后重跑可校正）：鲷鱼烧（水产）、不存在菜（蔬菜）、烤肠（肉类）、炒青菜（蔬菜）、奇亚籽布丁（零食）、咖喱鸡腿（肉类）\n餐次备注/);
  assert.match(describeFoodPlan(strict, []), /待补条目（未收录，未建明细，补条目后重跑）：鲷鱼烧（水产）、不存在菜（蔬菜）、烤肠（肉类）、炒青菜（蔬菜）、奇亚籽布丁（零食）、咖喱鸡腿（肉类）/);
  // 兜底行没有条目：不查价、不参与校准（默认值是估算，不拿去缩放匹配到的条目）。
  assert.deepEqual(touchedEntries(full).map((row) => row.食物名称), ['饱饱博士奥尔良鸡排']);
  assert.equal(byId.mMix.calibration.reason, '备注热量是大致估算，明细不按它缩放');
  // 幂等：把首次写出的行当作已有自动明细再跑，同「餐次 + 食物 + 重量」的兜底行不重复建。
  const existing = full.details.map((item, index) => ({ record_id: `recF${index}`, ...item.fields }));
  assert.deepEqual(withDetailRows(planFoods({ meals: openMeals, catalog: realCatalog, details: existing }), { catalog: realCatalog, fallback: true }).details, []);
});

test('饮品未收录时按饮品默认值建明细：原文写了 210 g 按 210 g（42 kcal），只写名字按 300 ml（60 kcal），「一杯」按量词表的饮品杯 250 g（50 kcal）', () => {
  const planned = planFoods({ meals: [meal('mAmericano', '加餐', '10:20', '美式咖啡 210g'), meal('mLatte', '加餐', '15:00', '拿铁'), meal('mCup', '加餐', '16:00', '一杯美式咖啡')], catalog: realCatalog });
  const full = withDetailRows(planned, { catalog: realCatalog, fallback: true });
  assert.deepEqual(full.details.map((item) => [item.fields.食物, item.fields.实际份量, item.fields.份量单位, item.fields['实际重量（g）'], item.fields['热量录入（kcal）'], item.fields['碳水录入（g）'], item.fields.估算方式, item.fields.常吃食物]),
    [['美式咖啡', 210, 'g', 210, 42, 8.4, ['其他估算'], undefined], ['拿铁', 300, 'ml', 300, 360, 66, ['其他估算'], undefined], ['美式咖啡', 1, '杯', 250, 50, 10, ['其他估算'], undefined]]);
  assert.match(full.details[0].fields.备注, /原文「美式咖啡210g」→ 未收录，按饮品默认值估算；待补条目后重跑可校正$/);
  assert.deepEqual(pendingEntries(full), [{ 名称: '美式咖啡', category: '饮品' }, { 名称: '拿铁', category: '饮品' }]);
  assert.match(describeFoodPlan(full, []), /美式咖啡 210 g ≈ 210 g → 无条目（美式咖啡）（未匹配，按饮品默认值）/);
});

// 12-09：主人补了条目后重跑。上次按兜底建的行（食物 = 原名、没挂条目）必须就地更新，不能在旁边再建一行。
const sauce = { record_id: 'recSauce', 食物名称: '鸡蛋酱', 别名: null, 每份单位: 'g', '每份重量（g）': 1, '最近购入价（元）': 10, '包装净重（g）': 200, '每100g能量（kcal）': 200, '每100g蛋白质（g）': 5, '每100g脂肪（g）': 15, '每100g碳水（g）': 12, '每100g膳食纤维（g）': 2, 营养资料来源: '包装营养成分表' };
const sauceNote = '鸡蛋酱 30g 杂粮饭 100g';

test('补条目后重跑：上次的兜底行就地更新（挂条目、营养与成本按条目、估算方式与备注改回正常文本），不新建第二行；餐次备注的「待补条目」行随之消失；再跑幂等', () => {
  const first = withDetailRows(planFoods({ meals: [meal('mSauce', '早餐', '07:30', sauceNote)], catalog: realCatalog }), { catalog: realCatalog, fallback: true });
  // 第一次：鸡蛋酱没有条目，按调味/酱料默认值建兜底行（30 g，45 kcal，不挂条目）；杂粮饭匹配到条目。
  assert.deepEqual(first.details.map((item) => [item.fields.食物, item.fields['实际重量（g）'], item.fields['热量录入（kcal）'], item.fields.常吃食物, item.fields.估算方式]), [['鸡蛋酱', 30, 45, undefined, ['其他估算']], ['杂粮饭', 100, 151.5, [{ id: 'recRice' }], ['其他估算']]]);
  assert.deepEqual(first.updates, []);
  const table = first.details.map((item, index) => ({ record_id: `recDetail${index}`, ...item.fields }));
  const firstNote = first.notes[0].fields['豆包原文或备注'];
  assert.match(firstNote, /待补条目（未收录，已按类别默认值建明细；补条目后重跑可校正）：鸡蛋酱$/);
  // 主人补了「鸡蛋酱」条目后重跑：同一行（recDetail0）被就地更新——挂上条目、营养/成本按条目重算、估算方式按条目来源、备注改回正常文本；只写有变化的字段。
  const stocked = [...realCatalog, sauce];
  const rerun = withDetailRows(planFoods({ meals: [meal('mSauce', '早餐', '07:30', sauceNote, firstNote)], catalog: stocked, details: table }), { catalog: stocked, fallback: true });
  assert.deepEqual(rerun.details, []);
  assert.equal(rerun.updates.length, 1);
  const [update] = rerun.updates;
  assert.equal(update.id, 'recDetail0');
  // 营养：条目每 100 g × 30 g → 60 kcal / 碳水 3.6 / 纤维 0.6；成本 10 元 × 30 / 200 = 1.5；估算方式按条目「包装营养成分表」记包装标签。
  assert.deepEqual(update.fields, {
    常吃食物: [{ id: 'recSauce' }], '热量录入（kcal）': 60, '碳水录入（g）': 3.6, '蛋白质录入（g）': 1.5, '脂肪录入（g）': 4.5, '纤维录入（g）': 0.6, '本次成本（元）': 1.5, 估算方式: ['包装标签'],
    备注: `${autoNote}（早餐 2026-12-03 07:30）；原文「鸡蛋酱30g」→ 鸡蛋酱，称重`,
  });
  // 套用更新后表里还是那 2 行：鸡蛋酱那一行已挂条目、营养来自条目；杂粮饭那一行原样。
  const after = table.map((row) => row.record_id === update.id ? { ...row, ...update.fields } : row);
  assert.equal(after.length, 2);
  assert.deepEqual(after[0], { record_id: 'recDetail0', 食物: '鸡蛋酱', 所属餐次: [{ id: 'mSauce' }], 常吃食物: [{ id: 'recSauce' }], 实际份量: 30, 份量单位: 'g', '实际重量（g）': 30, '热量录入（kcal）': 60, '碳水录入（g）': 3.6, '蛋白质录入（g）': 1.5, '脂肪录入（g）': 4.5, '纤维录入（g）': 0.6, '本次成本（元）': 1.5, 估算方式: ['包装标签'], 备注: `${autoNote}（早餐 2026-12-03 07:30）；原文「鸡蛋酱30g」→ 鸡蛋酱，称重` });
  assert.deepEqual(after[1], table[1]);
  // 餐次备注：旧的「待补条目」行去掉，原文保留；待补条目清单为空；新条目进查价范围；预览写明就地更新。
  assert.deepEqual(rerun.notes.map((item) => item.fields['豆包原文或备注']), ['血糖仪事件备注（早餐 07:30）：鸡蛋酱 30g 杂粮饭 100g']);
  assert.deepEqual([pendingEntries(rerun), touchedEntries(rerun).map((row) => row.食物名称)], [[], ['鸡蛋酱', '杂粮饭']]);
  assert.match(describeFoodPlan(rerun, []), /2026-12-03 07:30 早餐：新建 0 条明细、就地更新 1 条兜底明细\n    鸡蛋酱 30 g ≈ 30 g → 鸡蛋酱（精确）/);
  // 第三次重跑（表里已是更新后的行）：不新建、不更新、不改备注——幂等。
  const again = withDetailRows(planFoods({ meals: [meal('mSauce', '早餐', '07:30', sauceNote, '血糖仪事件备注（早餐 07:30）：鸡蛋酱 30g 杂粮饭 100g')], catalog: stocked, details: after }), { catalog: stocked, fallback: true });
  assert.deepEqual([again.details, again.updates, again.notes], [[], [], []]);
  // 同一餐同名两条兜底行、重量不同（「鸡蛋酱 30g 鸡蛋酱 20g」）：各认领重量相同的那条，两条都就地更新，不留兜底行也不新建。
  const twice = withDetailRows(planFoods({ meals: [meal('mTwice', '午餐', '12:00', '鸡蛋酱 30g 鸡蛋酱 20g')], catalog: realCatalog }), { catalog: realCatalog, fallback: true });
  const table2 = twice.details.map((item, index) => ({ record_id: `recT${index}`, ...item.fields }));
  assert.deepEqual(table2.map((row) => [row.食物, row['实际重量（g）'], row['热量录入（kcal）']]), [['鸡蛋酱', 30, 45], ['鸡蛋酱', 20, 30]]);
  const rerun2 = withDetailRows(planFoods({ meals: [meal('mTwice', '午餐', '12:00', '鸡蛋酱 30g 鸡蛋酱 20g')], catalog: stocked, details: table2 }), { catalog: stocked, fallback: true });
  assert.deepEqual([rerun2.details, rerun2.updates.map((item) => [item.id, item.fields.常吃食物, item.fields['热量录入（kcal）'], item.fields['实际重量（g）']])], [[], [['recT0', [{ id: 'recSauce' }], 60, undefined], ['recT1', [{ id: 'recSauce' }], 40, undefined]]]);
  // 备注写「魔芋丝」、条目叫「卫龙魔芋丝」（别名魔芋丝）：按原名认领兜底行，食物改成条目名；条目没有的碳水/纤维写 null 清掉。
  const konjac = { record_id: 'recKonjac2', 食物名称: '卫龙魔芋丝', 别名: '魔芋丝', 每份单位: 'g', '每份重量（g）': 1, '每100g能量（kcal）': 50 };
  const konjacStale = { record_id: 'recK0', 食物: '魔芋丝', 所属餐次: [{ id: 'mKonjac2' }], 实际份量: 300, 份量单位: 'ml', '实际重量（g）': 300, '热量录入（kcal）': 60, '碳水录入（g）': 12, '纤维录入（g）': 0, 估算方式: ['其他估算'], 备注: `${autoNote}（晚餐 2026-12-03 19:00）；原文「魔芋丝」→ 未收录，按饮品默认值估算；待补条目后重跑可校正` };
  const konjacRerun = withDetailRows(planFoods({ meals: [meal('mKonjac2', '晚餐', '19:00', '魔芋丝')], catalog: [...realCatalog, konjac], details: [konjacStale] }), { catalog: [...realCatalog, konjac], fallback: true });
  assert.deepEqual([konjacRerun.details.length, konjacRerun.updates.map((item) => item.id)], [0, ['recK0']]);
  assert.deepEqual(konjacRerun.updates[0].fields, { 食物: '卫龙魔芋丝', 常吃食物: [{ id: 'recKonjac2' }], 实际份量: 1, 份量单位: '份', '实际重量（g）': 100, '热量录入（kcal）': 50, '碳水录入（g）': null, '纤维录入（g）': null, 备注: `${autoNote}（晚餐 2026-12-03 19:00）；原文「魔芋丝」→ 卫龙魔芋丝，份量按默认值估算，主人未写克数：默认每份 100 g：通用兜底：一份按 100 g` });
});

test('兜底行的估算变了（类别默认值改了，如咖啡从通用改成饮品）重跑同样就地更新这一行，不另建一行；字段没变就不写', () => {
  // 上次按通用（120 kcal/100 g）建的行：210 g → 252 kcal，没挂条目。
  const stale = { record_id: 'recCoffee', 食物: '美式咖啡', 所属餐次: [{ id: 'mCoffee' }], 实际份量: 210, 份量单位: 'g', '实际重量（g）': 210, '热量录入（kcal）': 252, '碳水录入（g）': 25.2, '纤维录入（g）': 2.1, 估算方式: ['其他估算'], 备注: `${autoNote}（加餐 2026-12-03 10:20）；原文「热美式咖啡210g」→ 未收录，按通用默认值估算；待补条目后重跑可校正` };
  const coffee = meal('mCoffee', '加餐', '10:20', '热美式咖啡 210g');
  const rerun = withDetailRows(planFoods({ meals: [coffee], catalog: realCatalog, details: [stale] }), { catalog: realCatalog, fallback: true });
  assert.deepEqual(rerun.details, []);
  assert.equal(rerun.updates.length, 1);
  assert.equal(rerun.updates[0].id, 'recCoffee');
  // 只写变化的字段：热量 42 / 碳水 8.4 / 纤维 0、备注改成饮品；重量、份量、估算方式没变不写。
  assert.deepEqual(rerun.updates[0].fields, { '热量录入（kcal）': 42, '碳水录入（g）': 8.4, '蛋白质录入（g）': 0.6, '脂肪录入（g）': 0.4, '纤维录入（g）': 0, 备注: `${autoNote}（加餐 2026-12-03 10:20）；原文「热美式咖啡210g」→ 未收录，按饮品默认值估算；待补条目后重跑可校正` });
  // 把更新套回去再跑：表里仍是那 1 行，一字不差，不再写。
  const after = { ...stale, ...rerun.updates[0].fields };
  const again = withDetailRows(planFoods({ meals: [coffee], catalog: realCatalog, details: [after] }), { catalog: realCatalog, fallback: true });
  assert.deepEqual([again.details, again.updates], [[], []]);
});

test('同一餐里同一种食物只保留一条（12-09 验收）：连写切出的重叠候选按原文位置合并、未写份量的重复提到不另计；位置分开、都带份量的两次进食照旧两条', () => {
  // 12-03 加餐「热美式咖啡 210g」：目录里「美式咖啡」带别名「热美式」，词表把一段文字切成「热美式」+「咖啡210g」，两条都匹配到美式咖啡，曾多算一条默认份量的。
  // 单前缀的现在由 splitRun 整段命中不切（见下一条测试）；双前缀「大杯热美式咖啡」只剥一层仍会切，留在这里当去重兑底的夹例。
  const americano = { record_id: 'recCoffee', 食物名称: '美式咖啡', 别名: '热美式、冰美式、黑咖啡、美式', 每份单位: 'g', '每份重量（g）': 1, '每100g能量（kcal）': 1, '每100g碳水（g）': 0 };
  const stocked = [...realCatalog, americano];
  const planned = planFoods({ meals: [
    meal('mOver', '加餐', '10:20', '大杯热美式咖啡210g'), meal('mAlone', '加餐', '10:20', '热美式'), meal('mTwice', '午餐', '12:00', '两个鸡蛋 鸡蛋100g'),
    meal('mRice', '晚餐', '18:00', '米饭 米饭 米饭'), meal('mShadow', '加餐', '15:00', '咖啡210g 咖啡'), meal('mSauce', '早餐', '07:30', '鸡蛋酱 30g 鸡蛋酱 20g'),
  ], catalog: stocked });
  const byId = Object.fromEntries(planned.plans.map((plan) => [plan.meal.id, plan]));
  const brief = (plan) => plan.resolved.map((item) => [item.名称, item.份量, item.单位, item.grams, item.entry?.食物名称 ?? null]);
  // 1. 「大杯热美式」[0,5) 与「咖啡」[5,7) 首尾相接：同一段文字切出来的两个候选，合并成带份量的那条——恰好 1 项 210 g；丢掉的进未解析，不进待补条目。
  assert.deepEqual(brief(byId.mOver), [['咖啡', 210, 'g', 210, '美式咖啡']]);
  assert.deepEqual([byId.mOver.unparsed, byId.mOver.unmatched], [[{ 名称: '大杯热美式', 原文: '大杯热美式', 原因: '与相邻片段「咖啡210g」重叠，已合并' }], []]);
  // 2. 单独的「热美式」不因为去重被干掉：1 项，默认份量 100 g。
  assert.deepEqual(brief(byId.mAlone), [['美式', 1, '份', 100, '美式咖啡']]);
  assert.deepEqual([byId.mAlone.unparsed, byId.mAlone.unmatched], [[], []]);
  // 3. 「两个鸡蛋 鸡蛋100g」是两个独立片段（[2,4) 与 [5,7) 不相接）、都带份量：两次进食，2 项都留。
  assert.deepEqual(brief(byId.mTwice), [['鸡蛋', 2, '个', 110.8, '鸡蛋'], ['鸡蛋', 100, 'g', 100, '鸡蛋']]);
  assert.deepEqual([byId.mTwice.unparsed, byId.mTwice.unmatched], [[], []]);
  // 4. 「米饭 米饭 米饭」三段不相接、都没写份量：默认份量是估算，重复提到不叠加——只留第一条；待补条目只列一次。
  const repeated = { 名称: '米饭', 原文: '米饭', 原因: '与「米饭」是同一种食物，未写份量，不另计' };
  assert.deepEqual(brief(byId.mRice), [['米饭', 1, '份', 100, null]]);
  assert.deepEqual([byId.mRice.unparsed, byId.mRice.unmatched, pendingEntries({ plans: [byId.mRice] })], [[repeated, repeated], ['米饭'], [{ 名称: '米饭', category: '主食' }]]);
  // 5. 「咖啡210g 咖啡」位置分开，但第二条没写份量、同组已有带份量的：不另计，1 项 210 g。
  assert.deepEqual(brief(byId.mShadow), [['咖啡', 210, 'g', 210, '美式咖啡']]);
  assert.deepEqual(byId.mShadow.unparsed, [{ 名称: '咖啡', 原文: '咖啡', 原因: '与「咖啡210g」是同一种食物，未写份量，不另计' }]);
  // 6. 「鸡蛋酱 30g 鸡蛋酱 20g」位置分开、都带份量：两次进食照旧两条（上一条测试里两条兜底行各自就地更新也照旧）。
  assert.deepEqual(brief(byId.mSauce), [['鸡蛋酱', 30, 'g', 30, null], ['鸡蛋酱', 20, 'g', 20, null]]);
  assert.deepEqual(byId.mSauce.unparsed, []);
  // 建明细与餐次备注：合并的那餐只有 1 条明细（挂条目、按条目营养），未解析一行写明合并了哪段；丢掉的不进「待补条目」。
  const full = withDetailRows(planned, { catalog: stocked, fallback: true });
  assert.deepEqual(full.details.filter((item) => item.meal.id === 'mOver').map((item) => [item.fields.食物, item.fields['实际重量（g）'], item.fields['热量录入（kcal）'], item.fields.常吃食物, item.fields.备注]),
    [['美式咖啡', 210, 2.1, [{ id: 'recCoffee' }], `${autoNote}（加餐 2026-12-03 10:20）；原文「咖啡210g」→ 美式咖啡，称重`]]);
  assert.deepEqual(full.notes.filter((item) => ['mOver', 'mRice', 'mShadow'].includes(item.meal.id)).map((item) => item.fields['豆包原文或备注']), [
    '血糖仪事件备注（加餐 10:20）：大杯热美式咖啡210g\n未解析（份量未知或量词无法换算）：大杯热美式（与相邻片段「咖啡210g」重叠，已合并）',
    '血糖仪事件备注（晚餐 18:00）：米饭 米饭 米饭\n未解析（份量未知或量词无法换算）：米饭（与「米饭」是同一种食物，未写份量，不另计）、米饭（与「米饭」是同一种食物，未写份量，不另计）\n待补条目（未收录，已按类别默认值建明细；补条目后重跑可校正）：米饭',
    '血糖仪事件备注（加餐 15:00）：咖啡210g 咖啡\n未解析（份量未知或量词无法换算）：咖啡（与「咖啡210g」是同一种食物，未写份量，不另计）',
  ]);
  assert.deepEqual(pendingEntries(full).map((item) => item.名称), ['米饭', '鸡蛋酱']);
});

test('认领兜底行也按匹配到的条目名（12-09）：旧行写的是「美式咖啡」、这次解析成「咖啡」（都匹配到美式咖啡），就地更新那一行而不是跳过；营养、成本、估算方式、备注全部按条目重算', () => {
  const americano = { record_id: 'recCoffee', 食物名称: '美式咖啡', 别名: '热美式、冰美式、黑咖啡、美式', 每份单位: 'g', '每份重量（g）': 1, '最近购入价（元）': 30, '包装净重（g）': 1000, '每100g能量（kcal）': 1, '每100g碳水（g）': 0, 营养资料来源: '包装营养成分表' };
  const catalog = [...realCatalog, americano];
  // 上次按兜底建的行：食物写原名「美式咖啡」，210 g，饮品默认值 42 kcal，没挂条目。
  const stale = { record_id: 'recCoffee', 食物: '美式咖啡', 所属餐次: [{ id: 'mAdopt' }], 实际份量: 210, 份量单位: 'g', '实际重量（g）': 210, '热量录入（kcal）': 42, '碳水录入（g）': 8.4, '纤维录入（g）': 0, 估算方式: ['其他估算'], 备注: `${autoNote}（加餐 2026-12-03 10:20）；原文「热美式咖啡210g」→ 未收录，按饮品默认值估算；待补条目后重跑可校正` };
  // 这次备注只写「咖啡 210g」：解析名是「咖啡」，匹配到美式咖啡。按解析名认不到旧行（咖啡 ≠ 美式咖啡），按条目名认到；否则会因键「美式咖啡|210」已存在而跳过，旧行永远停在「未收录」。
  const firstNote = '血糖仪事件备注（加餐 10:20）：咖啡 210g\n待补条目（未收录，已按类别默认值建明细；补条目后重跑可校正）：咖啡';
  const rerun = withDetailRows(planFoods({ meals: [meal('mAdopt', '加餐', '10:20', '咖啡 210g', firstNote)], catalog, details: [stale] }), { catalog, fallback: true });
  assert.deepEqual(rerun.details, []);
  assert.deepEqual(rerun.updates.map((item) => item.id), ['recCoffee']);
  // 挂上条目后营养、成本、估算方式、备注全部按条目重算：210 × 1 kcal/100 g = 2.1、碳水 0；成本 30 元 × 210 / 1000 g = 6.3；估算方式按条目来源记包装标签；
  // 条目没有的纤维写 null 清掉；重量/份量没变不写。条目随之进入查价范围。
  assert.deepEqual(rerun.updates[0].fields, { 常吃食物: [{ id: 'recCoffee' }], '热量录入（kcal）': 2.1, '碳水录入（g）': 0, '纤维录入（g）': null, '本次成本（元）': 6.3, 估算方式: ['包装标签'], 备注: `${autoNote}（加餐 2026-12-03 10:20）；原文「咖啡210g」→ 美式咖啡，称重` });
  assert.deepEqual([rerun.notes.map((item) => item.fields['豆包原文或备注']), pendingEntries(rerun), touchedEntries(rerun).map((row) => row.食物名称)], [['血糖仪事件备注（加餐 10:20）：咖啡 210g'], [], ['美式咖啡']]);
  // 套用更新再跑：那一行已挂条目、键「美式咖啡|210」已在，不新建、不更新、不改备注——幂等。
  const after = { ...stale, ...rerun.updates[0].fields };
  const again = withDetailRows(planFoods({ meals: [meal('mAdopt', '加餐', '10:20', '咖啡 210g', '血糖仪事件备注（加餐 10:20）：咖啡 210g')], catalog, details: [after] }), { catalog, fallback: true });
  assert.deepEqual([again.details, again.updates, again.notes], [[], [], []]);
});

test('连写不切开（12-09）：去掉热/冰/常温/冰镇/大杯/中杯/小杯前缀后整段就是词表里的词就不切——热拿铁咖啡 / 冰美式咖啡 / 热美式咖啡 各 1 项；单独写的拿铁、美式咖啡照旧', () => {
  const americano = { record_id: 'recCoffee', 食物名称: '美式咖啡', 别名: '热美式、冰美式、黑咖啡、美式', 每份单位: 'g', '每份重量（g）': 1, '每100g能量（kcal）': 1, '每100g碳水（g）': 0 };
  const catalog = [...realCatalog, americano];
  const planned = planFoods({ meals: [
    meal('mLatte', '加餐', '15:00', '热拿铁咖啡'), meal('mIced', '加餐', '15:10', '冰美式咖啡'), meal('mHot', '加餐', '10:20', '热美式咖啡210g'),
    meal('mLatteOnly', '加餐', '15:00', '拿铁'), meal('mAmericanoOnly', '加餐', '15:10', '美式咖啡'),
  ], catalog });
  const byId = Object.fromEntries(planned.plans.map((plan) => [plan.meal.id, plan]));
  const brief = (plan) => plan.resolved.map((item) => [item.名称, item.份量, item.单位, item.grams, item.entry?.食物名称 ?? null]);
  // 热拿铁咖啡：以前切成「热拿铁」+「咖啡」两条（两种食物）；现在整段一个词，没条目按饮品默认值估——拿铁按 120 kcal/100 ml，一杯 300 ml = 360 kcal。
  assert.deepEqual([brief(byId.mLatte), byId.mLatte.unparsed, byId.mLatte.unmatched], [[['拿铁咖啡', 1, '份', 100, null]], [], ['拿铁咖啡']]);
  const latte = withDetailRows(planned, { catalog, fallback: true }).details.find((item) => item.meal.id === 'mLatte').fields;
  assert.deepEqual([latte.食物, latte.实际份量, latte.份量单位, latte['实际重量（g）'], latte['热量录入（kcal）'], latte.估算方式], ['拿铁咖啡', 300, 'ml', 300, 360, ['其他估算']]);
  assert.deepEqual(brief(byId.mIced), [['美式咖啡', 1, '份', 100, '美式咖啡']]);
  // 12-03 加餐的真实写法：整段一词，直接就是美式咖啡 210 g，不再多出「热美式」那条默认份量的；也没有要合并的。
  assert.deepEqual([brief(byId.mHot), byId.mHot.unparsed, byId.mHot.unmatched], [[['美式咖啡', 210, 'g', 210, '美式咖啡']], [], []]);
  assert.deepEqual(brief(byId.mLatteOnly), [['拿铁', 1, '份', 100, null]]);
  assert.deepEqual(brief(byId.mAmericanoOnly), [['美式咖啡', 1, '份', 100, '美式咖啡']]);
});

test('旧自动明细缺蛋白质/脂肪/纤维录入时重跑只补空字段，不改已有快照', () => {
  const eggCatalog = [{ record_id: 'recEgg2', 食物名称: '鸡蛋', 别名: null, 每份单位: '个', '每份重量（g）': 55.4, '每100g能量（kcal）': 143, '每100g蛋白质（g）': 12.6, '每100g脂肪（g）': 9.9, '每100g碳水（g）': 1.3, '每100g膳食纤维（g）': 0, 营养资料来源: '包装营养成分表' }];
  const m = meal('mEggFill', '早餐', '08:00', '一个鸡蛋');
  const stale = { record_id: 'recOldEgg', 食物: '鸡蛋', 所属餐次: [{ id: 'mEggFill' }], 常吃食物: [{ id: 'recEgg2' }], 实际份量: 1, 份量单位: '个', '实际重量（g）': 55.4, '热量录入（kcal）': 79.22, '碳水录入（g）': 0.72, '纤维录入（g）': null, 估算方式: ['包装标签'], 备注: `${autoNote}（早餐 2026-12-03 08:00）；原文「一个 鸡蛋」→ 鸡蛋，常吃食物每个 55.4 g` };
  const plan = withDetailRows(planFoods({ meals: [m], catalog: eggCatalog, details: [stale] }), { catalog: eggCatalog, fallback: true });
  assert.deepEqual(plan.details, []);
  assert.deepEqual(plan.updates.map((item) => [item.id, item.fields]), [['recOldEgg', { '蛋白质录入（g）': 7, '脂肪录入（g）': 5.5, '纤维录入（g）': 0 }]]);
});

test('称重覆盖进兜底明细（半条鱼 120g 按 120 g）；拌蔬菜未收录按蔬菜默认值建明细', () => {
  const fishMeal = meal('mFish', '午餐', '12:11', '半条鱼 120g');
  const fishPlan = withDetailRows(planFoods({ meals: [fishMeal], catalog }), { catalog, fallback: true });
  const fish = fishPlan.details[0].fields;
  assert.deepEqual([fish.食物, fish.实际份量, fish.份量单位, fish['实际重量（g）'], fish['热量录入（kcal）'], fish['蛋白质录入（g）'], fish['脂肪录入（g）'], fish['碳水录入（g）'], fish['纤维录入（g）'], fish.估算方式],
    ['鱼', 0.5, '条', 120, 120, 20.4, 2.4, 1.2, 0, ['其他估算']]);
  const vegMeal = meal('mVeg', '晚餐', '19:59', '然后是拌蔬菜');
  const vegPlan = withDetailRows(planFoods({ meals: [vegMeal], catalog }), { catalog, fallback: true });
  const veg = vegPlan.details[0].fields;
  assert.deepEqual([veg.食物, veg.实际份量, veg.份量单位, veg['实际重量（g）'], veg['热量录入（kcal）'], veg['碳水录入（g）'], veg['蛋白质录入（g）'], veg['脂肪录入（g）'], veg['纤维录入（g）'], veg.估算方式],
    ['拌蔬菜', 1, '份', 100, 30, 4.5, 1.5, 0.3, 1.5, ['其他估算']]);
});

test('餐次既无热量也无食物备注时默认按 500 kcal 估算（其他估算）；有热量或有食物备注时不触发默认 500', () => {
  assert.deepEqual(mealEnergyFields({ note: '', energy: null }), { '整餐热量录入（kcal）': 500, '热量来源': ['其他估算'] });
  assert.deepEqual(mealEnergyFields({ note: '   ', energy: 0 }), { '整餐热量录入（kcal）': 500, '热量来源': ['其他估算'] });
  assert.deepEqual(mealEnergyFields({ note: '蛋白 20g', energy: null }), { '整餐热量录入（kcal）': 500, '热量来源': ['其他估算'] });
  assert.deepEqual(mealEnergyFields({ note: '', energy: 360 }), { '整餐热量录入（kcal）': 360, '热量来源': ['豆包估算'], '热量区间下限（kcal）': null, '热量区间上限（kcal）': null });
  assert.deepEqual(mealEnergyFields({ note: '200ml 纯牛奶', energy: null }), {});
});

test('回归修复：nutritionOf 无克重回退与不写 0 营养、同餐合法重复相同食物、空数组等价与 planPrices 日期缓存', async () => {
  // grams 为 null 时：有每份营养按每份*×份量回退；无每份营养返回全 null，绝不算成 0。
  const perServingEntry = { record_id: 'recServe', 食物名称: '未知克重餐', '每100g能量（kcal）': 200, '每份热量（kcal）': 150, '每份碳水（g）': 20, '每份纤维（g）': 3 };
  assert.deepEqual(nutritionOf({ 份量: 2, grams: null }, perServingEntry), { kcal: 300, carb: 40, fiber: 6, prot: null, fat: null });
  const noServingEntry = { record_id: 'recNoServe', 食物名称: '散装无份重', '每100g能量（kcal）': 200, '每100g碳水（g）': 30 };
  assert.deepEqual(nutritionOf({ 份量: 2, grams: null }, noServingEntry), { kcal: null, carb: null, fiber: null, prot: null, fat: null });
  // 匹配到条目但量词无法换算克重（如「2 碟」）且无每份营养时，不生成全 0 营养脏明细。
  const dishPlan = withDetailRows(planFoods({ meals: [meal('mDish', '晚餐', '18:00', '散装无份重 2 碟')], catalog: [noServingEntry] }), { catalog: [noServingEntry], fallback: true });
  assert.deepEqual(dishPlan.details, []);

  // 同餐合法重复相同食物（位置分开、重量相同）：首次建 2 条，重跑消费 2 条幂等。
  const dupMeal = meal('mDup', '早餐', '08:00', '鸡蛋 2 个，鸡蛋 2 个');
  const dupFirst = withDetailRows(planFoods({ meals: [dupMeal], catalog }), { catalog, fallback: true });
  assert.equal(dupFirst.details.length, 2);
  const dupExisting = dupFirst.details.map((item, idx) => ({ record_id: `recDup${idx}`, ...item.fields }));
  const dupRerun = withDetailRows(planFoods({ meals: [dupMeal], catalog, details: dupExisting }), { catalog, fallback: true });
  assert.deepEqual([dupRerun.details.length, dupRerun.updates.length], [0, 0]);

  // changedFields 将空数组 [] 与 null 视为等价（不因 常吃食物: [] vs null 触发无意义更新）。
  const staleWithEmptyArray = {
    record_id: 'recEmptyArr', 食物: '美式咖啡', 所属餐次: [{ id: 'mEmpty' }], 常吃食物: [], 实际份量: 210, 份量单位: 'g', '实际重量（g）': 210,
    '热量录入（kcal）': 42, '碳水录入（g）': 8.4, '蛋白质录入（g）': 0.6, '脂肪录入（g）': 0.4, '纤维录入（g）': 0, 估算方式: ['其他估算'],
    备注: `${autoNote}（加餐 2026-12-03 10:20）；原文「热美式咖啡210g」→ 未收录，按饮品默认值估算；待补条目后重跑可校正`,
  };
  const emptyRerun = withDetailRows(planFoods({ meals: [meal('mEmpty', '加餐', '10:20', '热美式咖啡 210g')], catalog: realCatalog, details: [staleWithEmptyArray] }), { catalog: realCatalog, fallback: true });
  assert.deepEqual([emptyRerun.details.length, emptyRerun.updates.length], [0, 0]);

  // planPrices 缓存 xinfadiLatestDate：不传 date 查多个生鲜食物时，仅请求一次 limit=1 最新日期。
  let latestCalls = 0;
  const fetchImpl = async (_url, options) => {
    const body = Object.fromEntries(options.body.entries());
    if (body.limit === '1') {
      latestCalls += 1;
      return { text: async () => JSON.stringify({ list: [{ pubDate: '2026-12-03 00:00:00' }] }) };
    }
    return { text: async () => JSON.stringify({ list: [{ prodName: body.prodName, specInfo: '普通', lowPrice: '1', avgPrice: '2', highPrice: '3', unitInfo: '斤', pubDate: '2026-12-03 00:00:00' }] }) };
  };
  await planPrices([{ 食物名称: '洋葱' }, { 食物名称: '土豆' }, { 食物名称: '黄瓜' }], { priceRows: [], fetchImpl });
  assert.equal(latestCalls, 1);
});
