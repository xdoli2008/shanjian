import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogLexicon, categoryDefaults, categoryFallback, categoryOf, extractNutrition, gramsFor, inferCategory, isNutritionWord, matchFood, newEntryFields, normalizeName, normalizeUnit, nutritionFor, parseFoods, resolveGrams, unitGrams } from './food-parse.mjs';

const brief = ({ 名称, 份量, 单位, 重量g }) => [名称, 份量, 单位, 重量g];
// 没有区间、不是约数的热量：estimate 的固定形状。
const exact = { low: null, high: null, hedged: false };
const catalog = [
  { record_id: 'a', 食物名称: '散牧散养水牛酸奶', 别名: '散养水牛酸奶', 每份单位: '杯', '每份重量（g）': 120 },
  { record_id: 'b', 食物名称: '糖学友咸乳酪夹心餐包', 别名: null, 每份单位: '个', '每份重量（g）': 48 },
  { record_id: 'c', 食物名称: '糖友厨房乳清蛋白威化（清新柠檬味）', 别名: '糖学友乳清蛋白威化', 每份单位: '支', '每份重量（g）': 12 },
  { record_id: 'd', 食物名称: '森昀100%黑巧克力', 别名: null, 每份单位: '袋', '每份重量（g）': 5 },
  { record_id: 'e', 食物名称: '鸡蛋', 别名: null, 每份单位: '个', '每份重量（g）': 55.4 },
  { record_id: 'f', 食物名称: '真空免煮水果甜玉米段', 别名: '水果甜玉米段', 每份单位: '段', '每份重量（g）': 60 },
  { record_id: 'g', 食物名称: '十色糙米', 别名: null, 每份单位: 'g', '每份重量（g）': 1 },
  { record_id: 'h', 食物名称: '西红柿', 别名: null, 每份单位: 'g', '每份重量（g）': 1 },
  { record_id: 'i', 食物名称: '生可可粉', 别名: null, 每份单位: 'g', '每份重量（g）': 1 },
  { record_id: 'j', 食物名称: '冷冻虾仁', 别名: null, 每份单位: '份', '每份重量（g）': 100 },
  { record_id: 'k', 食物名称: 'A牌饼干', 别名: null, 每份单位: '包', '每份重量（g）': 30 },
  { record_id: 'l', 食物名称: 'B牌饼干', 别名: null, 每份单位: '包', '每份重量（g）': 30 },
];

test('解析主人写过的八种份量写法，份量在前在后、带不带单位都认', () => {
  const { items, unparsed } = parseFoods('洋葱55g大蒜8g金针菇54g杂粮饭40');
  assert.deepEqual(items.map(brief), [['洋葱', 55, 'g', 55], ['大蒜', 8, 'g', 8], ['金针菇', 54, 'g', 54], ['杂粮饭', 40, 'g', 40]]);
  assert.deepEqual(unparsed, []);
  assert.deepEqual(parseFoods('5g 生可可粉 5g 紫苏籽油').items.map(brief), [['生可可粉', 5, 'g', 5], ['紫苏籽油', 5, 'g', 5]]);
  assert.deepEqual(parseFoods('一个西红柿').items.map(brief), [['西红柿', 1, '个', 150]]);
  assert.deepEqual(parseFoods('两个煮鸡蛋').items.map(brief), [['鸡蛋', 2, '个', 110]]);
  assert.deepEqual(parseFoods('半个散养水牛酸奶').items.map(brief), [['水牛酸奶', 0.5, '个', 60]]);
  assert.deepEqual(parseFoods('一个甜玉米段').items.map(brief), [['甜玉米段', 1, '个', 60]]);
  assert.deepEqual(parseFoods('威化饼干 1 个').items.map(brief), [['威化饼干', 1, '个', 12]]);
  assert.deepEqual(parseFoods('杂粮饭40').items.map(brief), [['杂粮饭', 40, 'g', 40]]);
  // 12-02 的写法：「+」分隔、份数在前没单位按个、毫升当克、公斤/斤/两换算。整斤的肉和鱼超过单项 500 g 上限，进未解析而不是照单全收。
  const mixed = parseFoods('9 颗蓝莓 + 2 煮鸡蛋 + 120 g 散牧水牛酸奶，熟杂粮饭 50 g + 6 虾仁，1斤3两瘦肉 250毫升豆浆 1斤半带鱼');
  assert.deepEqual(mixed.items.map(brief), [['蓝莓', 9, '颗', 15.3], ['鸡蛋', 2, '个', 110], ['水牛酸奶', 120, 'g', 120], ['杂粮饭', 50, 'g', 50], ['虾仁', 6, '个', 51], ['豆浆', 250, '毫升', 250]]);
  assert.deepEqual(mixed.unparsed.map(({ 名称, 原因 }) => [名称, 原因]), [['瘦肉', '重量超出合理范围（650 g）'], ['带鱼', '重量超出合理范围（750 g）']]);
});

test('半、一个半、大约/左右这类修饰：半按 ×0.5，修饰词忽略，只写名字的按一份估算，含糊份量进未解析而不是丢掉', () => {
  const { items, unparsed } = parseFoods('2026-12-03 09:25 饮食/早餐：大约 2 个苹果、鸡蛋一个半，西红柿一个半。一杯酸奶左右');
  assert.deepEqual(items.map(brief), [['苹果', 2, '个', 300], ['鸡蛋', 1.5, '个', 82.5], ['西红柿', 1.5, '个', 225], ['酸奶', 1, '杯', 120]]);
  assert.deepEqual(unparsed, []);
  // 只写名字没写份量是常态（2026-12-06 起不再逐项称重）：按一份估算并标 默认份量，依据写明；带「少量/一些」的仍进未解析。
  const snacks = parseFoods('1 支威化 + 咸乳酪餐包 + 少量胡萝卜丝 + 原味鸡胸 + 再来 2 个');
  assert.deepEqual(snacks.items.map(brief), [['威化', 1, '支', 12], ['咸乳酪餐包', 1, '份', 100], ['鸡胸', 1, '份', 100]]);
  assert.ok(snacks.items.slice(1).every((item) => item.默认份量 && item.依据.startsWith('份量按默认值估算，主人未写克数：')));
  assert.deepEqual(snacks.unparsed.map(({ 名称, 原因 }) => [名称, 原因]), [['胡萝卜丝', '份量含糊（少量/一些）'], ['', '只有份量没有食物名']]);
  assert.deepEqual(parseFoods('100%黑巧克力 2 块，森昀100%黑巧克力一袋').items.map((item) => item.名称), ['100%黑巧克力', '森昀100%黑巧克力']);
  assert.equal(parseFoods('100%黑巧克力 2 块').items[0].份量, 2);
  assert.equal(parseFoods('').items.length, 0);
  assert.equal(parseFoods(null).items.length, 0);
});

test('量词→克重表可配置：具体食物 > 品类 > 通用兜底，每一行都写明来源假设', () => {
  for (const row of unitGrams) assert.ok(row.source && row.grams > 0, JSON.stringify(row));
  assert.equal(gramsFor('个', { food: '虾仁' }).grams, 8.5);
  assert.equal(gramsFor('个', { category: '蛋', food: '鸡蛋' }).grams, 55);
  assert.equal(gramsFor('个', { category: '蔬菜', food: '洋葱' }).grams, 150);
  assert.equal(gramsFor('个', {}).grams, 100);
  assert.equal(gramsFor('杯', { category: '饮品', food: '咖啡' }).grams, 250);
  assert.equal(gramsFor('杯', { food: '酸奶' }).grams, 120);
  assert.equal(gramsFor('碟'), null);
  assert.equal(categoryOf('煮鸡蛋'), '蛋');
  assert.equal(categoryOf('热美式咖啡'), '饮品');
  assert.equal(categoryOf('蓝莓'), '水果');
  assert.equal(categoryOf('未知东西'), '其他');
  // 匹配到常吃食物时，个数优先套条目的每份重量：「一个威化」= 一支 12 g；散装条目（每份 1 g）和「份」不套。
  assert.equal(resolveGrams({ 份量: 1, 单位: '个' }, catalog[2]).grams, 12);
  assert.equal(resolveGrams({ 份量: 0.5, 单位: '个' }, catalog[0]).grams, 60);
  assert.equal(resolveGrams({ 份量: 1, 单位: '个' }, catalog[7]).grams, 150);
  assert.equal(resolveGrams({ 份量: 6, 单位: '个' }, catalog[9]).grams, 51);
  assert.equal(resolveGrams({ 份量: 1, 单位: '支' }, catalog[0]).grams, 15);
  assert.deepEqual(resolveGrams({ 份量: null, 单位: null }, catalog[0]), { grams: null, basis: '缺份量' });
  assert.equal(resolveGrams({ 份量: 1.5, 单位: '斤' }, null).grams, 750);
});

test('名称匹配：精确 > 别名 > 包含 > 字序，并列最高分算歧义', () => {
  const hit = (name) => { const { row, method, candidates } = matchFood(name, catalog); return [row?.食物名称 ?? null, method, candidates]; };
  assert.deepEqual(hit('生可可粉'), ['生可可粉', '精确', []]);
  assert.deepEqual(hit('散养水牛酸奶'), ['散牧散养水牛酸奶', '精确', []]);
  assert.deepEqual(hit('煮鸡蛋'), ['鸡蛋', '包含', []]);
  assert.deepEqual(hit('威化饼干'), ['糖友厨房乳清蛋白威化（清新柠檬味）', '包含', []]);
  assert.deepEqual(hit('咸奶酪味餐包'), ['糖学友咸乳酪夹心餐包', '字序', []]);
  assert.deepEqual(hit('百分百黑巧'), ['森昀100%黑巧克力', '包含', []]);
  assert.deepEqual(hit('甜玉米段'), ['真空免煮水果甜玉米段', '包含', []]);
  assert.deepEqual(hit('饼干'), [null, '歧义', ['A牌饼干', 'B牌饼干']]);
  assert.deepEqual(hit('芹菜'), [null, null, []]);
  assert.deepEqual(hit('鸡'), [null, null, []]);
  assert.equal(normalizeName('咸奶酪味餐包'), '咸乳酪餐包');
  assert.equal(normalizeName('百分之百黑巧'), '100%黑巧克力');
  // 「小番茄/大西红柿」与「西红柿」、「鸡蛋酱/牛肉丸」与「鸡蛋/牛肉」是不同食品：只差小/大前缀或带产品后缀的不算包含，要精确或别名。
  assert.deepEqual(hit('水牛的酸奶'), ['散牧散养水牛酸奶', '精确', []]);
  assert.equal(normalizeName('水牛的酸奶'), '水牛酸奶');
  assert.deepEqual(hit('小西红柿'), [null, null, []]);
  assert.deepEqual(hit('大西红柿'), [null, null, []]);
  assert.deepEqual(hit('鸡蛋酱'), [null, null, []]);
  assert.deepEqual(hit('鸡蛋卷'), [null, null, []]);
});

test('主人 12-04 的三条真实备注：语气词、分数份儿、营养总计段、无分隔符连写', () => {
  const breakfast = parseFoods('134g 西红柿。两个煮鸡蛋，两个黄花鱼丸，一杯散养水牛的酸奶，一个甜玉米段');
  assert.deepEqual(breakfast.items.map(brief), [['西红柿', 134, 'g', 134], ['鸡蛋', 2, '个', 110], ['黄花鱼丸', 2, '个', 30], ['水牛酸奶', 1, '杯', 120], ['甜玉米段', 1, '个', 60]]);
  assert.deepEqual([breakfast.unparsed, breakfast.total, breakfast.nutritionSource], [[], null, null]);
  const lunch = parseFoods('5 只虾 一个奥尔良鸡排。 嗯 1/3 份儿包菜。 四个小番茄 100g 杂粮饭。烤鹰嘴豆 6 粒');
  assert.deepEqual(lunch.items.map(brief), [['虾', 5, '只', 50], ['奥尔良鸡排', 1, '个', 100], ['包菜', 0.333, '份', 33.3], ['小番茄', 4, '个', 60], ['杂粮饭', 100, 'g', 100], ['鹰嘴豆', 6, '粒', 3]]);
  assert.deepEqual([lunch.unparsed, lunch.total], [[], null]);
  const dinner = parseFoods('甜玉米鸡蛋酱罗马生菜5只虾仁洋葱青椒黄瓜鸡胸肉杏鲍菇370 kcal蛋白48g碳水26g');
  // 9 项：连写的名字按词表拆开，份量「5只」归虾仁（按量词亲和），没写份量的按一份估，总计段抽走不当食物。
  assert.deepEqual(dinner.items.map(brief), [['甜玉米', 1, '份', 100], ['鸡蛋酱', 1, '份', 100], ['罗马生菜', 1, '份', 100], ['虾仁', 5, '只', 42.5], ['洋葱', 1, '份', 100], ['青椒', 1, '份', 100], ['黄瓜', 1, '份', 100], ['鸡胸肉', 1, '份', 100], ['杏鲍菇', 1, '份', 100]]);
  assert.deepEqual([dinner.unparsed, dinner.total, dinner.nutritionSource], [[], { kcal: 370, prot: 48, carb: 26, fat: null }, 'note-total']);
  assert.ok(dinner.items.every((item) => item.默认份量 || item.名称 === '虾仁'));
  const names = [breakfast, lunch, dinner].flatMap((meal) => meal.items.map((item) => item.名称));
  for (const bad of ['嗯', '儿包菜', '碳水', '蛋白', 'kcal', '水牛的酸奶']) assert.ok(!names.includes(bad), bad);
  assert.ok(dinner.items.every((item) => item.份量 <= 20));
});

test('营养总计段：分隔符、顺序、大小写不限；以热量值为锚，没有热量值时「蛋白 48 g」不当营养抽；标签前紧贴汉字不算', () => {
  assert.deepEqual(extractNutrition('热量 370 千卡 / 蛋白质 48 g / 碳水 26 g / 脂肪12g 洋葱'), { text: '  /   /   /   洋葱', total: { kcal: 370, prot: 48, carb: 26, fat: 12 }, estimate: exact });
  assert.deepEqual(extractNutrition('370Kcal 碳水化合物 26 克 蛋白 48克').total, { kcal: 370, prot: 48, carb: 26, fat: null });
  assert.deepEqual(extractNutrition('总蛋白 30g 净碳水 20g 370kcal'), { text: '     ', total: { kcal: 370, prot: 30, carb: 20, fat: null }, estimate: exact });
  assert.deepEqual(extractNutrition('鸡蛋蛋白 2 个 48g'), { text: '鸡蛋蛋白 2 个 48g', total: null, estimate: null });
  assert.equal(extractNutrition('蛋白 48 g').total, null);
  // 有热量值但「蛋白 2 个」没带克数：按食物（蛋清）保留，不抽。
  const withAnchor = parseFoods('鸡蛋 2 个 蛋白 2 个 370 kcal');
  assert.deepEqual(withAnchor.items.map(brief), [['鸡蛋', 2, '个', 110], ['蛋白', 2, '个', 110]]);
  assert.deepEqual(withAnchor.total, { kcal: 370, prot: null, carb: null, fat: null });
});

test('整餐热量区间与约数：550–650 / 550~650 / 550 到 650 取中位并记上下限；约/大概/~/左右 开头结尾的是估算；上限不再被当成单值', () => {
  const range = { text: ' ', total: { kcal: 600, prot: null, carb: null, fat: null }, estimate: { low: 550, high: 650, hedged: true } };
  for (const note of ['550~650 kcal', '550 到 650 kcal', '550至650千卡', '热量 550~650', '能量 550-650 千卡']) assert.deepEqual(extractNutrition(note), range, note);
  assert.deepEqual(extractNutrition('晚餐 550–650 kcal'), { ...range, text: '晚餐  ' });
  const about = (note) => extractNutrition(note).estimate;
  for (const note of ['约 600 kcal', '大概600大卡', '~600 kcal', '600 kcal 左右', '估计有 600 千卡']) assert.deepEqual(about(note), { low: null, high: null, hedged: true }, note);
  assert.deepEqual(about('370 kcal蛋白48g碳水26g'), exact);
  // 克数区间、既没单位也没标签的区间不是热量。
  assert.deepEqual(extractNutrition('鸡蛋 2 个 550-650 g').total, null);
  assert.equal(extractNutrition('550-650').total, null);
  // 简述型备注（2026-12-05 起早午餐只写吃了啥加大致热量）：「午餐」「中午」「约」不是食物，「和」分开并列的两样，匹配不到的只列名。
  const vague = parseFoods('中午吃了炒菜和米饭，约 600 kcal');
  assert.deepEqual([vague.items.map(brief), vague.unparsed, vague.total, vague.estimate], [[['炒菜', 1, '份', 100], ['米饭', 1, '份', 100]], [], { kcal: 600, prot: null, carb: null, fat: null }, { low: null, high: null, hedged: true }]);
  assert.deepEqual(parseFoods('奥尔良鸡排 杂粮饭，约 600 kcal').items.map(brief), [['奥尔良鸡排', 1, '份', 100], ['杂粮饭', 1, '份', 100]]);
  // 只写了热量：什么食物都解析不出来，也不报错。
  assert.deepEqual([parseFoods('550–650 kcal').items, parseFoods('约 600 kcal').items, parseFoods('大概600大卡').unparsed], [[], [], []]);
  assert.deepEqual(parseFoods('午餐 5 只虾').items.map(brief), [['虾', 5, '只', 50]]);
  assert.deepEqual(parseFoods('鸡蛋 2 个和酸奶 1 杯').items.map(brief), [['鸡蛋', 2, '个', 110], ['酸奶', 1, '杯', 120]]);
});

test('回归：结构化写法、纯总计无食物名、完全无法解析（返回空并列出原因）、口语助词', () => {
  assert.deepEqual(parseFoods('洋葱55g大蒜8g').items.map(brief), [['洋葱', 55, 'g', 55], ['大蒜', 8, 'g', 8]]);
  const onlyTotal = parseFoods('370 kcal 蛋白48g 碳水26g 脂肪12g');
  assert.deepEqual([onlyTotal.items, onlyTotal.unparsed, onlyTotal.total, onlyTotal.nutritionSource], [[], [], { kcal: 370, prot: 48, carb: 26, fat: 12 }, 'note-total']);
  const junk = parseFoods('嗯 啊 大概 ??? 2 个');
  assert.deepEqual([junk.items, junk.total], [[], null]);
  assert.deepEqual(junk.unparsed.map(({ 名称, 原因 }) => [名称, 原因]), [['', '只有份量没有食物名']]);
  assert.deepEqual(parseFoods('1 / 3 份 包菜').items.map(brief), [['包菜', 0.333, '份', 33.3]]);
  assert.deepEqual(parseFoods('吃了两个鸡蛋 喝了一杯酸奶 鸡蛋两个 黄瓜一根').items.map(brief), [['鸡蛋', 2, '个', 110], ['酸奶', 1, '杯', 120], ['鸡蛋', 2, '个', 110], ['黄瓜', 1, '根', 100]]);
});

test('合理性检查：超过 20 份/个/只，或单个重量超过 500 g（看单个不看合计），判为解析失败而不是照单全收', () => {
  assert.deepEqual(parseFoods('鸡蛋 277 只').unparsed.map(({ 名称, 原因 }) => [名称, 原因]), [['鸡蛋', '份数超出合理范围（277 只）']]);
  assert.deepEqual(parseFoods('鸡蛋 277 只').items, []);
  // 重量上限看单个：西瓜 6 个（每个 150 g，合计 900 g）合法；称重的 3 公斤排骨、按份计超过 20 的花生照旧拦。
  const lot = parseFoods('西瓜 6 个 3公斤排骨 25 份花生');
  assert.deepEqual(lot.items.map(brief), [['西瓜', 6, '个', 900]]);
  assert.deepEqual(lot.unparsed.map(({ 名称, 原因 }) => [名称, 原因]), [['排骨', '重量超出合理范围（3000 g）'], ['花生', '份数超出合理范围（25 份）']]);
  assert.equal(parseFoods('蓝莓 20 颗').items.length, 1);
  assert.deepEqual(parseFoods('鸡蛋 20 只').items.map(brief), [['鸡蛋', 20, '只', 2000]]);
  assert.deepEqual(parseFoods('鸡蛋 21 只').unparsed.map(({ 名称, 原因 }) => [名称, 原因]), [['鸡蛋', '份数超出合理范围（21 只）']]);
  assert.equal(parseFoods('西红柿 500g').items[0].重量g, 500);
  assert.deepEqual(parseFoods('西红柿 501g').unparsed.map(({ 名称, 原因 }) => [名称, 原因]), [['西红柿', '重量超出合理范围（501 g）']]);
});

test('新建常吃食物：营养值取成分表通用值并写明来源，散装口径与主人建的条目一致，价格留空', () => {
  assert.equal(nutritionFor('鸡胸').name, '鸡胸肉');
  assert.equal(nutritionFor('美式咖啡').per100.energy, 1);
  assert.equal(nutritionFor('未知东西'), null);
  const entry = newEntryFields('鸡胸', { date: '2026-12-04' });
  assert.equal(entry['食物名称'], '鸡胸肉');
  assert.equal(entry['别名'], '鸡胸、鸡胸脯肉、鸡胸脯');
  assert.deepEqual([entry['每份单位'], entry['每份重量（g）'], entry['每份热量（kcal）'], entry['每100g能量（kcal）'], entry['每100g碳水（g）']], ['g', 1, 1.18, 118, 0.6]);
  assert.match(entry['营养资料来源'], /中国食物成分表（第6版）鸡胸脯肉/);
  assert.match(entry['来源和备注'], /自动新建（2026-12-04）.*价格待补/);
  assert.equal('最近购入价（元）' in entry, false);
  const unknown = newEntryFields('未知东西');
  assert.equal(unknown['每100g能量（kcal）'], null);
  assert.match(unknown['营养资料来源'], /待补/);
});

test('回归（12-05 晚餐、12-06 午餐的脏数据）：数值在前的「47.6g蛋白」一律当营养抽走、不以热量值为锚，不再被当成食物去匹配「乳清蛋白威化」', () => {
  const five = { kcal: 418, prot: 47.6, carb: 37.7, fat: 7.9, fiber: 5.85 };
  const dirty = parseFoods('418kcal,47.6g蛋白,7.9g脂肪,37.7g碳水,5.85g膳食纤维');
  assert.deepEqual([dirty.items, dirty.unparsed, dirty.total, dirty.nutritionSource, dirty.estimate], [[], [], five, 'note-total', exact]);
  // 逗号换成空格、单位大小写、总/净前缀、克都一样；连写段按开头元素定读法：「蛋白48g碳水26g」仍是标签在前，两种读法混写也各归各位。
  assert.deepEqual(extractNutrition('418kcal 47.6 G 蛋白质 7.9g 脂肪 37.7克 碳水化合物 5.85g 净膳食纤维').total, five);
  assert.deepEqual(extractNutrition('370kcal蛋白48g 37.7g碳水 脂肪12g').total, { kcal: 370, prot: 48, carb: 37.7, fat: 12 });
  assert.equal(extractNutrition('蛋白48g碳水26g').total, null);
  // 「咖喱鸡腿」若库中没有则进 unmatched：这里只看解析——只写名字的按一份估，营养五项齐全。
  const curry = parseFoods('咖喱鸡腿  418kcal,47.6g蛋白,7.9g脂肪,37.7g碳水,5.85g膳食纤维');
  assert.deepEqual(curry.items.map(brief), [['咖喱鸡腿', 1, '份', 100]]);
  assert.ok(curry.items[0].默认份量);
  assert.deepEqual([curry.unparsed, curry.total, curry.nutritionSource, curry.estimate], [[], five, 'note-total', exact]);
  // 「总热量」的「总」跟着热量走，不再残留成一条叫「总」的假食物（12-06「徐福烩饭」）。
  const rice = parseFoods('徐福烩饭\n总热量：475 kcal总蛋白质：40.6 g总脂肪：19.6 g总碳水：27.9 g');
  assert.deepEqual([rice.items.map(brief), rice.unparsed, rice.total, rice.nutritionSource], [[['徐福烩饭', 1, '份', 100]], [], { kcal: 475, prot: 40.6, carb: 27.9, fat: 19.6 }, 'note-total']);
  // 同类前缀「摄入/合计/小计/总计」跟着标签走：只写名字就成项之后，掉下来的前缀字会变成假食物，所以一并抽走并在匹配阶段丢弃。
  assert.deepEqual(extractNutrition('摄入热量：475 kcal 合计蛋白质 40.6 g').total, { kcal: 475, prot: 40.6, carb: null, fat: null });
  assert.deepEqual(parseFoods('徐福烩饭 摄入热量：475 kcal').items.map(brief), [['徐福烩饭', 1, '份', 100]]);
  // 没有热量锚：数值在前的单项也收进 nutrition（kcal 为 null，不算总计；只写名字的照旧按一份估）；标签在前的没有锚照旧不抽。
  const loose = parseFoods('洋葱55g 47.6g蛋白 5.85g 膳食纤维 300mg钠 咖喱鸡腿');
  assert.deepEqual(loose.items.map(brief), [['洋葱', 55, 'g', 55], ['咖喱鸡腿', 1, '份', 100]]);
  assert.deepEqual([loose.unparsed, loose.total, loose.nutritionSource, loose.estimate], [[], { kcal: null, prot: 47.6, carb: null, fat: null, fiber: 5.85, sodium: 300 }, null, exact]);
  assert.deepEqual(extractNutrition('蛋白48g 37.7g碳水').total, { kcal: null, prot: null, carb: 37.7, fat: null });
  // 营养词后面接汉字的是食物（「10g蛋白粉」「3克钠盐」）；只认第一个值；钠按毫克记（「1.2g钠」→ 1200）。
  assert.deepEqual(extractNutrition('10g蛋白粉 47.6g蛋白 3克钠盐 300mg钠 1.2g钠').total, { kcal: null, prot: 47.6, carb: null, fat: null, sodium: 300 });
  assert.deepEqual(extractNutrition('370kcal 钠 1.2g').total, { kcal: 370, prot: null, carb: null, fat: null, sodium: 1200 });
  assert.deepEqual(parseFoods('10g蛋白粉 47.6g蛋白').items.map(brief), [['蛋白粉', 10, 'g', 10]]);
});

test('营养词本身不进匹配：「蛋白」曾按「包含」命中「乳清蛋白威化」；只由营养词组成的候选词直接丢弃，带其他字的（蛋白威化/蛋白粉）照旧', () => {
  const hit = (name) => { const { row, method, candidates } = matchFood(name, catalog); return [row?.食物名称 ?? null, method, candidates]; };
  for (const word of ['蛋白', '蛋白质', '总蛋白', '净碳水', '脂肪', '膳食纤维', '热量', '能量', '千卡', 'kcal', 'KCAL', '卡路里', '总', '净', '合计', '摄入']) assert.deepEqual(hit(word), [null, null, []], word);
  assert.deepEqual(hit('蛋白威化'), ['糖友厨房乳清蛋白威化（清新柠檬味）', '包含', []]);
  assert.deepEqual(hit('蛋白粉'), [null, null, []]);
  assert.deepEqual(hit('鸡蛋蛋白'), ['鸡蛋', '包含', []]);
});

test('12-05/12-06 其余真实备注：只写名字的按一份估、半根/毫升、颗粒个连写照旧；重量上限看单个；候选词首尾标点剥掉', () => {
  // 事件表摄入热量（13.9）是事件表的列，不进备注：裸食物名按一份估，依据写明是默认估算（匹配到条目后由 food-import 按每份重量重算）。
  const konjac = parseFoods('卫龙魔芋丝');
  assert.deepEqual([konjac.items.map(brief), konjac.items[0].默认份量, konjac.items[0].依据, konjac.unparsed, konjac.total],
    [[['卫龙魔芋丝', 1, '份', 100]], true, '份量按默认值估算，主人未写克数：默认每份 100 g：通用兜底：一份按 100 g', [], null]);
  const tomato = parseFoods('三颗小番茄，纳豆，200ml 牛奶 半根香蕉');
  assert.deepEqual(tomato.items.map(brief), [['小番茄', 3, '颗', 45], ['纳豆', 1, '份', 100], ['牛奶', 200, 'ml', 200], ['香蕉', 0.5, '根', 50]]);
  assert.deepEqual([tomato.unparsed, tomato.total, tomato.nutritionSource], [[], null, null]);
  // 4 个番茄按蔬菜每个 150 g 合计 600 g：上限看单个（150 g）不看合计，整条保留；解析层用通用表，匹配到「西红柿 每个 130 g」后由 food-import 重算成 520 g。
  const mixed = parseFoods('4 个番茄 4 个小蓝莓 100g 的手撕包菜 一个新疆烤包子');
  assert.deepEqual(mixed.items.map(brief), [['番茄', 4, '个', 600], ['小蓝莓', 4, '个', 6.8], ['手撕包菜', 100, 'g', 100], ['新疆烤包子', 1, '个', 100]]);
  assert.deepEqual([mixed.unparsed, mixed.total], [[], null]);
  assert.deepEqual(parseFoods('3 个小番茄 20 粒鹰嘴豆 一个盐烧乳酪面包').items.map(brief), [['小番茄', 3, '个', 45], ['鹰嘴豆', 20, '粒', 10], ['盐烧乳酪面包', 1, '个', 120]]);
  // 候选词首尾的标点不是名称：解析时剥掉，匹配前 normalizeName 也剥。
  assert.deepEqual(parseFoods('「鸡蛋」 2 个、4 个小蓝莓。').items.map(({ 名称, 份量, 单位 }) => [名称, 份量, 单位]), [['鸡蛋', 2, '个'], ['小蓝莓', 4, '个']]);
  const hit = (name) => { const { row, method } = matchFood(name, catalog); return [row?.食物名称 ?? null, method]; };
  assert.deepEqual([hit('鸡蛋、'), hit('，鸡蛋'), hit('（鸡蛋）'), hit('「鸡蛋」')], [['鸡蛋', '精确'], ['鸡蛋', '精确'], ['鸡蛋', '精确'], ['鸡蛋', '精确']]);
});

test('封闭集合白名单 + 开放集合兜底（解析层）：营养词/量词/语气词/纯数字标点命中即剥离，其余候选词一律当食物，不按词表判「是不是食物」', () => {
  // 12-08 主人吃的目录里没有的东西：三条都照常成项，不因为词表/常吃食物里没有就丢。
  const tai = parseFoods('今天吃了鲷鱼烧和一个不存在的菜');
  assert.deepEqual([tai.items.map(brief), tai.unparsed], [[['鲷鱼烧', 1, '份', 100], ['不存在菜', 1, '个', 150]], []]);
  assert.deepEqual([tai.items[0].默认份量, tai.items[1].默认份量], [true, undefined]);
  assert.deepEqual(parseFoods('一根烤肠 一份炒青菜').items.map(brief), [['烤肠', 1, '根', 100], ['炒青菜', 1, '份', 100]]);
  assert.deepEqual(parseFoods('奇亚籽布丁 100g').items.map(brief), [['奇亚籽布丁', 100, 'g', 100]]);
  // 封闭集合就这些：今天/明天/最后/吃个/喝杯 是语气词，串/升/L 是量词，kJ/钙/糖 是营养词——剥离后不进食物也不进未解析。
  assert.deepEqual(parseFoods('最后 2 串烤串 0.5L 牛奶').items.map(brief), [['烤串', 2, '串', 200], ['牛奶', 0.5, 'l', 500]]);
  assert.deepEqual(parseFoods('明天吃个提拉米苏，再加一杯杨枝甘露').items.map(brief), [['提拉米苏', 1, '份', 100], ['杨枝甘露', 1, '杯', 120]]);
  // 「喝杯豆浆」的无数字量词不算份量：名字剥干净后按只写名字的默认份量估（1 份），不丢。
  assert.deepEqual(parseFoods('喝了杯豆浆').items.map(brief), [['豆浆', 1, '份', 100]]);
  // 开头的量词后面只剩一个字的（碗汤）不剥，免得「盒饭」「碗面」这类真名字被削。
  assert.deepEqual(parseFoods('吃了个苹果，来碗汤，盒饭，碗面').items.map((item) => item.名称), ['苹果', '碗汤', '盒饭', '碗面']);
  // kJ 按 0.239 换算成 kcal（带不带「热量」标签都认）；钙、糖 数值在前也抽走；没有单位的 kcal 原值不动。
  assert.deepEqual(extractNutrition('热量 500 kJ 300mg钙 10g糖').total, { kcal: 120, prot: null, carb: null, fat: null, calcium: 300, sugar: 10 });
  assert.equal(extractNutrition('500kJ').total.kcal, 120);
  assert.equal(extractNutrition('418kcal').total.kcal, 418);
  assert.equal(extractNutrition('热量 475 千卡').total.kcal, 475);
  for (const word of ['kJ', 'KJ', '钙', '糖', '总']) assert.ok(isNutritionWord(word), word);
  for (const word of ['白糖', '蛋白粉', '糖果', '奶糖', '黑糖']) assert.ok(!isNutritionWord(word), word);
  // 「10g糖」是营养字段不建项；「白糖 5g」是食物照建。
  const sugar = parseFoods('咖啡 10g糖 白糖 5g');
  assert.deepEqual([sugar.items.map(brief), sugar.total], [[['咖啡', 1, '份', 100], ['白糖', 5, 'g', 5]], { kcal: null, prot: null, carb: null, fat: null, sugar: 10 }]);
});

test('类别默认值：十四类每 100 g 营养与惯例份量成表；按关键字推断类别，推断不了的落通用；兜底份量只写名字按惯例、写了份量按量词', () => {
  // 2026-12-09 起补了饮品、调味/酱料两类（咖啡/可乐/魔芋制品不再落通用；酱/汁/膏/油/醋/盐归调味/酱料）；12-08 再补坚果/油脂/豆制品/汤羹。
  assert.deepEqual(Object.keys(categoryDefaults), ['肉类', '水产', '主食', '蔬菜', '水果', '乳制品', '零食', '饮品', '调味/酱料', '坚果', '油脂', '豆制品', '汤羹', '通用']);
  for (const { per100, portion } of Object.values(categoryDefaults)) {
    assert.ok(per100.energy > 0 && per100.protein >= 0 && per100.fat >= 0 && per100.carbs >= 0 && per100.fiber >= 0 && portion.grams > 0, JSON.stringify(per100));
    // 能量与三大营养素大致自洽：4×(蛋白+碳水) + 9×脂肪 ≈ 能量（±25%）。
    assert.ok(Math.abs((4 * (per100.protein + per100.carbs) + 9 * per100.fat) / per100.energy - 1) < 0.25, JSON.stringify(per100));
    assert.ok(['g', 'ml', '份'].includes(portion.单位));
  }
  assert.deepEqual([categoryDefaults.肉类.per100, categoryDefaults.肉类.portion, categoryDefaults.乳制品.portion, categoryDefaults.零食.portion],
    [{ energy: 200, protein: 18, fat: 13, carbs: 1, fiber: 0 }, { 份量: 1, 单位: '份', grams: 80 }, { 份量: 200, 单位: 'ml', grams: 200 }, { 份量: 1, 单位: '份', grams: 30 }]);
  // 类别推断：按关键字粗分，常见食物名各归其类；单字词的前瞻排除牛奶/包菜/樱桃番茄/杏鲍菇这类陷阱。
  const infer = (names, category) => assert.deepEqual(names.filter((name) => inferCategory(name) !== category), [], category);
  infer(['鲷鱼烧', '黄花鱼丸', '酸菜鱼', '虾仁', '蟹棒', '花蛤'], '水产');
  infer(['烤肠', '咖喱鸡腿', '牛排', '排骨', '鸡翅', '糖醋排骨', '鱼香肉丝', '煮鸡蛋'], '肉类');
  infer(['炒青菜', '包菜', '小番茄', '樱桃番茄', '圣女果', '杏鲍菇', '青椒', '黄瓜', '鹰嘴豆', '罗马生菜'], '蔬菜');
  infer(['米饭', '徐福烩饭', '鸡蛋灌饼', '水饺', '汤圆', '奶黄包', '芝士面包', '香蕉饼', '玉米'], '主食');
  infer(['小蓝莓', '香蕉', '西瓜', '牛油果', '榴莲', '菠萝', '百香果'], '水果');
  infer(['牛奶', '羊奶', '酸奶', '奶酪', '椰奶'], '乳制品');
  // 豆浆 12-08 起归豆制品（不是乳制品）。
  infer(['豆浆'], '豆制品');
  infer(['奇亚籽布丁', '饼干', '薯片', '蛋糕', '鸡蛋卷', '牛轧糖', '冰激凌', '坚果', '威化'], '零食');
  infer(['提拉米苏'], '通用');
  // 咖啡/可乐/茶/魔芋制品 2026-12-09 起归饮品（低卡），不再落通用。
  infer(['美式咖啡', '可乐', '魔芋丝', '杨枝甘露'], '饮品');
  assert.equal(categoryOf('未知东西'), '其他');
  // 兜底：只写名字的按类别惯例份量；写了份量且换得出克重的保留量词克重；量词换不出的（碟）退到惯例份量。营养 = 每 100 g × 克重，两位小数。
  const pick = ({ category, 份量, 单位, grams, defaultPortion, nutrition }) => ({ category, 份量, 单位, grams, defaultPortion, nutrition });
  assert.deepEqual(pick(categoryFallback(parseFoods('鲷鱼烧').items[0])), { category: '水产', 份量: 1, 单位: '份', grams: 80, defaultPortion: true, nutrition: { kcal: 80, carb: 0.8, fiber: 0, prot: 13.6, fat: 1.6 } });
  assert.deepEqual(pick(categoryFallback(parseFoods('奇亚籽布丁 100g').items[0])), { category: '零食', 份量: 100, 单位: 'g', grams: 100, defaultPortion: false, nutrition: { kcal: 450, carb: 60, fiber: 3, prot: 7, fat: 20 } });
  assert.deepEqual(pick(categoryFallback(parseFoods('牛奶').items[0])), { category: '乳制品', 份量: 200, 单位: 'ml', grams: 200, defaultPortion: true, nutrition: { kcal: 130, carb: 9.6, fiber: 0, prot: 6.6, fat: 7.2 } });
  assert.deepEqual(pick(categoryFallback(parseFoods('纳豆 2 碟').items[0])), { category: '蔬菜', 份量: 1, 单位: '份', grams: 100, defaultPortion: true, nutrition: { kcal: 30, carb: 4.5, fiber: 1.5, prot: 1.5, fat: 0.3 } });
  assert.equal(categoryFallback(parseFoods('一根烤肠').items[0]).grams, 100);
  assert.equal(categoryDefaults[inferCategory('不存在菜')].portion.grams, 100);
});

test('不丢：任何备注里食物条数（items + 有名字的未解析）不少于明显可识别的食物名数；语气词、营养词、量词、数字标点一个都不算食物', () => {
  const fixtures = [
    ['今天吃了鲷鱼烧和一个不存在的菜', 2], ['一根烤肠 一份炒青菜', 2], ['奇亚籽布丁 100g', 1],
    ['鲷鱼烧', 1], ['纳豆', 1], ['卫龙魔芋丝', 1], ['咖喱鸡腿', 1], ['奥尔良鸡排 杂粮饭，约 600 kcal', 2],
    ['洋葱青椒黄瓜鸡胸肉杏鲍菇', 5], ['甜玉米鸡蛋酱罗马生菜5只虾仁洋葱青椒黄瓜鸡胸肉杏鲍菇370 kcal蛋白48g碳水26g', 9],
    ['中午吃了炒菜和米饭，约 600 kcal', 2], ['134g 西红柿。两个煮鸡蛋，两个黄花鱼丸，一杯散养水牛的酸奶，一个甜玉米段', 5],
    ['明天吃个提拉米苏，再加一杯杨枝甘露', 2], ['最后 2 串烤串 0.5L 牛奶 500kJ 300mg钙', 2], ['喝了杯豆浆', 1],
    ['418kcal,47.6g蛋白,7.9g脂肪,37.7g碳水,5.85g膳食纤维', 0], ['嗯 啊 大概 ??? 2 个', 0], ['550–650 kcal', 0], ['', 0], [null, 0],
  ];
  for (const [note, foods] of fixtures) {
    const { items, unparsed } = parseFoods(note);
    const kept = items.length + unparsed.filter((item) => item.名称 && !isNutritionWord(item.名称)).length;
    assert.ok(kept >= foods, `${note}：保留 ${kept} 项，应不少于 ${foods}`);
    for (const item of [...items, ...unparsed]) {
      if (!item.名称) continue;
      assert.ok(!isNutritionWord(item.名称) && !/^(?:今天|明天|昨天|最后|然后|还有|嗯|啊|呃|了|的|约|左右|吃个|喝杯)$/.test(item.名称), `${note}：「${item.名称}」不是食物`);
    }
  }
});

test('类别推断后缀优先：鸡蛋酱/果酱按「酱」归调味/酱料（不按鸡归肉、不按果归水果），粉蒸肉按「肉」归肉类（不按粉归主食）；咖啡/可乐/魔芋制品归饮品', () => {
  assert.equal(inferCategory('鸡蛋酱'), '调味/酱料');
  assert.equal(inferCategory('粉蒸肉'), '肉类');
  assert.equal(inferCategory('果酱'), '调味/酱料');
  assert.equal(inferCategory('美式咖啡'), '饮品');
  assert.equal(inferCategory('可乐'), '饮品');
  assert.equal(inferCategory('魔芋丝'), '饮品');
  // 同类：以「油/醋/盐/汁」结尾的归调味/酱料；饮品先于调味——橙汁/柠檬茶/杨枝甘露/魔芋制品是饮品不是酱汁。
  // 「油」只认结尾：蚝油/酱油是调味，橄榄油是油脂（油就是油），油条不是（落通用）；「骨」单字也算肉类（大骨/骨汤）。
  const table = { 酱油: '调味/酱料', 橄榄油: '油脂', 苹果醋: '调味/酱料', 鸡汁: '调味/酱料', 蚝油: '调味/酱料', 味精: '调味/酱料', 油条: '通用', 热美式咖啡: '饮品', 茶: '饮品', 橙汁: '饮品', 柠檬茶: '饮品', 杨枝甘露: '饮品', 卫龙魔芋丝: '饮品', 大骨: '肉类' };
  for (const [name, category] of Object.entries(table)) assert.equal(inferCategory(name), category, name);
  // 后缀判不出才扫子串：鱼香肉丝（「丝」不是任何一类的结尾）仍按「肉」归肉类；圣女果以「果」结尾但有「(?<!圣女)」的排除，落回蔬菜；判不出落通用。
  assert.equal(inferCategory('鱼香肉丝'), '肉类');
  assert.equal(inferCategory('圣女果'), '蔬菜');
  assert.equal(inferCategory('提拉米苏'), '通用');
});

test('饮品/调味默认值：每 100 g 与惯例份量成表；写了克数/毫升的用原文重量，只写名字按 300 ml / 15 g；「一杯」按量词表的饮品杯', () => {
  assert.deepEqual([categoryDefaults.饮品.per100, categoryDefaults.饮品.portion], [{ energy: 20, protein: 0.3, fat: 0.2, carbs: 4, fiber: 0 }, { 份量: 300, 单位: 'ml', grams: 300 }]);
  assert.deepEqual([categoryDefaults['调味/酱料'].per100, categoryDefaults['调味/酱料'].portion], [{ energy: 150, protein: 4, fat: 10, carbs: 10, fiber: 1 }, { 份量: 15, 单位: 'g', grams: 15 }]);
  const pick = (item) => { const { category, 份量, 单位, grams, defaultPortion, nutrition } = categoryFallback(item); return { category, 份量, 单位, grams, defaultPortion, nutrition }; };
  // 魔芋丝 15g ≈ 3 kcal；鸡蛋酱 30g = 45 kcal；果酱 20g = 30 kcal；粉蒸肉 200g 按肉类 = 400 kcal。
  assert.deepEqual(pick(parseFoods('魔芋丝 15g').items[0]), { category: '饮品', 份量: 15, 单位: 'g', grams: 15, defaultPortion: false, nutrition: { kcal: 3, carb: 0.6, fiber: 0, prot: 0.04, fat: 0.03 } });
  assert.deepEqual(pick(parseFoods('鸡蛋酱 30g').items[0]), { category: '调味/酱料', 份量: 30, 单位: 'g', grams: 30, defaultPortion: false, nutrition: { kcal: 45, carb: 3, fiber: 0.3, prot: 1.2, fat: 3 } });
  assert.deepEqual([categoryFallback(parseFoods('果酱 20g').items[0]).category, categoryFallback(parseFoods('果酱 20g').items[0]).nutrition.kcal], ['调味/酱料', 30]);
  assert.deepEqual([categoryFallback(parseFoods('粉蒸肉 200g').items[0]).category, categoryFallback(parseFoods('粉蒸肉 200g').items[0]).nutrition.kcal], ['肉类', 400]);
  // 12-03 加餐「美式咖啡 210g」：原文写了 210 g 就按 210（不是默认 300 ml）→ 42 kcal；只写名字按饮品惯例 300 ml ≈ 60 kcal（不是通用的 360）。
  assert.deepEqual(pick(parseFoods('美式咖啡 210g').items[0]), { category: '饮品', 份量: 210, 单位: 'g', grams: 210, defaultPortion: false, nutrition: { kcal: 42, carb: 8.4, fiber: 0, prot: 0.63, fat: 0.42 } });
  assert.deepEqual(pick(parseFoods('美式咖啡').items[0]), { category: '饮品', 份量: 300, 单位: 'ml', grams: 300, defaultPortion: true, nutrition: { kcal: 60, carb: 12, fiber: 0, prot: 0.9, fat: 0.6 } });
  // 「一杯美式咖啡」带了量词：解析层用量词表的饮品「杯」250 g（既有口径，见上一条测试的 gramsFor 断言）= 50 kcal；类别是饮品不是通用。
  const cup = parseFoods('一杯美式咖啡').items[0];
  assert.deepEqual([cup.名称, cup.份量, cup.单位, cup.重量g, categoryFallback(cup).category, categoryFallback(cup).nutrition.kcal], ['美式咖啡', 1, '杯', 250, '饮品', 50]);
  // 调味/酱料只写名字按 15 g（22.5 kcal）。
  assert.deepEqual(pick(parseFoods('酱油').items[0]), { category: '调味/酱料', 份量: 15, 单位: 'g', grams: 15, defaultPortion: true, nutrition: { kcal: 22.5, carb: 1.5, fiber: 0.15, prot: 0.6, fat: 1.5 } });
});

test('坚果/油脂/豆制品/汤羹四类：每 100 g 与惯例份量成表；腰果/奶油/麻婆豆腐/番茄蛋汤按新类估，不再落水果/调味/蔬菜/肉类', () => {
  assert.deepEqual([categoryDefaults.坚果.per100, categoryDefaults.坚果.portion], [{ energy: 600, protein: 20, fat: 50, carbs: 20, fiber: 8 }, { 份量: 20, 单位: 'g', grams: 20 }]);
  assert.deepEqual([categoryDefaults.油脂.per100, categoryDefaults.油脂.portion], [{ energy: 900, protein: 0, fat: 100, carbs: 0, fiber: 0 }, { 份量: 10, 单位: 'g', grams: 10 }]);
  assert.deepEqual([categoryDefaults.豆制品.per100, categoryDefaults.豆制品.portion], [{ energy: 90, protein: 8, fat: 5, carbs: 3, fiber: 1 }, { 份量: 100, 单位: 'g', grams: 100 }]);
  assert.deepEqual([categoryDefaults.汤羹.per100, categoryDefaults.汤羹.portion], [{ energy: 50, protein: 2, fat: 2, carbs: 5, fiber: 0.5 }, { 份量: 300, 单位: 'ml', grams: 300 }]);
  const pick = (item) => { const { category, 份量, 单位, grams, defaultPortion, nutrition } = categoryFallback(item); return { category, 份量, 单位, grams, defaultPortion, nutrition }; };
  // 腰果以「果」结尾但是坚果（坚果行排在水果前）；奶油以「油」结尾但是油脂（油脂行排在调味前）；麻婆豆腐剥掉「麻婆」后按「豆腐」归豆制品（原来按「豆」落蔬菜 60 kcal）。
  assert.deepEqual(pick(parseFoods('腰果 20g').items[0]), { category: '坚果', 份量: 20, 单位: 'g', grams: 20, defaultPortion: false, nutrition: { kcal: 120, carb: 4, fiber: 1.6, prot: 4, fat: 10 } });
  assert.deepEqual(pick(parseFoods('奶油 10g').items[0]), { category: '油脂', 份量: 10, 单位: 'g', grams: 10, defaultPortion: false, nutrition: { kcal: 90, carb: 0, fiber: 0, prot: 0, fat: 10 } });
  assert.deepEqual(pick(parseFoods('麻婆豆腐 200g').items[0]), { category: '豆制品', 份量: 200, 单位: 'g', grams: 200, defaultPortion: false, nutrition: { kcal: 180, carb: 6, fiber: 2, prot: 16, fat: 10 } });
  // 「一碗番茄蛋汤」：碗按汤羹类的 300 g（不是通用 250 g，也不是按「蛋」落肉类）→ 150 kcal；只写名字按 300 ml。
  assert.deepEqual(pick(parseFoods('一碗番茄蛋汤').items[0]), { category: '汤羹', 份量: 1, 单位: '碗', grams: 300, defaultPortion: false, nutrition: { kcal: 150, carb: 15, fiber: 1.5, prot: 6, fat: 6 } });
  assert.deepEqual(pick(parseFoods('腰果').items[0]), { category: '坚果', 份量: 20, 单位: 'g', grams: 20, defaultPortion: true, nutrition: { kcal: 120, carb: 4, fiber: 1.6, prot: 4, fat: 10 } });
  assert.equal(gramsFor('碗', { category: '汤羹', food: '番茄蛋汤' }).grams, 300);
  // 关键词：坚果/油脂/豆制品各归其类；汤/羹/煲/炖只认结尾（煲仔饭/汤面照旧归主食）。「坚果」这个词本身留在零食行；酱油/蚝油是酱不是油。
  const table = {
    核桃: '坚果', 开心果: '坚果', 花生: '坚果', 杏仁: '坚果', 瓜子: '坚果', 南瓜子: '坚果', 榛子: '坚果', 松子: '坚果', 巴旦木: '坚果', 夏威夷果: '坚果', 碧根果: '坚果', 坚果: '零食', 花生酱: '调味/酱料',
    黄油: '油脂', 猪油: '油脂', 植物油: '油脂', 花生油: '油脂', 橄榄油: '油脂', 菜籽油: '油脂', 芝麻油: '油脂', 香油: '油脂', 酱油: '调味/酱料', 蚝油: '调味/酱料', 芝麻酱: '调味/酱料',
    豆干: '豆制品', 豆皮: '豆制品', 腐竹: '豆制品', 豆花: '豆制品', 臭豆腐: '豆制品', 豆浆: '豆制品', 纳豆: '蔬菜', 鹰嘴豆: '蔬菜', 四季豆: '蔬菜',
    番茄蛋汤: '汤羹', 银耳羹: '汤羹', 排骨煲: '汤羹', 紫菜汤: '汤羹', 煲仔饭: '主食', 汤面: '主食', 奶油蘑菇汤: '汤羹',
  };
  for (const [name, category] of Object.entries(table)) assert.equal(inferCategory(name), category, name);
});

test('「粉」的歧义：胡椒/辣椒/蒜/五香/孜然/咖喱/姜/花椒/肉桂/鸡精 + 粉 归调味/酱料，米粉/面粉/土豆粉/红薯粉/玉米粉/河粉/粉丝照旧归主食', () => {
  const table = {
    胡椒粉: '调味/酱料', 辣椒粉: '调味/酱料', 蒜粉: '调味/酱料', 五香粉: '调味/酱料', 孜然粉: '调味/酱料', 咖喱粉: '调味/酱料', 姜粉: '调味/酱料', 花椒粉: '调味/酱料', 肉桂粉: '调味/酱料', 鸡精粉: '调味/酱料',
    米粉: '主食', 面粉: '主食', 土豆粉: '主食', 红薯粉: '主食', 玉米粉: '主食', 河粉: '主食', 粉丝: '主食', 藕粉: '主食', 生可可粉: '主食',
  };
  for (const [name, category] of Object.entries(table)) assert.equal(inferCategory(name), category, name);
  // 「胡椒粉 2g」原来按「粉」落主食；现在是调味/酱料 3 kcal。
  const [item] = parseFoods('胡椒粉 2g').items;
  assert.deepEqual([item.名称, item.重量g, categoryFallback(item).category, categoryFallback(item).nutrition], ['胡椒粉', 2, '调味/酱料', { kcal: 3, carb: 0.2, fiber: 0.02, prot: 0.08, fat: 0.2 }]);
});

test('抽/精归调味/酱料：生抽/老抽/鸡精/味精/蚝油/豆瓣酱；鸡精不因为含「鸡」落肉类，带鸡的菜名照旧是肉类', () => {
  for (const name of ['生抽', '老抽', '鸡精', '味精', '蚝油', '豆瓣酱']) assert.equal(inferCategory(name), '调味/酱料', name);
  // 「鸡精 3g」原来按「鸡」落肉类；现在是调味/酱料 4.5 kcal。
  const [item] = parseFoods('鸡精 3g').items;
  assert.deepEqual([item.名称, item.重量g, categoryFallback(item).category, categoryFallback(item).nutrition], ['鸡精', 3, '调味/酱料', { kcal: 4.5, carb: 0.3, fiber: 0.03, prot: 0.12, fat: 0.3 }]);
  assert.equal(inferCategory('鸡腿'), '肉类');
  assert.equal(inferCategory('奥尔良鸡排'), '肉类');
});

test('菜名前缀不影响分类：鱼香茄子按「茄子」归蔬菜（不按「鱼」归水产）、麻婆豆腐按「豆腐」归豆制品；剥掉后不足两个字或剥空的用原词判', () => {
  const table = {
    鱼香茄子: '蔬菜', 宫保鸡丁: '肉类', 干煸四季豆: '蔬菜', 蒜蓉生菜: '蔬菜', 凉拌黄瓜: '蔬菜', 小炒黄牛肉: '肉类', 黑椒牛柳: '肉类', 照烧鸡腿饭: '主食', 孜然羊肉: '肉类', 咖喱牛肉饭: '主食',
    // 剥掉只剩一个字或剥空的用原词：红烧肉/水煮鱼/糖醋鱼/香辣蟹/咖喱粉/孜然粉/咖喱/孜然。
    红烧肉: '肉类', 水煮鱼: '水产', 糖醋鱼: '水产', 香辣蟹: '水产', 咖喱粉: '调味/酱料', 孜然粉: '调味/酱料', 咖喱: '通用', 孜然: '通用',
  };
  for (const [name, category] of Object.entries(table)) assert.equal(inferCategory(name), category, name);
  // 「鱼香茄子 150g」→ 蔬菜 45 kcal（原来按「鱼」落水产）。
  const [item] = parseFoods('鱼香茄子 150g').items;
  assert.deepEqual([item.名称, item.重量g, categoryFallback(item).category, categoryFallback(item).nutrition.kcal], ['鱼香茄子', 150, '蔬菜', 45]);
});

test('白水类能量 0（复用饮品类别）；奶茶/奶昔/拿铁归饮品但按 120 kcal/100 ml，一杯 300 ml ≈ 360 kcal；苏打水/椰子水/柠檬水照旧按饮品默认值', () => {
  const pick = (item) => { const { category, 份量, 单位, grams, per100, nutrition } = categoryFallback(item); return { category, 份量, 单位, grams, per100, nutrition }; };
  const water = { energy: 0, protein: 0, fat: 0, carbs: 0, fiber: 0 };
  assert.deepEqual(pick(parseFoods('白水 300ml').items[0]), { category: '饮品', 份量: 300, 单位: 'ml', grams: 300, per100: water, nutrition: { kcal: 0, carb: 0, fiber: 0, prot: 0, fat: 0 } });
  // 纯净水经 normalizeName 去掉「纯」后是「净水」；只写名字按饮品的 300 ml。
  for (const name of ['白水', '纯净水', '矿泉水', '冰水', '温水']) assert.equal(categoryFallback(parseFoods(name).items[0]).nutrition.kcal, 0, name);
  // 一杯奶茶：量词表的饮品「杯」250 g 是咖啡/茶的口径，奶茶/奶昔/拿铁按 300 ml；类别仍是饮品（以「茶」结尾）。
  const milkTea = { energy: 120, protein: 2.0, fat: 3.0, carbs: 22.0, fiber: 0 };
  assert.deepEqual(pick(parseFoods('一杯奶茶').items[0]), { category: '饮品', 份量: 1, 单位: '杯', grams: 300, per100: milkTea, nutrition: { kcal: 360, carb: 66, fiber: 0, prot: 6, fat: 9 } });
  assert.equal(inferCategory('奶昔'), '饮品');
  assert.equal(categoryFallback(parseFoods('奶昔').items[0]).nutrition.kcal, 360);
  assert.deepEqual([parseFoods('奶茶 500ml').items[0].重量g, categoryFallback(parseFoods('奶茶 500ml').items[0]).nutrition.kcal], [500, 600]);
  // 苏打水/椰子水/柠檬水不在覆盖里，照旧按饮品默认值 20 kcal/100 ml（拿铁的 120 见下一条测试）。
  for (const name of ['苏打水', '椰子水', '柠檬水']) assert.equal(categoryFallback(parseFoods(name).items[0]).nutrition.kcal, 60, name);
});

test('三处旧口径按新规则改（12-08 裁定）：橄榄油归油脂（10 g = 90 kcal）、豆浆归豆制品（默认一杯 200 ml，200 ml = 180 kcal）、拿铁按 120 kcal/100 ml（300 ml = 360 kcal）', () => {
  const pick = (item) => { const { category, 份量, 单位, grams, defaultPortion, nutrition } = categoryFallback(item); return { category, 份量, 单位, grams, defaultPortion, nutrition }; };
  assert.deepEqual(pick(parseFoods('橄榄油 10g').items[0]), { category: '油脂', 份量: 10, 单位: 'g', grams: 10, defaultPortion: false, nutrition: { kcal: 90, carb: 0, fiber: 0, prot: 0, fat: 10 } });
  // 只写名字「橄榄油」按油脂惯例 10 g = 90 kcal；酱油/蚝油是酱不是油，照旧调味/酱料。
  assert.deepEqual(pick(parseFoods('橄榄油').items[0]), { category: '油脂', 份量: 10, 单位: 'g', grams: 10, defaultPortion: true, nutrition: { kcal: 90, carb: 0, fiber: 0, prot: 0, fat: 10 } });
  assert.deepEqual([inferCategory('酱油'), inferCategory('蚝油')], ['调味/酱料', '调味/酱料']);
  assert.deepEqual(pick(parseFoods('豆浆 200ml').items[0]), { category: '豆制品', 份量: 200, 单位: 'ml', grams: 200, defaultPortion: false, nutrition: { kcal: 180, carb: 6, fiber: 2, prot: 16, fat: 10 } });
  // 只写名字「豆浆」按一杯 200 ml（不是豆制品的 100 g）；豆奶照旧是乳制品。
  assert.deepEqual(pick(parseFoods('豆浆').items[0]), { category: '豆制品', 份量: 200, 单位: 'ml', grams: 200, defaultPortion: true, nutrition: { kcal: 180, carb: 6, fiber: 2, prot: 16, fat: 10 } });
  assert.equal(inferCategory('豆奶'), '乳制品');
  // 拿铁与奶茶/奶昔同口径：300 ml = 360 kcal，「一杯拿铁」也按 300 ml。
  assert.deepEqual([parseFoods('拿铁 300ml').items[0].重量g, categoryFallback(parseFoods('拿铁 300ml').items[0]).nutrition.kcal, parseFoods('一杯拿铁').items[0].重量g, categoryFallback(parseFoods('一杯拿铁').items[0]).nutrition.kcal], [300, 360, 300, 360]);
});

test('候选词带原文位置（span，12-09）：连写切出的词首尾相接（大杯热美式|咖啡），空格/标点分开的不相接；去掉冷热/杯型前缀后整段命中词表的连写不切；位置是正文坐标系', () => {
  const lexicon = catalogLexicon([{ 食物名称: '美式咖啡', 别名: '热美式、冰美式、黑咖啡、美式' }]);
  const spans = (note, options) => parseFoods(note, options).items.map(({ 名称, 原文, span }) => [名称, 原文, span]);
  // 12-03 加餐：目录里的别名「热美式」曾把「热美式咖啡210g」切成「热美式」+「咖啡」两段；去掉「热」后整段就是词表里的「美式咖啡」，不切，span 覆盖整段。
  assert.deepEqual(spans('热美式咖啡210g', { lexicon }), [['美式咖啡', '热美式咖啡210g', [0, 5]]]);
  assert.deepEqual(spans('热美式咖啡 210g', { lexicon }), [['美式咖啡', '热美式咖啡210g', [0, 5]]]);
  // 同类：「热拿铁咖啡」「冰美式咖啡」「大杯美式咖啡」也不切；单独写的拿铁、美式咖啡照旧。
  assert.deepEqual(spans('热拿铁咖啡', { lexicon }), [['拿铁咖啡', '热拿铁咖啡', [0, 5]]]);
  assert.deepEqual(spans('冰美式咖啡', { lexicon }), [['美式咖啡', '冰美式咖啡', [0, 5]]]);
  assert.deepEqual(spans('大杯美式咖啡', { lexicon }), [['大杯美式咖啡', '大杯美式咖啡', [0, 6]]]);
  // 双前缀只剥一层，「大杯热美式咖啡」仍会切：切出的词首尾相接（5 = 5），交给 food-import 按位置合并——位置合并不是白做的。
  assert.deepEqual(spans('大杯热美式咖啡210g', { lexicon }), [['大杯热美式', '大杯热美式', [0, 5]], ['咖啡', '咖啡210g', [5, 7]]]);
  // 空格、逗号分开的两个「鸡蛋」不相接（2 ≠ 5、2 ≠ 3）：是写了两遍，不是一段文字读了两遍。
  assert.deepEqual(spans('两个鸡蛋 鸡蛋100g'), [['鸡蛋', '两个 鸡蛋', [2, 4]], ['鸡蛋', '鸡蛋100g', [5, 7]]]);
  assert.deepEqual(spans('鸡蛋，鸡蛋'), [['鸡蛋', '鸡蛋', [0, 2]], ['鸡蛋', '鸡蛋', [3, 5]]]);
  // 前缀与语气词抽走后位置随之左移（「吃了个苹果」的苹果从 2 起）；只有份量没有名字的不成项。
  assert.deepEqual(spans('吃了个苹果，来碗汤'), [['苹果', '苹果', [2, 4]], ['碗汤', '碗汤', [6, 8]]]);
  assert.deepEqual(spans('2026-12-03 09:25 早餐：洋葱55g大蒜8g 370 kcal'), [['洋葱', '洋葱55g', [0, 2]], ['大蒜', '大蒜8g', [5, 7]]]);
  assert.equal(parseFoods('再来 2 个').items.length, 0);
});

test('「≈」营养总计段与「加」连词（12-11 主人真实备注）：带约数符号的标签照样成字段，连词不粘进名字', () => {
  // 12-11 晚餐原文：整餐是豆包估算，营养段用「≈」。不认 ≈ 时数字会错挂到后一个标签（碳水≈23g 记成蛋白 23 g，纤维变成 15 g），
  // 剩下的「≈」把标签和克数拼成假食物（蔬菜蒸菜热量≈、碳水≈≈≈≈）。
  const note = '蔬菜蒸菜 热量≈322kcal，碳水≈23g，蛋白质≈18g 脂肪≈15g，膳食纤维≈6.5g';
  assert.deepEqual(extractNutrition(note).total, { kcal: 322, prot: 18, carb: 23, fat: 15, fiber: 6.5 });
  // 带 ≈ 的热量仍是「大致估算」，明细不按它缩放（12-11 报出的 hedged=false 会让兜底明细被缩放到 322）。
  assert.deepEqual(extractNutrition(note).estimate, { low: null, high: null, hedged: true });
  assert.deepEqual(parseFoods(note).items.map(brief), [['蔬菜蒸菜', 1, '份', 100]]);
  // 12-09 晚餐「8 个虾仁 加一个岩烧乳酪餐包」：连词「加」曾粘成「虾仁加」；名字剥掉连词，份量照旧按虾仁的 8.5 g/个。
  const dinner = '猪肉炒罗马生菜 炒虾仁炒蘑菇 150g 猪肉 一个罗马生菜 8 个虾仁 加一个岩烧乳酪餐包';
  const items = parseFoods(dinner).items.map(brief);
  assert.deepEqual(items.filter(([name]) => /虾|餐包/.test(name)), [['炒虾仁', 1, '份', 100], ['虾仁', 8, '个', 68], ['岩烧乳酪餐包', 1, '个', 48]]);
  // 名字里的「和」「加」照旧保留：和牛、加拿大不是连词。
  assert.deepEqual(parseFoods('和牛100g 加拿大龙虾 1 只').items.map(brief), [['和牛', 100, 'g', 100], ['加拿大龙虾', 1, '只', 10]]);
});

test('营养段省掉克数（12-11 午餐「蛋白38脂肪14碳水38」、12-12 午餐「碳水25」）：紧跟段尾或下一个标签的数才算营养，名字不再把标签粘走', () => {
  // 12-11 午餐连写段不带克：名字曾被粘成「盐烧乳酪餐包蛋白38脂肪14碳水」，蛋白/脂肪/碳水三个数全丢。
  const lunch = parseFoods('10粒鹰嘴豆一个大西红柿1/3根香蕉一个去皮卤鸭腿一个盐烧乳酪餐包热量373蛋白38脂肪14碳水38');
  assert.deepEqual(lunch.items.map(brief), [['鹰嘴豆', 10, '粒', 5], ['大西红柿', 1, '个', 150], ['香蕉', 0.333, '根', 33.3], ['去皮卤鸭腿', 1, '个', 100], ['盐烧乳酪餐包', 1, '个', 48]]);
  assert.deepEqual([lunch.total, lunch.nutritionSource], [{ kcal: 373, prot: 38, carb: 38, fat: 14 }, 'note-total']);
  // 12-12 午餐「碳水25」在段尾：原来掉出一条叫「碳水」的 25 g 假食物，碳水也丢了。
  const twelve = parseFoods('番茄1个 小牛排1块 奥尔良鸡胸肉片1片 杂粮饭100g 热量约420kcal 蛋白43g 碳水25');
  assert.deepEqual(twelve.total, { kcal: 420, prot: 43, carb: 25, fat: null });
  assert.ok(!twelve.items.some((item) => /碳水|蛋白/.test(item.名称)), twelve.items.map((item) => item.名称).join('、'));
  // 省克数只给连写的营养段：数后面隔着别的字（「蛋白 2 个」）就不是营养字段，仍按食物（蛋清）留着。
  assert.deepEqual(extractNutrition('鸡蛋 2 个 蛋白 2 个 370 kcal').total, { kcal: 370, prot: null, carb: null, fat: null });
  assert.deepEqual(parseFoods('鸡蛋 2 个 蛋白 2 个 370 kcal').items.map(brief), [['鸡蛋', 2, '个', 110], ['蛋白', 2, '个', 110]]);
});

test('连写总计：大卡/千卡后紧贴蛋白/碳水/脂肪标签仍正确归属，鸡蛋白不受影响', () => {
  const totals = extractNutrition('米饭鸡蛋合计500大卡蛋白25g碳水27g脂肪16g');
  assert.deepEqual(totals.total, { kcal: 500, prot: 25, carb: 27, fat: 16 });
  assert.equal(totals.text.trim(), '米饭鸡蛋');
  assert.deepEqual(extractNutrition('汤面570大卡碳水53g蛋白34g脂肪25g膳食纤维8g').total, { kcal: 570, prot: 34, carb: 53, fat: 25, fiber: 8 });
  assert.deepEqual(extractNutrition('卤鸡腿690大卡蛋白59g脂肪31g碳水40g').total, { kcal: 690, prot: 59, carb: 40, fat: 31 });
  assert.equal(extractNutrition('鸡蛋蛋白 2 个 48g').total, null);
});

test('虾与草莓按个计量：十个虾 100 g、两个草莓 30 g，不落通用兜底', () => {
  assert.deepEqual(parseFoods('十个 虾').items.map(brief), [['虾', 10, '个', 100]]);
  assert.deepEqual(parseFoods('两个 草莓').items.map(brief), [['草莓', 2, '个', 30]]);
  assert.deepEqual(parseFoods('5 只虾').items.map(brief), [['虾', 5, '只', 50]]);
});

test('12-19 连写无分隔备注：份量归紧跟的名称、脂/纤缩写计入总计、蓝莓按粒、合计约数不当名字', () => {
  // 晚餐原文没有分隔符：片归辣白菜、个归鸡腿/鸡蛋、段归甜玉米；旧解析整串错位（鸡腿 3 片、脂/纤变成食物）。
  const dinner = parseFoods('番茄1个辣白菜3片鸡腿1个鸡蛋2个甜玉米1段353kcal蛋白38g碳水21g脂14g纤4g');
  assert.deepEqual(dinner.items.map(brief), [['番茄', 1, '个', 150], ['辣白菜', 3, '片', 60], ['鸡腿', 1, '个', 100], ['鸡蛋', 2, '个', 110], ['甜玉米', 1, '段', 60]]);
  assert.deepEqual(dinner.unparsed, []);
  assert.deepEqual(dinner.total, { kcal: 353, prot: 38, carb: 21, fat: 14, fiber: 4 });
  // 「蓝莓 5 粒」按 1.7 g/颗（与颗/个同口径），不再落通用一粒 5 g。
  const breakfast = parseFoods('无蔗糖酸奶200g草莓2个蓝莓5粒坚果10g合计241kcal蛋白11g脂肪15g碳水16g');
  assert.deepEqual(breakfast.items.map(brief), [['无蔗糖酸奶', 200, 'g', 200], ['草莓', 2, '个', 30], ['蓝莓', 5, '粒', 8.5], ['坚果', 10, 'g', 10]]);
  assert.deepEqual(breakfast.total, { kcal: 241, prot: 11, carb: 16, fat: 15 });
  // 「合计约144kcal」：合计随约数热量一起抽走，不粘成食物名；带约数仍算大致估算。
  const snack = parseFoods('坚果脆辣小条魔芋威化合计约144kcal蛋白6g脂肪9g碳水9g纤维6g钠244mg');
  assert.deepEqual(snack.items.map(brief), [['坚果脆辣小条魔芋威化', 1, '份', 100]]);
  assert.deepEqual(snack.total, { kcal: 144, prot: 6, carb: 9, fat: 9, fiber: 6, sodium: 244 });
  assert.deepEqual(snack.estimate, { low: null, high: null, hedged: true });
  // 卤蛋按蛋类（一个个 55 g）算亲和：「卤蛋2个辣白菜」的 2 个归卤蛋，不被辣白菜抢走。
  const dinner17 = parseFoods('卤鸡腿2个卤蛋2个辣白菜蘑菇彩椒杂粮饭100g690大卡蛋白59g脂肪31g碳水40g');
  assert.deepEqual(dinner17.items.map(brief), [['卤鸡腿', 2, '个', 200], ['卤蛋', 2, '个', 110], ['辣白菜', 1, '份', 100], ['蘑菇', 1, '份', 100], ['彩椒', 1, '份', 100], ['杂粮饭', 100, 'g', 100]]);
});

test('2026-12-20 与 12-16/12-17 口语写法：3 分一根按 1/3 根、「加上」只是连词、燕麦脆归欧扎克全麦脆', () => {
  // 主人 2026-12-21 更正：是三分之一根，不是食物「分」。此前会多出一条「分 300 g」。
  const corn = parseFoods('3 分一根甜玉米');
  assert.deepEqual(corn.items.map(brief), [['甜玉米', 0.333, '根', 33.3]]);
  assert.deepEqual(corn.unparsed, []);
  assert.deepEqual(parseFoods('三分之一根甜玉米').items.map(brief), [['甜玉米', 0.333, '根', 33.3]]);
  assert.deepEqual(parseFoods('加上魔芋面包 1 个').items.map(brief), [['魔芋面包', 1, '个', 100]]);
  assert.equal(normalizeName('加上燕麦脆'), '欧扎克全麦脆');
});


test('2026-12-25 更正：采集器脱落是备注不是食物、连写的 1/3 甜玉米、半条鱼 120g、然后是拌蔬菜', () => {
  // 12-24 早餐原文「…一个乳酪餐包1/3甜玉米采集器脱落」：「采集器脱落」是采集器状态不是食物；1/3 甜玉米从连写里拆出，按 1/3 个（每段 60 g）≈ 20 g。
  const breakfast = parseFoods('一个西红柿200g 的无糖酸奶25g 坚果6 个蓝莓5g 可可粉 一个乳酪餐包1/3甜玉米采集器脱落');
  assert.deepEqual(breakfast.items.map(brief), [['西红柿', 1, '个', 150], ['酸奶', 200, 'g', 200], ['坚果', 25, 'g', 25], ['蓝莓', 6, '个', 10.2], ['可可粉', 5, 'g', 5], ['乳酪餐包', 1, '个', 48], ['甜玉米', 0.333, '个', 20]]);
  assert.deepEqual(breakfast.unparsed, []);
  // 12-23 午餐「半条鱼 120g」：后面的 120 g 是这条鱼的称重（按 120 g 算），不再落成「只有份量没有食物名」。
  const lunch = parseFoods('一个西红柿\n一个罗马生菜\n半条鱼 120g\n一个鸡胸肉排\n120g 杂粮杂豆饭');
  assert.deepEqual(lunch.items.map(brief), [['西红柿', 1, '个', 150], ['罗马生菜', 1, '个', 150], ['鱼', 0.5, '条', 120], ['鸡胸肉排', 1, '个', 100], ['杂粮杂豆饭', 120, 'g', 120]]);
  assert.deepEqual(lunch.unparsed, []);
  // 12-23 晚餐「一个 乳酪餐包  然后是拌蔬菜」：「然后是」是连词，拌蔬菜单独成条，不再并进餐包名。
  const dinner = parseFoods('一个西红柿 一个去皮卤鸭腿 一个 乳酪餐包  然后是拌蔬菜', { lexicon: catalogLexicon([{ 食物名称: '糖学友咸乳酪夹心餐包', 别名: '乳酪餐包' }]) });
  assert.deepEqual(dinner.items.map(brief), [['西红柿', 1, '个', 150], ['去皮卤鸭腿', 1, '个', 100], ['乳酪餐包', 1, '个', 48], ['拌蔬菜', 1, '份', 100]]);
  assert.deepEqual(dinner.unparsed, []);
  // 称重覆盖不退化成一次半份追加：「200ml 牛奶 半根香蕉」照旧是牛奶 200 ml + 香蕉半根。
  assert.deepEqual(parseFoods('200ml 牛奶 半根香蕉').items.map(brief), [['牛奶', 200, 'ml', 200], ['香蕉', 0.5, '根', 50]]);
});

test('2026-12-28：空格后的“N 个X”份量归后面紧跟的名称；量词后带空格或连写仍归前面', () => {
  const lexicon = catalogLexicon([{ 食物名称: '春卷' }, { 食物名称: '餐包' }]);
  const dinner = parseFoods('蛋炒饭  5 个鸡肉串 3 个鸡翅 4 个春卷 米饭吃了 50g 餐包一个', { lexicon });
  assert.deepEqual(dinner.items.map(brief), [['蛋炒饭', 1, '份', 100], ['鸡肉串', 5, '个', 500], ['鸡翅', 3, '个', 300], ['春卷', 4, '个', 400], ['米饭', 50, 'g', 50], ['餐包', 1, '个', 48]]);
  assert.deepEqual(dinner.unparsed, []);
  // 量词后面也隔空格（鸡蛋 2 个 甜玉米 1 段）或连写（鸡蛋2个甜玉米1段）时仍按名称在前。
  assert.deepEqual(parseFoods('鸡蛋 2 个 甜玉米 1 段').items.map(brief), [['鸡蛋', 2, '个', 110], ['甜玉米', 1, '段', 60]]);
  assert.deepEqual(parseFoods('鸡蛋2个甜玉米1段').items.map(brief), [['鸡蛋', 2, '个', 110], ['甜玉米', 1, '段', 60]]);
});

test('回归修复：normalizeUnit 别名映射、categoryOf 分类对齐、钠单位大小写与省略、非法数字防御、kJ 精确换算', () => {
  assert.equal(normalizeUnit('小碗'), '碗');
  assert.equal(normalizeUnit('大杯'), '杯');
  assert.equal(normalizeUnit('小份儿'), '份');
  assert.deepEqual(parseFoods('1小碗米饭 1大杯美式咖啡').items.map(brief), [['米饭', 1, '碗', 200], ['美式咖啡', 1, '杯', 250]]);
  // categoryOf 与 inferCategory 对齐：鱼香茄子不误判水产、蛋糕/鸡蛋酱不误判蛋。
  assert.equal(categoryOf('鱼香茄子'), '蔬菜');
  assert.equal(categoryOf('蛋糕'), '零食');
  assert.equal(categoryOf('鸡蛋酱'), '调味');
  assert.equal(categoryOf('煮鸡蛋'), '蛋');
  // 钠单位大小写不敏感与省略单位：仅 g/克 乘 1000，mg/MG 或省略单位按 mg 保留。
  assert.equal(extractNutrition('300MG钠').total.sodium, 300);
  assert.equal(extractNutrition('370kcal 钠 300').total.sodium, 300);
  assert.equal(extractNutrition('370kcal 钠 1.2G').total.sodium, 1200);
  assert.equal(extractNutrition('370kcal 钠 1.2克').total.sodium, 1200);
  // 除零与非法连续汉字数字不产生 Infinity / NaN。
  const zeroDiv = parseFoods('1/0 份包菜');
  assert.equal(zeroDiv.items.some((item) => !Number.isFinite(item.份量)), false);
  const badChinese = parseFoods('二十十个鸡蛋');
  assert.equal(badChinese.items.some((item) => !Number.isFinite(item.份量)), false);
  // kJ 按 1 kcal = 4.184 kJ 换算。
  assert.equal(extractNutrition('4184kJ').total.kcal, 1000);
  assert.equal(extractNutrition('1000kJ').total.kcal, 239);
});
