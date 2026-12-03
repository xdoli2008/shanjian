import assert from 'node:assert/strict';
import { test } from 'node:test';
import { categoryOf, gramsFor, matchFood, newEntryFields, normalizeName, nutritionFor, parseFoods, resolveGrams, unitGrams } from './food-parse.mjs';

const brief = ({ 名称, 份量, 单位, 重量g }) => [名称, 份量, 单位, 重量g];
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
  // 12-02 的写法：「+」分隔、份数在前没单位按个、毫升当克、公斤/斤/两换算。
  const mixed = parseFoods('9 颗蓝莓 + 2 煮鸡蛋 + 120 g 散牧水牛酸奶，熟杂粮饭 50 g + 6 虾仁，1斤3两瘦肉 250毫升豆浆 1斤半带鱼');
  assert.deepEqual(mixed.items.map(brief), [['蓝莓', 9, '颗', 15.3], ['鸡蛋', 2, '个', 110], ['水牛酸奶', 120, 'g', 120], ['杂粮饭', 50, 'g', 50], ['虾仁', 6, '个', 51], ['瘦肉', 650, 'g', 650], ['豆浆', 250, '毫升', 250], ['带鱼', 1.5, '斤', 750]]);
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
