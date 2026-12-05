import assert from 'node:assert/strict';
import { test } from 'node:test';
import { categoryOf, extractNutrition, gramsFor, matchFood, newEntryFields, normalizeName, nutritionFor, parseFoods, resolveGrams, unitGrams } from './food-parse.mjs';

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

test('半、一个半、大约/左右这类修饰：半按 ×0.5，修饰词忽略，缺份量与含糊份量进未解析而不是丢掉', () => {
  const { items, unparsed } = parseFoods('2026-12-03 09:25 饮食/早餐：大约 2 个苹果、鸡蛋一个半，西红柿一个半。一杯酸奶左右');
  assert.deepEqual(items.map(brief), [['苹果', 2, '个', 300], ['鸡蛋', 1.5, '个', 82.5], ['西红柿', 1.5, '个', 225], ['酸奶', 1, '杯', 120]]);
  assert.deepEqual(unparsed, []);
  const snacks = parseFoods('1 支威化 + 咸乳酪餐包 + 少量胡萝卜丝 + 原味鸡胸 + 再来 2 个');
  assert.deepEqual(snacks.items.map(brief), [['威化', 1, '支', 12]]);
  assert.deepEqual(snacks.unparsed.map(({ 名称, 原因 }) => [名称, 原因]), [['咸乳酪餐包', '缺份量'], ['胡萝卜丝', '份量含糊（少量/一些）'], ['鸡胸', '缺份量'], ['', '只有份量没有食物名']]);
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

test('合理性检查：单项超过 500 g 或超过 20 份/个/只，判为解析失败而不是照单全收', () => {
  assert.deepEqual(parseFoods('鸡蛋 277 只').unparsed.map(({ 名称, 原因 }) => [名称, 原因]), [['鸡蛋', '份数超出合理范围（277 只）']]);
  assert.deepEqual(parseFoods('鸡蛋 277 只').items, []);
  assert.deepEqual(parseFoods('西瓜 6 个 3公斤排骨 25 份花生').unparsed.map(({ 名称, 原因 }) => [名称, 原因]), [['西瓜', '重量超出合理范围（900 g）'], ['排骨', '重量超出合理范围（3000 g）'], ['花生', '份数超出合理范围（25 份）']]);
  assert.equal(parseFoods('蓝莓 20 颗').items.length, 1);
  assert.deepEqual(parseFoods('鸡蛋 20 只').unparsed.map(({ 名称, 原因 }) => [名称, 原因]), [['鸡蛋', '重量超出合理范围（2000 g）']]);
  assert.equal(parseFoods('西红柿 500g').items[0].重量g, 500);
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
