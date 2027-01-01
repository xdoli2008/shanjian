// 血糖仪「事件」表的备注（「134g 西红柿。两个煮鸡蛋…」「洋葱55g大蒜8g」「…杏鲍菇370 kcal蛋白48g碳水26g」）→ 食物清单 + 备注里的营养总计。
// 量词→克重换算表、常吃食物匹配和新建条目用的营养通用值也在这里。纯函数，不碰飞书：food-import.mjs 调用，写入与幂等在那里。
// 主人口语备注的几条硬规则（2026-12-04）：备注里有营养总计段就以它为准；语气词不是食物；匹配不到常吃食物不新建条目，列出来交给调用方。
// 2026-12-05 起早午餐只写「中午吃了啥」级别的简述加一个大致热量（约 600 kcal / 550–650 kcal）：区间取中位，估算值不拿来缩放明细。
// 2026-12-06 起「47.6g蛋白」这类数值在前的营养短语一律当营养字段抽走（不以热量值为锚）；营养词本身不当食物匹配。
// 同日起只写名字不写份量是常态（主人不再逐项称重）：按一份估算，匹配到常吃食物后按条目的每份重量重算；重量上限看单个而不是合计。
// 2026-12-08 起按「封闭集合白名单 + 开放集合兜底」分层：营养词、量词、语气词、纯数字标点是封闭集合（就这些，命中即剥离），
// 其余候选词一律当食物，不再判断「是不是已知食物」——食物是开放集合，穷举不完，每天都会冒出新名字。
// 词表（commonLexicon / catalogLexicon）只用来切无分隔符的连写，切不出两个以上已知词就整段当一个名字；匹配不到常吃食物由导入层按
// 类别默认值估营养（categoryDefaults / inferCategory / categoryFallback），任何候选词都不丢。
// 类别推断后缀优先、再子串：鸡蛋酱按「酱」归调味/酱料，不按「鸡」归肉；粉蒸肉按「肉」归肉类，不按「粉」归主食。咖啡/可乐/茶/魔芋制品归饮品（低卡），不再落通用。
// 再补坚果/油脂/豆制品/汤羹四类；菜名先剥掉烹饪方式前缀（鱼香/宫保/红烧…）再判类别——鱼香茄子是蔬菜不是水产，麻婆豆腐是豆制品不是蔬菜；
// 调味粉（胡椒/辣椒/蒜…粉）与抽/精（生抽/鸡精）归调味/酱料；白水类能量 0，奶茶/奶昔/拿铁归饮品但按 120 kcal/100 ml；豆浆归豆制品（按一杯 200 ml）。
// 2026-12-09 起每个候选词带原文位置（span）：目录别名把「热美式咖啡」切成「热美式」+「咖啡」这类同一段文字被解析两次的情况，
// 由 food-import 在匹配到同一种食物后按位置相接合并；位置分开、都带份量的（「鸡蛋酱 30g 鸡蛋酱 20g」）是两次进食，照旧两条。
// 同日根治切分：去掉热/冰/常温/冰镇/大杯/中杯/小杯前缀后整段就是词表里的词（热拿铁咖啡、冰美式咖啡）就不切，切成「拿铁」+「咖啡」会凭空多出一种食物；
// 位置合并退为兑底（双前缀的「大杯热美式咖啡」仍会切）。

import { round } from './utils.mjs';

export const massUnits = { 克: 1, g: 1, 公斤: 1000, 千克: 1000, kg: 1000, 斤: 500, 两: 50, 毫升: 1, ml: 1, 升: 1000, l: 1000 };
// 「份」是份量不是固定克数；其余非质量单位都按个数换算。
const portionUnits = new Set(['份']);
export const isMass = (unit) => unit != null && unit.toLowerCase() in massUnits;
export const isCount = (unit) => unit != null && !isMass(unit) && !portionUnits.has(unit);
// 这些量词可以套到常吃食物的任何「每份单位」上（一个威化 = 一支，一个黑巧 = 一袋）；杯/碗/段等只认同单位。
const genericUnits = new Set(['个', '只', '颗', '粒', '枚']);
export { genericUnits };

// 量词→克重。查找顺序：具体食物 > 品类 > 通用兜底；每一行都写明默认值的来源假设，改表即改口径。
export const unitGrams = [
  { unit: '个', grams: 100, source: '通用兜底：一个中等食材按 100 g，品类或具体食物另有假设时优先' },
  { unit: '只', grams: 100, source: '通用兜底：一只按 100 g' },
  { unit: '颗', grams: 5, source: '通用兜底：一颗按 5 g，浆果另有 1.7 g 的具体值' },
  { unit: '粒', grams: 5, source: '通用兜底：一粒按 5 g' },
  { unit: '枚', grams: 50, source: '通用兜底：一枚按 50 g' },
  { unit: '根', grams: 100, source: '通用兜底：一根按 100 g' },
  { unit: '段', grams: 60, source: '主人 12-03 早餐「一个甜玉米段」：常吃食物每段净粒 60 g' },
  { unit: '片', grams: 20, source: '通用兜底：一片按 20 g，肉排另有品类值' },
  { unit: '片', category: '蔬菜', grams: 20, source: '一片白菜/黄瓜等蔬菜按 20 g（与通用一致）；「辣白菜3片鸡腿1个」里片按品类亲和归前面的蔬菜，不抢给后面的鸡腿' },
  { unit: '块', grams: 15, source: '通用兜底：一块按 15 g' },
  { unit: '杯', grams: 120, source: '一杯酸奶 120 g（常吃食物「散牧散养水牛酸奶」120 g/杯）；饮品另有 250 g 的品类值' },
  { unit: '碗', grams: 250, source: '通用兜底：一碗按 250 g' },
  { unit: '勺', grams: 10, source: '通用兜底：一勺按 10 g' },
  { unit: '汤匙', grams: 15, source: '一汤匙约 15 g' },
  { unit: '茶匙', grams: 5, source: '一茶匙约 5 g' },
  { unit: '支', grams: 15, source: '通用兜底：一支按 15 g，威化另有 12 g 的具体值' },
  { unit: '条', grams: 100, source: '通用兜底：一条按 100 g' },
  { unit: '瓣', grams: 5, source: '一瓣蒜约 5 g' },
  { unit: '朵', grams: 30, source: '通用兜底：一朵（菜花/香菇）按 30 g' },
  { unit: '袋', grams: 20, source: '通用兜底：一小袋按 20 g' },
  { unit: '包', grams: 50, source: '通用兜底：一小包按 50 g' },
  { unit: '把', grams: 100, source: '一把（金针菇/青菜）按 100 g' },
  { unit: '串', grams: 100, source: '通用兜底：一串（烤串/糖葫芦/葡萄）按 100 g' },
  { unit: '份', grams: 100, source: '通用兜底：一份按 100 g' },
  { unit: '罐', grams: 330, source: '一罐饮料 330 ml 按 330 g' },
  { unit: '瓶', grams: 500, source: '一瓶按 500 g' },
  { unit: '盒', grams: 120, source: '通用兜底：一盒按 120 g' },
  { unit: '个', category: '蔬菜', grams: 150, source: '一个中等蔬菜（西红柿/洋葱大小）按 150 g；主人 12-03 早餐「一个西红柿」手工按 150 g 记' },
  { unit: '根', category: '蔬菜', grams: 120, source: '一根胡萝卜/黄瓜按 120 g；主人 12-02 晚餐手工记录胡萝卜每根 120 g' },
  { unit: '个', category: '水果', grams: 150, source: '一个中等水果（苹果/橙子）按 150 g' },
  { unit: '颗', category: '水果', grams: 5, source: '一颗浆果按 5 g，蓝莓另有 1.7 g 的具体值' },
  { unit: '个', category: '蛋', grams: 55, source: '鸡蛋可食部 55 g/个（常吃食物「鸡蛋」55.4 g；中国食物成分表鸡蛋可食部 87%，带壳约 63 g）' },
  { unit: '只', category: '水产', grams: 10, source: '一只虾仁/小型水产按 10 g，虾仁另有 8.5 g 的具体值' },
  { unit: '条', category: '水产', grams: 500, source: '一条鱼按 500 g' },
  { unit: '个', category: '肉', grams: 100, source: '一块/一个肉按 100 g' },
  { unit: '片', category: '肉', grams: 100, source: '一片鸡排/肉排按 100 g（常吃食物「饱饱博士香煎鸡排」100 g/片）' },
  { unit: '杯', category: '奶', grams: 120, source: '一杯酸奶按 120 g' },
  { unit: '个', category: '奶', grams: 120, source: '一杯酸奶（说成「一个」）按 120 g' },
  { unit: '盒', category: '奶', grams: 100, source: '一盒酸奶/牛奶按 100 g' },
  { unit: '个', category: '主食', grams: 100, source: '一个馒头/餐包按 100 g，餐包另有 48 g 的具体值' },
  { unit: '碗', category: '主食', grams: 200, source: '一碗熟饭/面按 200 g' },
  { unit: '个', category: '零食', grams: 15, source: '一个小零食按 15 g，威化 12 g、黑巧 5 g 另有具体值' },
  { unit: '块', category: '零食', grams: 10, source: '一块饼干/巧克力按 10 g' },
  { unit: '袋', category: '零食', grams: 20, source: '一小袋零食按 20 g' },
  { unit: '杯', category: '饮品', grams: 250, source: '一杯咖啡/茶按 250 g' },
  { unit: '碗', category: '饮品', grams: 250, source: '一碗汤/豆浆按 250 g' },
  { unit: '碗', category: '汤羹', grams: 300, source: '一碗汤/羹按 300 g（汤羹类默认份量 300 ml；饮品「碗」250 g 是豆浆的口径）' },
  { unit: '勺', category: '调味', grams: 10, source: '一勺油/粉按 10 g' },
  { food: '虾仁', unit: ['个', '只'], grams: 8.5, source: '主人 12-02 晚餐手工记录：虾仁 6 只 × 8.5 g = 51 g' },
  { food: ['大虾', '基围虾', '青虾', '虾'], unit: ['个', '只'], grams: 10, source: '一只带壳虾的可食部约 10 g（与水产「只」10 g 一致）；避免「个」落通用 100 g 把 10 个虾算成 1000 g' },
  { food: '草莓', unit: ['个', '颗', '粒'], grams: 15, source: '一颗中等草莓约 15 g（常见 12–18 g）；避免「个」落水果 150 g 把 2 个草莓算成 300 g' },
  { food: '蓝莓', unit: ['颗', '个', '粒'], grams: 1.7, source: '主人 12-02 早餐手工记录：9 个蓝莓约 15 g，单颗按 1.7 g' },
  { food: '秋葵', unit: '个', grams: 12, source: '主人 12-02 晚餐手工记录：秋葵每个按 12 g' },
  { food: ['西兰花', '花椰菜', '菜花'], unit: '个', grams: 30, source: '一朵菜花/西兰花按 30 g；小块见下一行' },
  { food: ['西兰花', '花椰菜', '菜花'], unit: ['块', '朵'], grams: 10, source: '主人 12-02 晚餐手工记录：西兰花小块每块按 10 g' },
  { food: '餐包', unit: '个', grams: 48, source: '常吃食物「糖学友咸乳酪夹心餐包」48 g/个' },
  { food: '威化', unit: ['个', '支'], grams: 12, source: '常吃食物「糖友厨房乳清蛋白威化」12 g/支' },
  { food: '黑巧', unit: ['个', '块', '袋'], grams: 5, source: '常吃食物「森昀100%黑巧克力」5 g/袋' },
  { food: '玉米', unit: ['段', '个'], grams: 60, source: '常吃食物「真空免煮水果甜玉米段」每段净粒 60 g' },
  { food: '酸奶', unit: ['杯', '个', '盒'], grams: 120, source: '常吃食物「散牧散养水牛酸奶」120 g/杯' },
  { food: ['奶茶', '奶昔', '拿铁'], unit: ['杯', '个'], grams: 300, source: '一杯奶茶/奶昔/拿铁按 300 ml（饮品「杯」250 g 是咖啡/茶的口径；带奶的按大杯计）' },
  { food: ['鱼丸', '贡丸', '虾丸', '牛肉丸'], unit: ['个', '颗', '粒'], grams: 15, source: '一颗鱼丸/贡丸按 15 g（常见规格 12-18 g）；通用兜底按品类会落到水产 10 g' },
  { food: ['小番茄', '圣女果', '圣女番茄', '樱桃番茄'], unit: ['个', '颗', '粒'], grams: 15, source: '圣女果/小番茄一个按 15 g（约 7 个/100 g）；按蔬菜品类的 150 g 是大西红柿的口径' },
  { food: '鹰嘴豆', unit: ['粒', '颗', '个'], grams: 0.5, source: '干/烤鹰嘴豆一粒约 0.5 g（1 杯干鹰嘴豆约 200 g、约 400 粒）；煮熟的约 1 g' },
];

export function gramsFor(unit, { category, food } = {}) {
  const name = food ? normalizeName(food) : '';
  const rows = unitGrams.filter((row) => [].concat(row.unit).includes(unit));
  const hit = rows.find((row) => row.food && name && [].concat(row.food).some((item) => name.includes(normalizeName(item))))
    ?? rows.find((row) => row.category === category)
    ?? rows.find((row) => !row.food && !row.category);
  return hit ? { grams: hit.grams, source: hit.source } : null;
}

// 品类只用来挑默认克重，按关键字粗分，顺序即优先级；汤羹看结尾（一碗汤/羹按 300 g，不看里面有蛋有鸡）；
// 调味后缀（鸡蛋酱等）与蛋糕/蛋卷/蛋挞先于蛋类；菜名前缀（鱼香茄子等）先剥除，与 inferCategory 保持一致。
const categoryWords = [
  ['汤羹', /[汤羹]$/],
  ['调味', /(?:酱|(?<![果橙苹葡柠梨桃芒瓜橘桔柚枣])汁|膏|醋|盐|酱油|蚝油|鸡精|味精|[生老]抽)$/],
  ['零食', /(饼干|威化|巧克力|黑巧|薯片|锅巴|蛋糕|糖果|布丁|冰淇淋|雪糕|辣条|小条|爆米花|坚果|豆干|肉干|蛋卷|蛋挞|曲奇|酥)/],
  ['蛋', /^(?:鸡蛋|鸭蛋|鹅蛋|鹌鹑蛋|蛋)(?!糕|卷|挞|酱)|(?:鸡蛋|鸭蛋|鹅蛋|鹌鹑蛋|蛋)$/],
  ['奶', /(酸奶|牛奶|奶牛|奶|乳)/], ['水产', /(鱼|虾|蟹|贝|鱿|海参|蛤|蛎)/],
  ['肉', /(鸡胸|鸡腿|鸡排|鸡肉|猪肉|牛肉|羊肉|肉|排|肠|鸡翅|鸭)/],
  ['水果', /(莓|苹果|梨|橙|橘|柑|柚|柠檬|蕉|猕猴桃|桃|李|杏|枣|葡萄|瓜|果|榴莲|荔枝|龙眼|樱桃|枇杷|芒果|菠萝)/],
  ['主食', /(饭|面|馒头|面包|包子|饺子|馄饨|粥|粉|饼|玉米|燕麦|麦片|紫薯|红薯|土豆|山药|年糕|吐司|餐包)/],
  ['饮品', /(咖啡|茶|可乐|汁|奶昔|苏打|气泡|豆浆|汽水|酒)/], ['调味', /(油|盐|糖|酱油|醋|胡椒|粉|酱|味精|鸡精|蚝油)/],
  ['蔬菜', /(菜|葱|蒜|椒|萝卜|菇|菌|笋|芹|茄|豆|芽|藕|菠|韭|秋葵|西红柿)/],
];
export function categoryOf(name) {
  const whole = bare(name);
  const cored = whole.replace(dishPrefix, '');
  const text = cored.length >= 2 ? cored : whole;
  return categoryWords.find(([, pattern]) => pattern.test(text))?.[0] ?? '其他';
}

// —— 开放集合的兜底：类别默认值 ——
// 常吃食物里没有的食物不丢：按名字推断到十四类，用每 100 g 可食部的保守默认值估营养，份量按该类惯例。
// 这些是估算不是成分表数据：明细备注写明「未收录，按<类别>默认值估算」，名字进待补条目，补条目后重跑由 food-import 就地校正这一行。
// 改表即改口径；乳制品按一杯 200 ml（≈ 200 g）计。饮品是咖啡/茶/可乐/汽水这类低卡的（含魔芋制品），按一杯 300 ml 计，原文写了克数/毫升的用原文的；
// 调味/酱料（酱/汁/膏/油/醋/盐）按一勺 15 g 计，能量主要来自油和糖。
export const categoryDefaults = {
  肉类: { per100: { energy: 200, protein: 18, fat: 13, carbs: 1, fiber: 0 }, portion: { 份量: 1, 单位: '份', grams: 80 } },
  水产: { per100: { energy: 100, protein: 17, fat: 2, carbs: 1, fiber: 0 }, portion: { 份量: 1, 单位: '份', grams: 80 } },
  主食: { per100: { energy: 230, protein: 6, fat: 3, carbs: 46, fiber: 2 }, portion: { 份量: 1, 单位: '份', grams: 100 } },
  蔬菜: { per100: { energy: 30, protein: 1.5, fat: 0.3, carbs: 4.5, fiber: 1.5 }, portion: { 份量: 1, 单位: '份', grams: 100 } },
  水果: { per100: { energy: 55, protein: 0.7, fat: 0.3, carbs: 13, fiber: 1.5 }, portion: { 份量: 1, 单位: '份', grams: 100 } },
  乳制品: { per100: { energy: 65, protein: 3.3, fat: 3.6, carbs: 4.8, fiber: 0 }, portion: { 份量: 200, 单位: 'ml', grams: 200 } },
  零食: { per100: { energy: 450, protein: 7, fat: 20, carbs: 60, fiber: 3 }, portion: { 份量: 1, 单位: '份', grams: 30 } },
  饮品: { per100: { energy: 20, protein: 0.3, fat: 0.2, carbs: 4.0, fiber: 0 }, portion: { 份量: 300, 单位: 'ml', grams: 300 } },
  '调味/酱料': { per100: { energy: 150, protein: 4.0, fat: 10.0, carbs: 10.0, fiber: 1.0 }, portion: { 份量: 15, 单位: 'g', grams: 15 } },
  // 坚果/油脂能量密度高、份量小；豆制品当菜按 100 g（豆浆按一杯 200 ml，见 nameOverrides）；汤羹按一碗 300 ml。
  坚果: { per100: { energy: 600, protein: 20, fat: 50, carbs: 20, fiber: 8 }, portion: { 份量: 20, 单位: 'g', grams: 20 } },
  油脂: { per100: { energy: 900, protein: 0, fat: 100, carbs: 0, fiber: 0 }, portion: { 份量: 10, 单位: 'g', grams: 10 } },
  豆制品: { per100: { energy: 90, protein: 8, fat: 5, carbs: 3, fiber: 1 }, portion: { 份量: 100, 单位: 'g', grams: 100 } },
  汤羹: { per100: { energy: 50, protein: 2, fat: 2, carbs: 5, fiber: 0.5 }, portion: { 份量: 300, 单位: 'ml', grams: 300 } },
  通用: { per100: { energy: 120, protein: 6, fat: 5, carbs: 12, fiber: 1 }, portion: { 份量: 1, 单位: '份', grams: 100 } },
};
// 类别推断：一张表两遍用，行序即优先级——先看名字以哪一类的词结尾（后缀优先），判不出再按行序扫子串；都判不出落通用，宁可估一个，不许留空。
// 后缀优先是为了让「最后一个字」说了算：鸡蛋酱以「酱」结尾归调味/酱料（不按「鸡」归肉类），粉蒸肉以「肉」结尾归肉类（不按「粉」归主食），果酱归调味/酱料（不按「果」归水果）。
// 行序：坚果最先（腰果/开心果/夏威夷果以「果」结尾但是坚果；「坚果」这个词本身留在零食行），零食其次（鸡蛋卷/蛋糕不是肉），
// 主食先于肉（鸡蛋灌饼/牛肉面/肉包子按主食估更接近实际），肉/水产再于乳制品（奶黄包是主食），乳制品先于饮品（奶茶以「茶」结尾，后缀那一步就归饮品；奶昔记在饮品行），
// 豆制品先于蔬菜（豆腐/豆干/豆皮/腐竹/豆花/豆浆不是蔬菜也不是乳制品；纳豆/鹰嘴豆/四季豆照旧是蔬菜），水果先于蔬菜（西瓜/哈密瓜以「瓜」结尾但是水果；
// 「桃(?!番茄|西红柿)」「(?<!圣女)果(?!茄)」让樱桃番茄/圣女果落回蔬菜，normalizeName 已把番茄同义成西红柿），饮品先于汤羹/油脂/调味/酱料（橙汁/果汁是饮品不是酱汁），
// 汤羹只认结尾（汤/羹/煲/炖；煲仔饭/汤面照旧归主食），油脂先于调味/酱料（奶油/黄油/猪油/橄榄油…以「油」结尾但是油脂；蚝油/酱油照旧是调味/酱料），
// 调味/酱料垫底（水饺/水果先被前面的类认走）；「包(?!菜)」免得包菜落进主食，「糖」「酥」「油」只认结尾（糖醋排骨不是零食，牛轧糖/桃酥是；油条既不是酱料也不是油脂，蚝油是酱料、橄榄油是油脂）。
// 「粉」带后顾排除：调味粉（spicePowders）不是主食，落在调味/酱料行；米粉/面粉/土豆粉/红薯粉/玉米粉/河粉/粉丝照旧是主食。
// 「抽/精」同理归调味/酱料：生抽/老抽/鸡精/味精/蚝油/豆瓣酱（鸡精不因为含「鸡」落肉类）。魔芋制品（丝/冻/爽）低卡，归饮品。
const spicePowders = '胡椒|辣椒|蒜|五香|孜然|咖喱|姜|花椒|肉桂|鸡精';
const categoryRules = [
  ['坚果', /腰果|核桃|开心果|花生|杏仁|瓜子|榛子|松子|巴旦木|夏威夷果|碧根果/],
  ['零食', /饼干|威化|巧克力|薯片|糖果|奶糖|软糖|糖$|布丁|蛋糕|淇淋|激凌|雪糕|辣条|锅巴|爆米花|曲奇|坚果|果冻|酥$|零食|蛋卷|蛋挞/],
  ['主食', new RegExp(`饭|面|(?<!${spicePowders})粉|粥|糊|包(?!菜)|饼|馒头|面包|麦片|吐司|饺|馄饨|烧麦|汤圆|元宵|粽子|月饼|年糕|红薯|紫薯|土豆|山药|玉米`)],
  ['肉类', /肉|鸡|鸭|鹅|牛(?!奶|油|轧|角|蒡)|猪|羊(?!奶)|骨|腿|翅|肠|蛋(?!糕)/],
  ['水产', /鱼|虾|蟹|贝|鱿|蛤|蛎|海参/],
  ['乳制品', /奶|乳|豆奶/],
  ['水果', /(?<!圣女)果(?!茄)|莓|桃(?!番茄|西红柿)|苹果|香蕉|橙|梨|橘|柚|柠|葡|枣|芒|荔|椰|榴莲|龙眼|提子|枇杷|李|杏(?!鲍)|菠萝|西瓜|哈密瓜|甜瓜|木瓜|香瓜/],
  ['豆制品', /豆腐|豆干|豆皮|腐竹|豆花|豆浆/],
  ['蔬菜', /菜|瓜|椒|菇|笋|豆|萝卜|圣女果|番茄|西红柿|葱|蒜|茄|芹|藕|菠|韭|秋葵|菌|芽/],
  ['饮品', /咖啡|美式|拿铁|摩卡|卡布奇诺|可乐|雪碧|茶|[果橙苹葡柠梨桃芒瓜橘桔柚枣]汁|汽水|苏打|气泡|饮|露|水|酒|魔芋|奶昔/],
  ['汤羹', /[汤羹煲炖]$/],
  ['油脂', /奶油|黄油|猪油|植物油|花生油|橄榄油|菜籽油|芝麻油|香油/],
  ['调味/酱料', new RegExp(`酱|汁|膏|油$|醋|盐|调料|味精|鸡精|[生老]抽|(?:${spicePowders})粉`)],
];
// 后缀表：同一张表锚到结尾（「以……结尾」）。鸡蛋酱的「酱」在这里命中调味/酱料，比子串扫到「鸡」早一步。
const categoryEndings = categoryRules.map(([category, pattern]) => [category, new RegExp(`(?:${pattern.source})$`)]);
// 菜名前缀（味型/烹饪方式）不是食材：鱼香茄子按「茄子」归蔬菜（不按「鱼」归水产），麻婆豆腐按「豆腐」归豆制品。
// 剥掉后不足两个字（红烧肉/水煮鱼/咖喱粉）或剥空的（咖喱）用原词判，免得「肉」「鱼」「粉」单字落错类。
const dishPrefix = /^(?:鱼香|宫保|麻婆|红烧|糖醋|水煮|干煸|清蒸|蒜蓉|椒盐|香辣|麻辣|凉拌|爆炒|小炒|白灼|黑椒|奥尔良|咖喱|孜然|照烧)/;
export function inferCategory(name) {
  const whole = bare(normalizeName(name));
  const cored = whole.replace(dishPrefix, '');
  const text = cored.length >= 2 ? cored : whole;
  return categoryEndings.find(([, pattern]) => pattern.test(text))?.[0]
    ?? categoryRules.find(([, pattern]) => pattern.test(text))?.[0]
    ?? '通用';
}

// 名字覆盖：类别照 inferCategory，每 100 g 与惯例份量可另给口径。白水类（饮品）能量 0；奶茶/奶昔/拿铁归饮品，但带奶带糖按 120 kcal/100 ml、一杯 300 ml（≈ 360 kcal），不是饮品的 20；
// 豆浆归豆制品但按一杯 200 ml 计（豆制品默认 100 g 是豆腐的口径）。normalizeName 会去掉「纯」，纯净水按「净水」匹配。
const nameOverrides = [
  [/白水|纯净水|净水|矿泉水|冰水|温水/, { per100: { energy: 0, protein: 0, fat: 0, carbs: 0, fiber: 0 } }],
  [/奶茶|奶昔|拿铁/, { per100: { energy: 120, protein: 2.0, fat: 3.0, carbs: 22.0, fiber: 0 } }],
  [/豆浆/, { portion: { 份量: 200, 单位: 'ml', grams: 200 } }],
];
// 未收录食物的兜底：类别、份量、每 100 g 默认值与按克重算好的营养。只写名字的（或量词换不出克重的）按该类惯例份量；
// 写了份量且换得出克重的保留量词换算的克重（「奇亚籽布丁 100g」就是 100 g）。营养与 nutritionOf 同形，保留两位。
export function categoryFallback(item) {
  const category = inferCategory(item.名称);
  const override = nameOverrides.find(([pattern]) => pattern.test(bare(normalizeName(item.名称))))?.[1];
  const { per100, portion } = categoryDefaults[category];
  const base = override?.per100 ?? per100;
  const defaultPortion = override?.portion ?? portion;
  const own = !item.默认份量 && item.重量g != null;
  const { 份量, 单位, grams } = own ? { 份量: item.份量, 单位: item.单位, grams: item.重量g } : defaultPortion;
  const scale = (value) => Number((value * grams / 100).toFixed(2));
  return { category, per100: base, 份量, 单位, grams, defaultPortion: !own,
    nutrition: { kcal: scale(base.energy), carb: scale(base.carbs), fiber: scale(base.fiber), prot: scale(base.protein), fat: scale(base.fat) } };
}

// —— 备注里的整餐热量与营养总计段 ——
// 总计段形如「370 kcal蛋白48g碳水26g」「热量 370 千卡 / 蛋白质 48 g / 碳水 26 g / 脂肪 12 g」「47.6g蛋白,7.9g脂肪」，分隔符、顺序、大小写不限。
// 标签在前的字段以热量值为锚：有热量数值时「蛋白/碳水/脂肪/纤维/钠 + 数值 + 克」才按营养抽走；没有热量值时「蛋白 48 g」可能是食物（蛋清），不抽。
// 标签前不能紧贴汉字（「鸡蛋白 2 个」不是营养字段），「总/净/合计/小计/总计/摄入」前缀允许；克数必须带 g/克/mg，
// 或者省掉克数但数后面紧跟段尾或下一个营养标签（12-11 午餐「蛋白38脂肪14碳水38」、12-12 午餐「碳水25」）——
// 只省给连写的营养段，免得把「蛋白 2 个」抽走。
// 前缀跟着标签整体抽走：只写名字就成项之后，掉下来的「总」「摄入」会变成假食物（12-06「徐福烩饭」曾多出一条「总」）。
// 数值在前的「47.6g蛋白」「5.85g 膳食纤维」和「洋葱55g」这种「食物名 + 重量」形态完全一样，没法靠上下文区分：只要数值后面紧跟营养词就整段抽走，
// 不以热量值为锚（12-05 晚餐「418kcal,47.6g蛋白」的「蛋白」曾被当成食物，按「包含」匹配到「乳清蛋白威化」）。营养词后面不能再接汉字（「10g蛋白粉」是食物）。
// 一条正则从左到右扫：连写段按开头的元素定读法——「蛋白48g碳水26g」按标签在前，「47.6g蛋白 7.9g脂肪」按数值在前；空组 loose 标记数值在前的匹配。
const labelPrefix = '(?:总|净|合计|小计|总计|摄入)?';
const nutrientLabels = `${labelPrefix}(?:蛋白质?|脂肪|油脂|碳水(?:化合物)?|膳食纤维|纤维|脂|纤|钠|钙|糖)`;
const nutrientKeys = { 蛋白: 'prot', 蛋白质: 'prot', 脂肪: 'fat', 油脂: 'fat', 脂: 'fat', 碳水: 'carb', 碳水化合物: 'carb', 膳食纤维: 'fiber', 纤维: 'fiber', 纤: 'fiber', 钠: 'sodium', 钙: 'calcium', 糖: 'sugar' };
// 标签与数值之间的约数符号（12-11 晚餐「热量≈322kcal，碳水≈23g」）：不认它会把数字错挂到后一个标签上（碳水≈23g 记成蛋白 23 g）。
const approxBefore = '(?:≈|~|～|约|大约|大概)';
// 克数：写了 g/克/mg 就认；没写的只认紧跟段尾或下一个营养标签的连写段（「蛋白38脂肪14碳水38」「碳水25」），
// 中间隔着别的字（「蛋白 2 个」）就不是营养字段。
const nutrientValue = `(?<num>\\d+(?:\\.\\d+)?)(?:\\s*(?<unit>mg|g|克)|(?=[\\s、，,；;/|]*(?:$|${nutrientLabels})))`;
// 热量单位 kcal / 千卡 / 大卡 / 卡路里 原值；kJ 按 1 kJ = 0.239 kcal 换算。
const nutritionPattern = new RegExp(`${labelPrefix}(?:热量|能量)\\s*[:：=]?\\s*${approxBefore}?\\s*(?<kcalA>\\d+(?:\\.\\d+)?)(?:\\s*(?<kcalUnitA>kcal|千卡|大卡|卡路里|kJ))?|(?:${labelPrefix})?(?:${approxBefore}\\s*)?(?<kcalB>\\d+(?:\\.\\d+)?)\\s*(?<kcalUnitB>kcal|千卡|大卡|卡路里|kJ)|(?:(?<![\\u4e00-\\u9fa5])|(?<=大卡|千卡|卡路里|克))(?<label>${nutrientLabels})\\s*[:：=]?\\s*${approxBefore}?\\s*${nutrientValue}|(?<num2>\\d+(?:\\.\\d+)?)\\s*(?<unit2>mg|g|克)\\s*[:：=,，、;；]?\\s*(?<label2>${nutrientLabels})(?![\\u4e00-\\u9fa5])(?<loose>)`, 'gi');
// 整餐热量区间：「550–650 kcal」「550~650 kcal」「550 到 650 kcal」；带「热量/能量」标签时单位可省（「热量 550–650」）。
// 必须先于单值匹配并整段抽走，否则上限「650 kcal」会被当成单值、剩下的「550」会被当成克数。
// 两个分支同名分组在 Node 22 的 V8 里是语法错误（Duplicate capture group name），第二支的上下限改叫 low2/high2。
const energyRangePattern = /(?<low>\d+(?:\.\d+)?)\s*(?:[-–—~～]|到|至)\s*(?<high>\d+(?:\.\d+)?)\s*(?:kcal|千卡|大卡|卡路里)|(?:总|净|合计|小计|总计|摄入)?(?:热量|能量)\s*[:：=]?\s*(?<low2>\d+(?:\.\d+)?)\s*(?:[-–—~～]|到|至)\s*(?<high2>\d+(?:\.\d+)?)(?:\s*(?:kcal|千卡|大卡|卡路里))?/gi;
// 单值前后的约数词：「约 600 kcal」「大概600大卡」「~600 kcal」「600 kcal 左右」。带这些的热量是大致估算，不是逐项合计。
const hedgeBefore = /(?:约|大概|大约|差不多|大致|估计|~|～|≈)\s*(?:有|是)?\s*$/i;
const hedgeAfter = /^\s*(?:左右|上下)/;
// 一条营养字段 → [键, 数值]；钠统一记毫克（仅 g/克 乘 1000，mg/MG 或省略单位保留原值）；kJ 按 1 kcal = 4.184 kJ 换算。
const nutrientOf = ({ groups }) => {
  const toKcal = (value, unit) => unit !== undefined && unit.toLowerCase() === 'kj' ? Math.round(Number(value) / 4.184) : Number(value);
  if (groups.kcalA != null) return ['kcal', toKcal(groups.kcalA, groups.kcalUnitA)];
  if (groups.kcalB != null) return ['kcal', toKcal(groups.kcalB, groups.kcalUnitB)];
  // 标签在前的字段用 label/num/unit，数值在前的用 label2/num2/unit2（同名分组在 Node 22 的 V8 里是语法错误）。
  const label = groups.label ?? groups.label2;
  const num = groups.num ?? groups.num2;
  const unit = (groups.unit ?? groups.unit2)?.toLowerCase();
  const key = nutrientKeys[label.replace(/^(?:总|净|合计|小计|总计|摄入)/, '')];
  return [key, key === 'sodium' && (unit === 'g' || unit === '克') ? Number(num) * 1000 : Number(num)];
};
// → { text, total, estimate }：total 是备注里抽到的营养值 { kcal, prot, carb, fat, fiber?, sodium? }（什么都没抽到为 null；没有热量值时只收数值在前的单项，kcal 为 null，fiber/sodium 有值才带键）；
// estimate 是热量的给法 { low, high, hedged }——区间给上下限并取中位当热量，约数或区间都算 hedged。这样的大致估算没列的配料也算在内，不拿来缩放明细（calibrateNutrition）。
export function extractNutrition(text) {
  const source = String(text ?? '');
  const total = { kcal: null, prot: null, carb: null, fat: null };
  const estimate = { low: null, high: null, hedged: false };
  let rest = source;
  const bounds = ({ groups }) => [Number(groups.low ?? groups.low2), Number(groups.high ?? groups.high2)];
  const range = [...rest.matchAll(energyRangePattern)].find((match) => bounds(match)[0] < bounds(match)[1]);
  if (range) {
    const [low, high] = bounds(range);
    Object.assign(total, { kcal: Math.round((low + high) / 2) });
    Object.assign(estimate, { low, high, hedged: true });
    rest = `${rest.slice(0, range.index)} ${rest.slice(range.index + range[0].length)}`;
  }
  const matches = [...rest.matchAll(nutritionPattern)];
  // 标签在前的字段以热量值为锚（区间也算）；数值在前的不用，没有热量值也抽。
  const anchored = estimate.low != null || matches.some(({ groups }) => groups.kcalA != null || groups.kcalB != null);
  const used = matches.filter(({ groups }) => anchored || groups.loose != null);
  for (const match of used) {
    const [key, value] = nutrientOf(match);
    if (total[key] != null) continue;
    total[key] = value;
    // 只有第一个热量值算数：看它前后有没有约数词。约数符号可以落在匹配段里（「热量≈322kcal」），所以按数值在段内的位置取前后。
    if (key === 'kcal') {
      const kcalText = match.groups.kcalA ?? match.groups.kcalB;
      const at = match.index + match[0].indexOf(kcalText);
      if (hedgeBefore.test(rest.slice(0, at)) || hedgeAfter.test(rest.slice(match.index + match[0].length))) estimate.hedged = true;
    }
  }
  if (!used.length && total.kcal == null) return { text: source, total: null, estimate: null };
  let body = '';
  let last = 0;
  for (const match of used) { body += `${rest.slice(last, match.index)} `; last = match.index + match[0].length; }
  return { text: body + rest.slice(last), total, estimate };
}

// 分隔：句号/逗号/顿号/加号/斜杠/冒号都算；「1/3 份」的斜杠不算；「饮食/早餐：」这类前缀先剥掉。
const prefix = /^\s*(?:\d{4}-\d{1,2}-\d{1,2}\s*)?(?:\d{1,2}:\d{2}\s*)?(?:饮食|早餐|午餐|晚餐|加餐)?\s*[／/]?\s*(?:饮食|早餐|午餐|晚餐|加餐)?\s*[：:]\s*/;
const fraction = /(\d)\s*[\/／]\s*(\d)/g;
// 「3 分一根甜玉米」「三分之一根」的口语分数写成 1/3 根再解析，免得「分」被当成食物（主人 2026-12-21 更正）。
const fractionWords = /([一二三四五六七八九十]+|\d+)\s*分\s*(?:之\s*)?一\s*(?=[根个段片块只颗粒份杯碗把条袋盒瓶])/g;
// 「和」夹在两个汉字之间是并列（「炒菜和米饭」），不是名称的一部分；开头的「和牛」「和田枣」不拆。
const separators = /[。．，,、；;＋+／｜|\n：:！!？?～~≈…—·]+|(?<!\d)\/(?!\d)|(?<=[\u4e00-\u9fa5])和(?=[\u4e00-\u9fa5])/g;
// 语气词、口头语、时态助词：整段删掉，不参与食物名（「嗯 1/3 份儿包菜」的「嗯」不是食物）。
// 约数词、餐次与时段词（「午餐 5 只虾」「中午吃了炒菜和米饭，约 600 kcal」「今天吃了鲷鱼烧」）同理：不是食物，也不带份量。
const noise = /嗯|啊|呃|呢|吧|嘛|哦|噢|唉|哎|了|的|大概|差不多|大约|左右|其实|然后是?|最后|还有|另外|再加|加了|剩余|再来|吃了|喝了|吃点|吃些|喝点|喝些|约|估计|大致|早饭|午饭|早餐|午餐|晚餐|加餐|夜宵|早上|中午|下午|晚上|上午|凌晨|傍晚|今天|昨天|明天|后天|前天|刚才|现在|采集器脱落/g;
// 修饰词：从名称里去掉；带「一些/少许/少量/若干」又没有数字的，份量记为未知而不是丢掉。
const modifiers = ['差不多', '大约', '大概', '左右', '一些', '少许', '少量', '若干', '新鲜', '散养', '散牧', '有机', '原味', '无糖', '低脂', '脱脂', '全脂', '纯', '再来', '还有', '另外', '再加', '加上', '加了', '剩余'];
const vagueWords = new Set(['一些', '少许', '少量', '若干']);
const genericWords = ['饼干', '饮料', '饮品'];
const synonyms = [[/百分之百|百分百/g, '100%'], [/奶酪/g, '乳酪'], [/番茄/g, '西红柿'], [/马铃薯/g, '土豆'], [/黑巧(?!克力)/g, '黑巧克力'], [/燕麦脆/g, '欧扎克全麦脆']];

export function normalizeName(name, { query = false } = {}) {
  let text = String(name ?? '').toLowerCase()
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(/．/g, '.');
  for (const [pattern, value] of synonyms) text = text.replace(pattern, value);
  for (const word of modifiers) text = text.split(word).join('');
  // 「威化饼干」找「乳清蛋白威化」：泛称后缀只从查询里去，目录里的名字保留。
  if (query) for (const word of genericWords) if (text.length - word.length >= 2 && text.endsWith(word)) text = text.slice(0, -word.length);
  // 「咸奶酪味餐包」「柠檬味威化」：口味后缀「味」不参与比对。
  text = text.replace(/味(?=.)/g, (char, offset) => offset >= 2 ? '' : char);
  // 引号、书名号不是名称的一部分：「「鸡蛋」」「“鸡蛋”」按「鸡蛋」匹配。
  return text.replace(/[\s（）()·・，,、/／\-_—~～了的「」『』“”‘’"'【】《》]/g, '');
}

// 烹调/温度前缀（熟饭、煮鸡蛋、烤鹰嘴豆、热咖啡）去掉后至少剩两个字才去，避免「生菜」「生抽」被削成一个字。
const bare = (name) => name.length >= 3 && /^[熟煮蒸热冰冻烤]/.test(name) ? name.slice(1) : name;
// 候选词首尾的标点（「小蓝莓、」「「小蓝莓」」）不是名称的一部分：分词后剥掉，再匹配、展示。
const edgePunctuation = /^[\s、，,。.．；;：:（）()「」『』“”‘’"'【】《》]+|[\s、，,。.．；;：:（）()「」『』“”‘’"'【】《》]+$/g;
function cleanName(raw) {
  let name = raw.trim().replace(edgePunctuation, '');
  let vague = false;
  for (const word of modifiers) {
    if (!name.includes(word)) continue;
    name = name.split(word).join('');
    vague ||= vagueWords.has(word);
  }
  name = name.replace(edgePunctuation, '');
  // 并列/追加的连词落在名字尾巴上（「8 个虾仁 加一个餐包」切出「虾仁加」）：两个字以上才剥，单字「和」不当名字。
  name = name.replace(/^(.{2,})(?:加|和|与|跟|及)$/, '$1');
  return { name: bare(name).replace(/^的|的$/g, '').trim(), vague };
}

const unitWords = '小碗|大碗|小杯|大杯|小勺|大勺|小份|大份|小块|大块|小袋|小包|小碟|汤匙|茶匙|毫升|公斤|千克|克|勺|杯|碗|碟|片|块|袋|包|根|段|支|条|瓣|朵|罐|瓶|盒|板|把|串|份|个|只|颗|粒|枚|斤|两|升|g|kg|ml|l';
const unitAliases = { 小碗: '碗', 大碗: '碗', 小杯: '杯', 大杯: '杯', 小勺: '勺', 大勺: '勺', 小份: '份', 大份: '份', 小块: '块', 大块: '块', 小袋: '袋', 小包: '包', 小碟: '碟' };
// 数字（含「1/3」分数）、中文数字、两、半；量词可带儿化（「份儿包菜」）。
const quantity = new RegExp(`(\\d+(?:\\.\\d+)?(?:\\/\\d+(?:\\.\\d+)?)?|[一二三四五六七八九十]+|两|半|几[十百]?)\\s*((?:${unitWords})(?:儿)?)?`, 'gi');
const chineseDigits = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function chineseNumber(text) {
  if (text.includes('/')) {
    const parts = text.split('/').map(Number);
    if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1]) || parts[1] === 0) return null;
    return Math.round((parts[0] / parts[1]) * 1000) / 1000;
  }
  if (text === '半') return 0.5;
  if (text === '两') return 2;
  if (/^几/.test(text)) return null;
  if (/^\d/.test(text)) {
    const value = Number(text);
    return Number.isFinite(value) ? value : null;
  }
  if (!text.includes('十')) {
    let sum = 0;
    for (const ch of text) {
      if (!(ch in chineseDigits)) return null;
      sum = sum * 10 + chineseDigits[ch];
    }
    return sum;
  }
  const parts = text.split('十');
  if (parts.length > 2) return null;
  const [tens, ones] = parts;
  if ((tens && !(tens in chineseDigits)) || (ones && !(ones in chineseDigits))) return null;
  return (tens ? chineseDigits[tens] : 1) * 10 + (ones ? chineseDigits[ones] : 0);
}
// 没带单位的数字只在段落两头算份量：「杂粮饭40」是 40 g，「100%黑巧克力」里的 100 不是份量。
const atBoundary = (segment, start, end, number) => {
  // 「1斤半」：紧跟在单位后面的「半」也是份量。
  if (number === '半' && new RegExp(`^(?:${unitWords})$`, 'i').test(segment[start - 1] ?? '')) return true;
  if (segment[end] && /[%％折]/.test(segment[end])) return false;
  const edge = (ch) => !ch || /[\s+＋、，,。；;：:/／|｜]/.test(ch);
  return edge(segment[start - 1]) || edge(segment[end]);
};

// —— 无分隔符的连写（「洋葱青椒黄瓜鸡胸肉杏鲍菇」「甜玉米鸡蛋酱罗马生菜」）靠词表切分 ——
// 词表 = 常吃食物目录的名称与别名 + 下面的常见食物词；只在能切出两个以上已知词时才切，免得「奥尔良鸡排」「煮鸡蛋」被拆开。
// 切出来的单字碎片：后缀字（酱/丝/丁…）并到前一个词（鸡蛋酱），其余并到后一个词（罗马 + 生菜）；
// 「味」和泛称词（饼干/面包/巧克力…）把前后粘成一个（酸奶味饼干、牛奶面包）。
const commonFoods = `西红柿 番茄 小番茄 圣女果 樱桃番茄 洋葱 青椒 彩椒 尖椒 辣椒 黄瓜 生菜 罗马生菜 娃娃菜 白菜 大白菜 包菜 卷心菜 甘蓝 紫甘蓝 菠菜 油菜 芹菜 西芹 韭菜 茼蒿 空心菜 苋菜 菜心 拌蔬菜 芥蓝 芦笋 秋葵 茄子 萝卜 胡萝卜 白萝卜 土豆 马铃薯 红薯 地瓜 紫薯 山药 芋头 莲藕 南瓜 冬瓜 丝瓜 苦瓜 西葫芦 豆角 四季豆 豇豆 豌豆 毛豆 鹰嘴豆 黄豆 黑豆 绿豆 红豆 豆腐 豆干 豆皮 腐竹 豆芽 金针菇 香菇 杏鲍菇 蘑菇 木耳 银耳 平菇 海带 紫菜 蒜苗 香菜 紫苏 西兰花 花椰菜 菜花 甜玉米 玉米 水果玉米 玉米段 竹笋 荸荠 菱角
鸡蛋 鸭蛋 鹌鹑蛋 咸鸭蛋 皮蛋 酸奶 牛奶 纯牛奶 奶酪 乳酪 芝士 黄油 奶油 炼乳 豆浆 豆奶
鸡胸肉 鸡胸 鸡腿 鸡排 鸡翅 鸡爪 鸡丁 鸡肉 鸭胸 烤鸭 猪肉 瘦肉 五花肉 排骨 猪排 牛肉 牛排 牛腩 牛腱 羊肉 肉丸 鱼丸 虾丸 贡丸 午餐肉 火腿 培根 香肠 烤肠 腊肠 肉松 叉烧 肥牛 肥羊
虾仁 大虾 基围虾 青虾 龙虾 虾皮 虾米 螃蟹 鲤鱼 鲫鱼 草鱼 鲈鱼 带鱼 黄花鱼 三文鱼 金枪鱼 鳕鱼 鱿鱼 墨鱼 花蛤 蛤蜊 牡蛎 生蚝 扇贝 海参 鱼片 鱼头
米饭 杂粮饭 糙米饭 炒饭 小米粥 燕麦 麦片 杂粮 全麦面包 面包 餐包 吐司 馒头 花卷 包子 饺子 水饺 馄饨 面条 米粉 米线 粉丝 意面 烙饼 煎饼 饼干 威化 薯片 锅巴 蛋糕 黑巧克力 巧克力 辣条 爆米花 坚果 核桃 杏仁 花生 芝麻 南瓜子 腰果 开心果 红枣 桂圆 枸杞 葡萄干
苹果 梨子 橙子 橘子 柚子 柠檬 香蕉 芭蕉 猕猴桃 油桃 李子 葡萄 提子 西瓜 哈密瓜 甜瓜 木瓜 芒果 菠萝 荔枝 龙眼 樱桃 枇杷 蓝莓 草莓 树莓 榴莲 山竹 火龙果 百香果 椰子 牛油果
咖啡 美式咖啡 拿铁咖啡 拿铁 卡布奇诺 摩卡 绿茶 红茶 乌龙茶 普洱 可乐 雪碧 果汁 橙汁 苹果汁 奶昔 气泡水 苏打水 汽水 啤酒 红酒 白酒 米酒
橄榄油 紫苏籽油 亚麻籽油 椰子油 酱油 蚝油 豆瓣酱 番茄酱 芝麻酱 花生酱 辣椒酱 甜面酱 沙拉酱 蛋黄酱 千岛酱 蜂蜜 白糖 红糖 胡椒 孜然`;
export const commonLexicon = { words: new Set(commonFoods.split(/\s+/)), max: 8 };
const glueWords = new Set(['饼干', '饮料', '饮品', '糖果', '巧克力', '面包', '蛋糕', '餐包', '吐司', '馒头', '花卷', '包子', '饺子', '馄饨', '面条', '米粉', '米线', '粉丝', '意面', '烙饼', '煎饼', '威化', '薯片', '锅巴', '辣条', '肉松', '火腿', '培根', '香肠', '烤肠', '腊肠', '午餐肉', '叉烧']);
const suffixChars = new Set([...'酱汁泥末丝丁干皮酥糊蓉丸卷饼糕肠头尾骨']);
// 冷热/杯型前缀：不是名称的一部分，「热拿铁咖啡」就是拿铁咖啡。整段去掉它命中词表就不切（见 splitRun）。
const servingPrefix = /^(?:冰镇|常温|大杯|中杯|小杯|热|冰)/;
const splitAliases = (text) => String(text ?? '').split(/[、,，;；/|\s]+/).filter(Boolean);

// 目录里的名称与别名也进词表（「真空免煮水果甜玉米段」整词优先于「甜玉米」）。
export function catalogLexicon(rows) {
  const words = new Set(commonLexicon.words);
  for (const row of rows ?? []) for (const name of [row['食物名称'], ...splitAliases(row['别名'])]) if (name && name.trim().length >= 2) words.add(name.trim().toLowerCase());
  return { words, max: Math.max(commonLexicon.max, ...[...words].map((word) => word.length)) };
}

function splitRun(text, lexicon) {
  // 「吃个苹果」「吃了个苹果」「喝了杯豆浆」「来碗汤」：开头的动词（语气词已剥掉「吃了」时会只剩量词）和跟班的无数字量词不是名称；
  // 「个」总是剥，其余量词后面至少剩两个字才剥，免得「碗面」「盒饭」被削成一个字。
  // 空格不进词但占位置（at 记每个字在传入文本里的下标）：返回的词带起止位置，连写切出的词首尾相接（热美式|咖啡），空格分开的不相接。
  const chars = [];
  const at = [];
  for (let index = 0; index < text.length; index += 1) if (!/\s/.test(text[index])) { chars.push(text[index]); at.push(index); }
  let run = chars.join('');
  const strip = (pattern) => { const next = run.replace(pattern, ''); at.splice(0, run.length - next.length); run = next; };
  strip(/^(?:吃|喝|来)(?:了|过)?/);
  strip(/^个(?=.)/);
  strip(/^(?:杯|碗|份|块|片|根|颗|粒|串|把|袋|盒|瓶|支|条|勺|碟|包(?!菜))(?=..)/);
  const word = (value, start, end) => ({ text: value, start: at[start], end: at[end - 1] + 1 });
  // 纯标点、只剩修饰词、没有文字的碎片不是名称。
  if (!run || !/[\u4e00-\u9fa5A-Za-z0-9]/.test(run) || !cleanName(run).name) return [];
  if (lexicon.words.has(run.toLowerCase())) return [word(run, 0, run.length)];
  // 「热拿铁咖啡」「冰美式咖啡」「大杯美式咖啡」：去掉冷热/杯型前缀后整段就是词表里的词，不切——切成「拿铁」+「咖啡」会凭空多出一种食物。
  const plain = run.replace(servingPrefix, '');
  if (plain.length >= 2 && lexicon.words.has(plain.toLowerCase())) return [word(run, 0, run.length)];
  const pieces = [];
  for (let start = 0; start < run.length;) {
    let length = Math.min(lexicon.max, run.length - start);
    while (length >= 2 && !lexicon.words.has(run.slice(start, start + length).toLowerCase())) length -= 1;
    if (length >= 2) { pieces.push({ text: run.slice(start, start + length), known: true, start, end: start + length }); start += length; }
    else { pieces.push({ text: run[start], known: false, start, end: start + 1 }); start += 1; }
  }
  if (pieces.filter((piece) => piece.known).length < 2) return [word(run, 0, run.length)];
  const words = [];
  let pending = '';
  let from = 0;
  for (const piece of pieces) {
    if (!piece.known) {
      if (words.length && suffixChars.has(piece.text)) { words[words.length - 1].text += piece.text; words[words.length - 1].end = piece.end; }
      else { if (!pending) from = piece.start; pending += piece.text; }
      continue;
    }
    const previous = words[words.length - 1];
    if (previous && (glueWords.has(piece.text) || pending === '味')) { previous.text += pending + piece.text; previous.end = piece.end; pending = ''; continue; }
    words.push({ text: pending + piece.text, start: pending ? from : piece.start, end: piece.end });
    pending = '';
  }
  if (pending) { if (!words.length) return [word(run, 0, run.length)]; words[words.length - 1].text += pending; words[words.length - 1].end = pieces[pieces.length - 1].end; }
  return words.map(({ text: value, start, end }) => word(value, start, end));
}

// 段落切成名称与份量交替的 token，各带在段落里的起止位置；名称的位置来自 splitRun（trim 掉的前导空格要加回去）。
function scan(segment, lexicon) {
  const tokens = [];
  const pushRun = (raw, from) => {
    const lead = raw.length - raw.trimStart().length;
    for (const word of splitRun(raw.trim(), lexicon)) tokens.push({ kind: 'text', value: word.text, start: from + lead + word.start, end: from + lead + word.end });
  };
  let last = 0;
  for (const match of segment.matchAll(quantity)) {
    const [raw, number, unit] = match;
    const start = match.index;
    const end = start + raw.length;
    if (!unit && !atBoundary(segment, start, end, number)) continue;
    pushRun(segment.slice(last, start), last);
    tokens.push({ kind: 'qty', value: chineseNumber(number), unit: unit ? normalizeUnit(unit) : null, number, raw: raw.trim(), start, end });
    last = end;
  }
  pushRun(segment.slice(last), last);
  return tokens;
}

// 名称和份量相邻就配对，谁前谁后都行：「洋葱55g」「5g 生可可粉」；一个段落里没有份量的名称保留为「缺份量」。
// 份量前面连着几个名称时只配一个，其余按缺份量保留，不丢；前后都有名称时（「罗马生菜5只虾仁」）称重单位跟前面的名字，
// 个/只/杯这类量词归更配的那个（按量词表里具体食物 > 品类 > 通用兜底判亲和，平手跟前面的名字）；
// 后面的名称自己紧跟着份量（「鸡蛋2个甜玉米1段」）时不抢，份量归前面的名称；带连词尾巴的（「虾仁加」）或无单位数字（「甜玉米段 1/3」）不算，
// 「8 个虾仁 加一个岩烧乳酪餐包」的 8 个仍归虾仁。
const affinity = (name, unit) => {
  const rows = unitGrams.filter((row) => [].concat(row.unit).includes(unit));
  const food = normalizeName(name);
  return rows.some((row) => row.food && [].concat(row.food).some((item) => food.includes(normalizeName(item)))) ? 3
    : rows.some((row) => row.category === categoryOf(name)) ? 2 : rows.some((row) => !row.food && !row.category) ? 1 : 0;
};
function bind(tokens) {
  const items = [];
  let pendingText = null;
  let pendingQty = null;
  let justEmitted = false;
  let justNamed = false;
  // 条目带上名称 token 的起止位置（span），上层据此判同一段文字是不是被解析了两次。
  const spanOf = (token) => [token.start, token.end];
  const emit = (name, qty, order, span = null) => items.push({ 名称: name, 份量: qty?.value ?? null, 单位: qty?.unit ?? null, order, 原文: (qty ? (order === 'name-first' ? `${name}${qty.raw}` : `${qty.raw} ${name}`) : name).trim(), span });
  for (const [index, token] of tokens.entries()) {
    if (token.kind === 'text') {
      justEmitted = false;
      justNamed = false;
      if (pendingQty) { emit(token.value, pendingQty, 'qty-first', spanOf(token)); pendingQty = null; justNamed = true; }
      else { if (pendingText) emit(pendingText.value, null, null, spanOf(pendingText)); pendingText = token; }
      continue;
    }
    if (pendingText) {
      const next = tokens[index + 1];
      const nextQty = tokens[index + 2];
      const nextHasQty = next?.kind === 'text' && !(next.value.length >= 3 && /[加和与跟及]$/.test(next.value))
        && nextQty?.kind === 'qty' && nextQty.unit != null && affinity(next.value, nextQty.unit) > 0;
      // 名称与份量之间隔着空格、量词又紧跟下一个名称（「蛋炒饭  5 个鸡肉串 3 个鸡翅 4 个春卷」）时，份量归后面的名称；
      // 量词与后面的名称之间也隔着空格（「鸡蛋 2 个 甜玉米」）或连写（「鸡蛋2个甜玉米1段」）时仍归前面的名称。
      const spacedBefore = Number.isFinite(token.start) && Number.isFinite(pendingText.end) && token.start > pendingText.end;
      const attachedAfter = next?.kind === 'text' && Number.isFinite(token.end) && next.start === token.end;
      if (spacedBefore && attachedAfter && !isMass(token.unit) && affinity(next.value, token.unit) >= affinity(pendingText.value, token.unit)) {
        emit(pendingText.value, null, null, spanOf(pendingText));
        emit(next.value, token, 'qty-first', spanOf(next));
        tokens[index + 1] = { kind: 'skip' };
      } else if (next?.kind === 'text' && !nextHasQty && !isMass(token.unit) && affinity(next.value, token.unit) > affinity(pendingText.value, token.unit)) {
        emit(pendingText.value, null, null, spanOf(pendingText));
        emit(next.value, token, 'qty-first', spanOf(next));
        tokens[index + 1] = { kind: 'skip' };
      } else emit(pendingText.value, token, 'name-first', spanOf(pendingText));
      pendingText = null;
      justEmitted = true;
      justNamed = true;
      continue;
    }
    if (token.kind === 'skip') continue;
    // 「一个半」「西红柿一个半」：紧跟在份量后面的「半」加到那份上。
    else if (token.number === '半' && (pendingQty || justEmitted)) {
      if (pendingQty) pendingQty = { ...pendingQty, value: (pendingQty.value ?? 0) + 0.5, raw: `${pendingQty.raw}半` };
      else { items.at(-1).份量 = (items.at(-1).份量 ?? 0) + 0.5; items.at(-1).原文 += '半'; }
    }
    // 「半条鱼 120g」：称重份量跟在已经定了量词的条目后面（不在段尾、后面不紧跟名称）时，作为那一条的克重，不再变成无主份量。
    else if (justNamed && isMass(token.unit) && tokens[index + 1]?.kind !== 'text'
      && items.length && !isMass(items.at(-1).单位) && items.at(-1).份量 != null && items.at(-1).克重 == null) {
      items.at(-1).克重 = round(token.value * massUnits[token.unit], 1);
      items.at(-1).原文 = `${items.at(-1).原文} ${token.raw}`;
      justNamed = false;
    }
    // 「1斤3两」：相邻两个质量份量合成一个克数。
    else if (pendingQty && isMass(pendingQty.unit) && isMass(token.unit)) pendingQty = { ...token, value: pendingQty.value * massUnits[pendingQty.unit] + token.value * massUnits[token.unit], unit: 'g', raw: `${pendingQty.raw}${token.raw}` };
    else pendingQty = token;
  }
  if (pendingText) emit(pendingText.value, null, null, spanOf(pendingText));
  // 只有份量没有名称（「再来 2 个」）：名称留空，交由上层记进未解析。
  if (pendingQty) emit('', pendingQty, 'qty-first');
  return items;
}

export const normalizeUnit = (unit) => {
  const cleaned = String(unit ?? '').toLowerCase().replace(/儿$/, '');
  if (!cleaned) return null;
  return unitAliases[cleaned] ?? cleaned;
};

// 合理性检查：超过 20 份/个/只，多半是拆错了（「鸡蛋 277 只」）；重量上限看单个而不是合计——4 个番茄 600 g 合法，
// 「3公斤排骨」「1斤半带鱼」这种单项重量不合法——否则照单全收会把拆错的数当真。
const portionLimit = ({ 份量, 单位 }, grams) => {
  if ((isCount(单位) || 单位 === '份') && 份量 > 20) return `份数超出合理范围（${份量} ${单位}）`;
  const single = isCount(单位) || 单位 === '份' ? grams / 份量 : grams;
  if (single > 500) return `重量超出合理范围（${grams} g）`;
  return null;
};

// 解析一段备注 → { items, unparsed, total, estimate, nutritionSource }。
// items：[{ 名称, 份量, 单位, 重量g, 依据, 原文, 默认份量?, span }]；unparsed：[{ 名称, 原文, 原因 }]（份量含糊、只有份量没有名字、超出合理范围）；
// span：名称在正文里的起止位置 [start, end)（正文 = 去掉营养段、前缀、语气词之后的文本，同一餐里所有条目同一个坐标系）；连写切出的词首尾相接，
// 空格/标点分开的不相接——food-import 据此分辨「同一段文字被解析了两次」和「真的写了两次」。
// total：备注里抽到的营养值（什么都没抽到为 null），有热量值时 nutritionSource = 'note-total'（数值在前的单项没有热量值不算总计）；
// estimate 是热量的给法 { low, high, hedged }（区间 / 约数）。
// 重量g 只用量词默认表；匹配到常吃食物后用 resolveGrams 按条目的每份重量重算。
export function parseFoods(text, { lexicon = commonLexicon } = {}) {
  const { text: stripped, total, estimate } = extractNutrition(text);
  const items = [];
  const unparsed = [];
  const body = stripped.replace(prefix, '').replace(fraction, '$1/$2').replace(fractionWords, (_, value) => `1/${chineseNumber(value)}`)
    // 连写的「乳酪餐包1/3甜玉米」：汉字后紧跟分数时断开，分数才被当成份量而不是名称的一部分。
    .replace(/(?<=[\u4e00-\u9fa5])(?=\d+\/\d+[\u4e00-\u9fa5])/g, ' ').replace(noise, ' ');
  // 段落连同它在正文里的起点：条目的 span 落到正文的坐标系。
  const segments = [];
  let cursor = 0;
  for (const match of body.matchAll(separators)) { segments.push([body.slice(cursor, match.index), cursor]); cursor = match.index + match[0].length; }
  segments.push([body.slice(cursor), cursor]);
  for (const [piece, base] of segments) {
    const segment = piece.trim();
    if (!segment) continue;
    const offset = base + piece.length - piece.trimStart().length;
    for (const item of bind(scan(segment, lexicon))) {
      const { name, vague } = cleanName(item.名称);
      const { 原文, order, 份量, span } = item;
      if (!name) { unparsed.push({ 名称: '', 原文, 原因: '只有份量没有食物名' }); continue; }
      // 只写名字没写份量（主人不再逐项称重，这是常态）：按一份估算，匹配到常吃食物后 planMealFoods 按条目的每份重量重算；带「一些/少许」的进未解析。
      const defaultPortion = 份量 == null && !vague;
      const entry = { 名称: name, 份量: defaultPortion ? 1 : 份量, 单位: defaultPortion ? '份' : item.单位 ?? (份量 == null ? null : order === 'qty-first' ? '个' : 'g'), 原文, span: span ? [span[0] + offset, span[1] + offset] : null };
      if (defaultPortion) entry.默认份量 = true;
      if (entry.份量 == null) { unparsed.push({ 名称: name, 原文, 原因: '份量含糊（少量/一些）' }); continue; }
      // 条目的称重覆盖（「半条鱼 120g」的 120 g）优先于量词换算与目录每份重量。
      const grams = item.克重 != null ? { grams: item.克重, basis: '称重' } : resolveGrams(entry, null);
      const limit = portionLimit(entry, grams.grams);
      if (limit) { unparsed.push({ 名称: name, 原文, 原因: limit }); continue; }
      items.push({ ...entry, ...(item.克重 != null ? { 克重: item.克重 } : {}), 重量g: grams.grams, 依据: defaultPortion ? `份量按默认值估算，主人未写克数：${grams.basis}` : grams.basis });
      if (grams.grams == null) unparsed.push({ 名称: name, 原文, 原因: grams.basis });
    }
  }
  return { items, unparsed, total, estimate, nutritionSource: total?.kcal != null ? 'note-total' : null };
}

// 重量：称重单位直接换算；个数优先套常吃食物的每份重量（一个威化 = 一支 12 g；只写名字按一「份」估的，条目按份计时就是条目的一份），再查量词默认表。
export function resolveGrams(item, entry) {
  const unit = normalizeUnit(item.单位);
  if (item.份量 == null) return { grams: null, basis: '缺份量' };
  if (unit == null) return { grams: null, basis: '没有单位' };
  if (isMass(unit)) return { grams: round(item.份量 * massUnits[unit]), basis: '称重' };
  const servingWeight = Number(entry?.['每份重量（g）']);
  const servingUnit = entry?.['每份单位'];
  const byServing = servingUnit === '份' ? unit === '份' : isCount(servingUnit) && (genericUnits.has(unit) || unit === servingUnit);
  if (entry && servingWeight > 0 && byServing) {
    return { grams: round(item.份量 * servingWeight), basis: `常吃食物每${servingUnit} ${servingWeight} g` };
  }
  const hit = gramsFor(unit, { category: categoryOf(entry?.['食物名称'] ?? item.名称), food: entry?.['食物名称'] ?? item.名称 });
  return hit ? { grams: round(item.份量 * hit.grams), basis: `默认每${unit} ${hit.grams} g：${hit.source}` } : { grams: null, basis: `量词「${unit}」没有换算依据` };
}

const isSubsequence = (query, name) => {
  let index = 0;
  for (const ch of name) if (ch === query[index]) index += 1;
  return index === query.length;
};
// 「小番茄/小米/小葱」和「番茄/米/葱」常是不同食物：只差一个「小/大」前缀的不算包含，要精确或别名才行。
const sizeVariant = (long, short) => long.length === short.length + 1 && /^[大小]/.test(long) && long.endsWith(short);
// 「鸡蛋酱/牛肉丸/鸡蛋卷」是另一种食品，不是「鸡蛋/牛肉」：名称后接这些产品后缀的也不算包含。
const productSuffix = /^[酱汁泥干肠丸饼糕卷面粉茶糖酥罐头奶酪油]/;
const productVariant = (query, name) => query.length > name.length && query.startsWith(name) && productSuffix.test(query.slice(name.length));
const contains = (query, name) => (name.includes(query) || query.includes(name))
  && !sizeVariant(query, name) && !sizeVariant(name, query) && !productVariant(query, name);
function scoreEntry(query, row) {
  let best = { score: 0, method: null };
  for (const name of [row['食物名称'], ...splitAliases(row['别名'])].map(normalizeName).filter(Boolean)) {
    if (name === query) return { score: 100, method: '精确' };
    const hit = query.length >= 2 && contains(query, name)
      ? { score: 80 + Math.round(15 * Math.min(name.length, query.length) / Math.max(name.length, query.length)), method: '包含' }
      : query.length >= 2 && isSubsequence(query, name) ? { score: 60 + Math.round(20 * query.length / name.length), method: '字序' } : null;
    if (hit && hit.score > best.score) best = hit;
  }
  return best;
}

// 营养词本身不是食物：「蛋白 2 个」「48g脂肪」「kcal」这类候选词在匹配阶段直接丢弃，不进匹配也不列未匹配（「蛋白」曾按「包含」匹配到「乳清蛋白威化」）；
// 单独成词的「总/净/合计/摄入」只可能是从「总热量」这类标签上掉下来的，同样丢弃。营养词是封闭集合，就这些。
const nutritionWords = /^(?:(?:总|净|合计|小计|总计|摄入)?(?:蛋白质?|脂肪|油脂|碳水(?:化合物)?|膳食纤维|纤维|脂|纤|热量|能量|千卡|大卡|卡路里|kcal|kj|钠|钙|糖)+|总|净|合计|小计|总计|摄入)$/;
export const isNutritionWord = (name) => nutritionWords.test(normalizeName(name));

// 名称匹配常吃食物：精确（名称或别名）> 包含 > 字序；并列最高分视为歧义不匹配。匹配不到由调用方决定（不自动新建）。
export function matchFood(name, rows) {
  const query = normalizeName(name, { query: true });
  if (isNutritionWord(query)) return { row: null, score: 0, method: null, candidates: [] };
  const scored = rows.map((row) => ({ row, ...scoreEntry(query, row) })).filter((item) => item.score >= 60).sort((left, right) => right.score - left.score);
  if (!scored.length || (scored[1] && scored[0].score === scored[1].score)) {
    return { row: null, score: scored[0]?.score ?? 0, method: scored.length ? '歧义' : null, candidates: scored.slice(0, 2).map((item) => item.row['食物名称']) };
  }
  return { row: scored[0].row, score: scored[0].score, method: scored[0].method, candidates: [] };
}

// 新建常吃食物用的营养通用值（每 100 g 可食部）。优先中国食物成分表第 6 版；表里没有的注明替代来源。
// 导入管线不再自动新建条目；主人在备注里写了目录没有的食物时由调用方拿这些值补建。
export const foodNutrition = [
  { name: '蓝莓', aliases: ['蓝梅'], category: '水果', per100: { energy: 57, protein: 0.7, fat: 0.3, carbs: 14.5, fiber: 2.4, sodium: 1 },
    source: '中国食物成分表（第6版）未收录蓝莓；USDA FoodData Central 090052 Blueberries, raw：每 100 g 57 kcal、蛋白质 0.7 g、脂肪 0.3 g、碳水 14.5 g、膳食纤维 2.4 g、钠 1 mg' },
  { name: '鸡胸肉', aliases: ['鸡胸', '鸡胸脯肉', '鸡胸脯'], category: '肉', per100: { energy: 118, protein: 24.6, fat: 1.9, carbs: 0.6, fiber: 0, sodium: null },
    source: '中国食物成分表（第6版）鸡胸脯肉：每 100 g 118 kcal、蛋白质 24.6 g、脂肪 1.9 g、碳水 0.6 g（生重）' },
  { name: '秋葵', aliases: ['黄秋葵', '羊角豆'], category: '蔬菜', per100: { energy: 25, protein: 1.8, fat: 0.2, carbs: 6.2, fiber: 1.8, sodium: 8.7 },
    source: '中国食物成分表（第6版）秋葵［黄秋葵、羊角豆］：每 100 g 25 kcal、蛋白质 1.8 g、脂肪 0.2 g、碳水 6.2 g、膳食纤维 1.8 g、钠 8.7 mg' },
  { name: '花椰菜', aliases: ['菜花', '花菜'], category: '蔬菜', per100: { energy: 20, protein: 1.7, fat: 0.2, carbs: 4.2, fiber: 2.1, sodium: null },
    source: '中国食物成分表（第6版）菜花（白色）［花椰菜］：每 100 g 20 kcal、蛋白质 1.7 g、脂肪 0.2 g、碳水 4.2 g、膳食纤维 2.1 g' },
  { name: '胡萝卜', aliases: ['胡萝卜丝', '红萝卜', '金笋'], category: '蔬菜', per100: { energy: 39, protein: 1, fat: 0.2, carbs: 8.8, fiber: 1.1, sodium: null },
    source: '中国食物成分表（第6版）胡萝卜（红）：每 100 g 39 kcal、蛋白质 1.0 g、脂肪 0.2 g、碳水 8.8 g、膳食纤维 1.1 g' },
  { name: '杂粮饭（熟）', aliases: ['杂粮饭', '五谷饭', '糙米饭'], category: '主食', per100: { energy: 151.5, protein: 4.2, fat: 1.2, carbs: 29.2, fiber: 2.8, sodium: null },
    source: '中国食物成分表无杂粮饭条目；按主人 12-02 口径：熟饭 = 生米 × 0.43（生熟比 1:2.3），套用常吃食物「十色糙米」每 100 g 352.3 kcal、蛋白质 9.8 g、脂肪 2.7 g、碳水 67.9 g、膳食纤维 6.6 g（成分表米饭（蒸）为 116 kcal / 碳水 25.9 g，供参考）' },
  { name: '美式咖啡', aliases: ['热美式', '冰美式', '黑咖啡', '美式'], category: '饮品', per100: { energy: 1, protein: 0.1, fat: 0, carbs: 0, fiber: 0, sodium: 2 },
    source: '中国食物成分表（第6版）无现磨美式咖啡条目；USDA FoodData Central 14181B Beverages, coffee, brewed, prepared with tap water：每 100 g 1 kcal、蛋白质 0.1 g、脂肪 0、碳水 0 g、钠 2 mg（不加糖不加奶）' },
];

export function nutritionFor(name) {
  const query = normalizeName(name);
  return foodNutrition.find((item) => [item.name, ...item.aliases].some((alias) => normalizeName(alias) === query))
    ?? foodNutrition.find((item) => [item.name, ...item.aliases].some((alias) => normalizeName(alias).includes(query) || query.includes(normalizeName(alias))))
    ?? null;
}

// 补建常吃食物的行：散装口径与主人 12-03 建的条目一致——每份 1 g，每份营养 = 每克值，每100g 字段 = 每百克值；价格留空待补。
export function newEntryFields(name, { date } = {}) {
  const nutrition = nutritionFor(name);
  const per100 = nutrition?.per100 ?? {};
  const perGram = (value) => value == null ? null : Number((value / 100).toFixed(4));
  return {
    食物名称: nutrition?.name ?? name,
    别名: [...new Set([...(nutrition?.aliases ?? []), name].filter((alias) => alias && alias !== nutrition?.name))].join('、') || null,
    每份单位: 'g', '每份重量（g）': 1,
    '每份热量（kcal）': perGram(per100.energy), '每份碳水（g）': perGram(per100.carbs), '每份纤维（g）': perGram(per100.fiber),
    '每100g能量（kcal）': per100.energy ?? null, '每100g蛋白质（g）': per100.protein ?? null, '每100g脂肪（g）': per100.fat ?? null,
    '每100g碳水（g）': per100.carbs ?? null, '每100g膳食纤维（g）': per100.fiber ?? null, '每100g钠（mg）': per100.sodium ?? null,
    营养资料来源: nutrition?.source ?? '待补：自动新建时未查到通用营养值',
    来源和备注: `由 import-glucose.mjs 按血糖仪事件备注自动新建（${date ?? '日期未知'}）${nutrition ? '' : '；营养值待补'}；价格待补。`,
  };
}
