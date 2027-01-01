// 餐次备注 → 食物明细 → 价格补全。import-glucose.mjs 写完餐次记录后对带「事件备注」的餐次调用：
// 解析（food-parse）→ 匹配常吃食物（精确 > 别名/包含 > 未命中按类别默认值，不丢）→ 写明细 → 补北京价格（food-prices）。
// 备注带营养总计段时合计以总计为准：逐项营养照常算，偏差超过 10% 的营养项按比例缩放，明细备注写「按主人备注总计校准」；
// 「约 600 kcal」「550–650 kcal」这类大致估算不缩放（没列的配料也算在里面），只写进餐次记录的整餐热量录入。
// 幂等：餐次已有手工明细就整餐跳过（不改备注）；只有本管线自动建的明细时按「餐次 + 食物 + 重量」键补缺。
// 只写名字没写份量的（主人不再逐项称重）：按常吃食物的一个单位估（一段/一盒/一份），明细备注写明是默认估算。
// 2026-12-08 起匹配不到常吃食物的不再只列名：按类别默认值（food-parse 的 categoryDefaults）估营养与份量照样建明细，名字进待补条目，
// 补条目后重跑就地校正——铁律：任何食物候选都不丢。旧行为保留为严格模式（withDetailRows 不传 fallback），只建匹配到的行。
// 重跑时上次按兜底建的行（同餐次、同原名、自动建且没挂常吃食物）就地 update：补了条目的改成条目的营养、成本、估算方式与备注，
// 仍是兜底但估算变了的（类别默认值改了）也改这一行；不另建第二行，字段没变就不写（幂等）。
// 2026-12-09 起同一餐里同一种食物只保留一条：目录别名把「热美式咖啡 210g」切成「热美式」+「咖啡210g」这类同一段文字被解析两次的按原文位置合并，
// 丢掉的进未解析、不进待补条目；位置分开、都带份量的（「鸡蛋酱 30g 鸡蛋酱 20g」）是两次进食，照旧两条。
import { createRecords, records, recordsByIds, updateRecords } from './feishu.mjs';
import { catalogLexicon, categoryFallback, extractNutrition, genericUnits, isCount, isNutritionWord, matchFood, normalizeName, parseFoods, resolveGrams } from './food-parse.mjs';
import { catalogPriceFields, douyinQuote, hasPriceRecord, needsBeijingPrice, priceChannel, priceRecordFields, xinfadiLatestDate, xinfadiQuote } from './food-prices.mjs';
import { portionCost } from './pricing.mjs';
import { num as number } from './utils.mjs';

export const autoNote = '自动解析：血糖仪事件备注';
// 兜底明细的「估算方式」：飞书「食物明细」表的该字段是单选，现有选项 包装标签 / 称重换算 / 豆包目测 / 其他估算（2026-12-08 查），
// 没有「类别默认值」；按约束不改表结构，写「其他估算」，类别写在备注里。日后 select 加了该选项，改这一个值即可。
export const categoryEstimateMethod = '其他估算';
export const catalogFields = ['食物名称', '别名', '品牌或规格', '每份单位', '每份重量（g）', '每份热量（kcal）', '每份碳水（g）', '每份纤维（g）', '营养资料来源', '来源和备注',
  '最近购入价（元）', '包装份数', '包装净重（g）', '每100g能量（kcal）', '每100g蛋白质（g）', '每100g脂肪（g）', '每100g碳水（g）', '每100g膳食纤维（g）', '每100g钠（mg）'];
export const priceFields = ['食物名称', '常吃食物', '记录日期', '单价（元/500g）', '原价（元/公斤）', '来源', '市场或渠道', '备注'];
export const detailFields = ['食物', '所属餐次', '常吃食物', '实际份量', '份量单位', '实际重量（g）', '热量录入（kcal）', '碳水录入（g）',
  '蛋白质录入（g）', '脂肪录入（g）', '纤维录入（g）', '本次成本（元）', '估算方式', '备注'];
const noteField = '豆包原文或备注';

const compact = (row) => Object.fromEntries(Object.entries(row).filter(([, value]) => value != null));
const detailKey = (row) => `${row['食物']}|${row['实际重量（g）']}`;
const isAuto = (row) => String(row['备注'] ?? '').startsWith(autoNote);
// 兜底行：本管线自动建、没挂常吃食物的明细。重跑时按原名（忽略首尾标点、空白与「了/的」）认领，就地更新而不是另建一行；
// 目录词表变了、同一段文字解析成别的名字时（旧行写的是「美式咖啡」、这次解析成「咖啡」）再按匹配到的条目名认一次（withDetailRows）。
const isFallbackRow = (row) => isAuto(row) && !row['常吃食物']?.length;
const normalizeEmpty = (value) => Array.isArray(value) && value.length === 0 ? null : (value ?? null);
const sameValue = (left, right) => {
  const a = normalizeEmpty(left);
  const b = normalizeEmpty(right);
  if (a != null && b != null && (typeof a === 'number' || typeof b === 'number')) return Number(a) === Number(b);
  return JSON.stringify(a) === JSON.stringify(b);
};
// 就地更新只写有变化的字段；新行没有而旧行有值的（条目缺纤维数据）写 null 清掉。所属餐次不变，不比也不写。没变化返回 null。
const changedFields = (stale, row) => {
  const fields = {};
  for (const [field, value] of Object.entries(row)) if (field !== '所属餐次' && !sameValue(stale[field], value)) fields[field] = value;
  for (const field of detailFields) if (field !== '所属餐次' && !(field in row) && normalizeEmpty(stale[field]) != null) fields[field] = null;
  return Object.keys(fields).length ? fields : null;
};
// 餐次记录里整餐热量的一组字段。热量（kcal） 是飞书公式，只要 整餐热量录入 有数就优先用它，否则按明细求和。
export const energyField = '整餐热量录入（kcal）';
// 整餐录入是一组：热量、来源、区间，以及备注里写明的整餐碳水/蛋白质/脂肪/纤维总计（主人备注有总计段时优先采用，明细不重复计入）。
export const energyKeys = [energyField, '热量来源', '热量区间下限（kcal）', '热量区间上限（kcal）',
  '整餐碳水录入（g）', '整餐蛋白质录入（g）', '整餐脂肪录入（g）', '整餐纤维录入（g）'];
export const defaultMealKcal = 500;
const hasFoodInNote = (note) => Boolean(String(note ?? '').trim()) && parseFoods(note).items.some((item) => !isNutritionWord(item.名称));
export function isDefaultMealEnergy({ note, energy }) {
  if (number(energy) > 0) return false;
  if (extractNutrition(note).total?.kcal != null) return false;
  return !hasFoodInNote(note);
}

// 一餐的整餐热量：事件表「摄入热量」列是主人在血糖仪 App 里填的，优先；没有时用备注里的——「约 600 kcal」取 600，
// 「550–650 kcal」取中位并记上下限。事件表有值时备注的区间照补、单值不用。
// 备注里写了具体食物但没写热量时返回空对象，热量走明细求和；既没写热量也没写吃什么时按默认 500 kcal 估算（热量来源记「其他估算」）。
// 备注总计段里的蛋白质、脂肪、碳水、膳食纤维一并写进对应的「整餐*录入（g）」字段；缺的项留空，由明细求和或另行估算。
export function mealEnergyFields({ note, energy }) {
  const { total, estimate } = extractNutrition(note);
  // 事件表的 0 当作没填（饮食事件不会是 0 kcal）。
  const fromEvent = number(energy);
  const kcal = fromEvent > 0 ? fromEvent : total?.kcal ?? null;
  if (kcal == null) return hasFoodInNote(note) ? {} : { [energyField]: defaultMealKcal, '热量来源': ['其他估算'] };
  const fields = { [energyField]: kcal, '热量来源': ['豆包估算'], '热量区间下限（kcal）': estimate?.low ?? null, '热量区间上限（kcal）': estimate?.high ?? null };
  for (const [key, field] of [['carb', '整餐碳水录入（g）'], ['prot', '整餐蛋白质录入（g）'], ['fat', '整餐脂肪录入（g）'], ['fiber', '整餐纤维录入（g）']]) {
    if (total?.[key] != null) fields[field] = total[key];
  }
  return fields;
}

// 逐项营养：优先按常吃食物每 100 g × 实际重量；重量未知时，若条目有每份营养且有合法份量则回退按 每份* × 份量，否则全 null（绝不写入 0 营养脏明细）。
export function nutritionOf(item, entry) {
  const weight = number(item.grams);
  const per100 = (field) => number(entry[`每100g${field}`]);
  if (weight != null) {
    const scale = (value) => value == null ? null : value * weight / 100;
    return { kcal: scale(per100('能量（kcal）')), carb: scale(per100('碳水（g）')), fiber: scale(per100('膳食纤维（g）')), prot: scale(per100('蛋白质（g）')), fat: scale(per100('脂肪（g）')) };
  }
  const portion = number(item.份量);
  const perServing = (field) => number(entry[`每份${field}`]);
  const servingKcal = perServing('热量（kcal）');
  const servingCarb = perServing('碳水（g）');
  const servingFiber = perServing('纤维（g）');
  if (portion != null && portion > 0 && (servingKcal != null || servingCarb != null || servingFiber != null)) {
    const scale = (value) => value == null ? null : value * portion;
    return { kcal: scale(servingKcal), carb: scale(servingCarb), fiber: scale(servingFiber), prot: null, fat: null };
  }
  return { kcal: null, carb: null, fiber: null, prot: null, fat: null };
}

// 逐项累加 vs 备注总计：每个营养项各自比较，偏差超过 10% 的按比例缩放到总计（纤维没有总计，跟热量同比例）。
// 有未匹配食物或条目缺热量时不算——它们的营养算不出来，缩放会把这份摊到别的食物上；备注热量是大致估算（estimate.hedged：
// 「约 600 kcal」「550–650 kcal」）时也不算——没列的配料也算在里面。两种情况 scale 全为 1，原因写明。
const tolerance = 0.1;
const nutrients = ['kcal', 'carb', 'prot', 'fat'];
export function calibrateNutrition(resolved, total, estimate = null) {
  if (!total?.kcal) return null;
  const matched = resolved.filter((entry) => entry.entry);
  const sum = (key) => matched.reduce((acc, entry) => acc + (entry.nutrition?.[key] ?? 0), 0);
  const computed = Object.fromEntries(nutrients.map((key) => [key, sum(key)]));
  const hedged = Boolean(estimate?.hedged);
  const complete = !hedged && matched.length && matched.length === resolved.length && computed.kcal > 0;
  const factors = Object.fromEntries(nutrients.map((key) => [key, complete && total[key] > 0 && computed[key] > 0 && Math.abs(computed[key] / total[key] - 1) > tolerance ? total[key] / computed[key] : 1]));
  if (factors.kcal !== 1) factors.fiber = factors.kcal;
  const scaled = nutrients.filter((key) => factors[key] !== 1);
  for (const entry of matched) entry.scale = { kcal: factors.kcal, carb: factors.carb, prot: factors.prot, fat: factors.fat, fiber: factors.fiber ?? 1 };
  return { computed, scaled, factors, calibrated: scaled.length > 0, reason: scaled.length ? '按主人备注总计校准'
    : hedged ? '备注热量是大致估算，明细不按它缩放'
    : matched.length === resolved.length ? '逐项累加与备注总计偏差在 10% 以内，不缩放' : '有未匹配常吃食物，未按总计校准' };
}

// 一餐的备注 → 每个食物的匹配结果、克重与营养。兜底链：精确名 > 别名/包含（matchFood）> 未命中按类别默认值（item.fallback），
// 任何候选都不丢（同一餐里重复提到同一种食物的除外，见 dedupeFoods）；匹配不到的仍列在 unmatched 里，行由调用方决定建不建（withDetailRows 的 fallback 模式建）。
// 重量算不出来的进未解析。
// 备注「甜玉米」「纳豆」没写份量：按常吃食物的一个单位（一段/一盒/条目的一份）估，没有按个计的条目才按一份 100 g。
export function planMealFoods(meal, { catalog }) {
  // 营养词本身（蛋白/脂肪/碳水/纤维/热量/kcal…）不是食物：匹配阶段直接丢弃，不进匹配、不列未匹配，也不拿它挡校准。
  const { items, unparsed, total, estimate, nutritionSource } = parseFoods(meal.note, { lexicon: catalogLexicon(catalog) });
  const foods = items.filter((item) => !isNutritionWord(item.名称));
  const unknown = unparsed.filter((item) => !isNutritionWord(item.名称));
  const resolved = [];
  for (const item of foods) {
    const { row, method, candidates } = matchFood(item.名称, catalog);
    const portion = item.默认份量 && row && isCount(row['每份单位']) && number(row['每份重量（g）']) > 0 ? { ...item, 份量: 1, 单位: row['每份单位'] } : item;
    const grams = item.克重 != null ? { grams: item.克重, basis: '称重' } : resolveGrams(portion, row);
    const basis = item.默认份量 ? `份量按默认值估算，主人未写克数：${grams.basis}` : grams.basis;
    const planned = { ...portion, grams: grams.grams, basis, 依据: basis, entry: row, method, candidates };
    resolved.push({ ...planned, fallback: row ? null : categoryFallback({ ...item, 重量g: grams.grams }), nutrition: row ? nutritionOf(planned, row) : null, scale: null });
  }
  const { kept, dropped } = dedupeFoods(resolved);
  const unmatched = kept.filter((entry) => !entry.entry).map((entry) => entry.名称);
  const calibration = calibrateNutrition(kept, total, estimate);
  return { meal, resolved: kept, unparsed: [...unknown, ...dropped], unmatched, total, estimate, nutritionSource, calibration };
}

// 同一餐里同一种食物只保留一条（2026-12-09 验收：12-03 加餐「热美式咖啡 210g」被目录词表切成「热美式」+「咖啡210g」，两条都匹配到美式咖啡，
// 多出一条按默认份量 100 g 的）。分辨「同一段文字被解析了两次」和「真的写了两次」靠候选词的原文位置（span，见 food-parse）：
// 首尾相接的（热美式|咖啡）是同一段文字切出来的两个候选，合并——留带显式份量的那条，都带或都不带的留先出现的；
// 位置分开、都带份量的是两次进食（「鸡蛋酱 30g 鸡蛋酱 20g」「两个鸡蛋 鸡蛋100g」），两条都留；
// 位置分开但没写份量的那条约是重复提到，不另计：默认份量是估算，重复提到不叠加估算——同组有带份量的以它为准（「咖啡210g 咖啡」），
// 都没写份量的只留先出现的那条（「米饭 米饭 米饭」）。
// 分组按匹配到的常吃食物（没匹配到的按原名，normalizeName 后）：热美式/咖啡 只有匹配之后才是同一种食物。
// 丢掉的记进未解析（原因写明），不进待补条目。返回 { kept, dropped }。
const foodKey = (entry) => normalizeName(entry.entry?.['食物名称'] ?? entry.名称);
// 首尾相接也算重叠：连写切出的词，前一个的终点就是后一个的起点。
const overlaps = (left, right) => Boolean(left.span && right.span && left.span[0] <= right.span[1] && right.span[0] <= left.span[1]);
export function dedupeFoods(resolved) {
  const kept = [];
  const dropped = [];
  const drop = (entry, 原因) => dropped.push({ 名称: entry.名称, 原文: entry.原文, 原因 });
  for (const entry of resolved) {
    const at = kept.findIndex((other) => foodKey(other) === foodKey(entry) && overlaps(other, entry));
    const first = kept[at];
    if (!first) { kept.push(entry); continue; }
    if (first.默认份量 && !entry.默认份量) { drop(first, `与相邻片段「${entry.原文}」重叠，已合并`); kept[at] = entry; }
    else drop(entry, `与相邻片段「${first.原文}」重叠，已合并`);
  }
  const groups = new Map();
  for (const entry of kept) groups.set(foodKey(entry), [...(groups.get(foodKey(entry)) ?? []), entry]);
  const shadowed = [];
  for (const group of groups.values()) {
    const anchor = group.find((entry) => !entry.默认份量) ?? group[0];
    for (const entry of group) if (entry !== anchor && entry.默认份量) shadowed.push([entry, anchor]);
  }
  for (const [entry, anchor] of shadowed) drop(entry, `与「${anchor.原文}」是同一种食物，未写份量，不另计`);
  return { kept: kept.filter((entry) => !shadowed.some(([other]) => other === entry)), dropped };
}

// 明细行：食物与营养都取匹配到的常吃食物（每 100 g × 实际重量，备注有总计且校准过的按缩放系数）；成本按最近购入价 × 重量 / 包装净重，没价留空。
// 带 fallback 的（未收录）按类别默认值：食物写原名字、不挂常吃食物、估算方式记其他估算，备注写明未收录与类别，待补条目后重跑可校正。
export function detailRow(item, meal, entry) {
  const weight = item.grams;
  const nutrition = item.nutrition ?? nutritionOf(item, entry);
  const fallback = item.fallback;
  const factor = (key) => item.scale?.[key] ?? 1;
  const scaled = (value, key) => value == null ? null : Number((value * factor(key)).toFixed(['prot', 'fat'].includes(key) ? 1 : 2));
  const cost = portionCost(
    { price: number(entry['最近购入价（元）']), packageWeight: number(entry['包装净重（g）']), packageCount: number(entry['包装份数']), servingWeight: number(entry['每份重量（g）']), unit: entry['每份单位'] },
    { weight, portion: item.份量, unit: item.单位 },
  );
  // 「一个威化」「一个黑巧」：条目按支/袋计份时，份量单位写条目的单位；按克计的条目（虾仁 5 只）照写原单位。
  const servingUnit = entry['每份单位'];
  const unit = genericUnits.has(item.单位) && isCount(servingUnit) && !genericUnits.has(servingUnit) ? servingUnit : item.单位;
  const calibrated = ['kcal', 'carb', 'prot', 'fat', 'fiber'].some((key) => factor(key) !== 1);
  return compact({
    食物: entry['食物名称'], 所属餐次: [{ id: meal.id }], 常吃食物: entry.record_id ? [{ id: entry.record_id }] : null,
    实际份量: item.份量, 份量单位: unit, '实际重量（g）': weight,
    '热量录入（kcal）': scaled(nutrition.kcal, 'kcal'), '碳水录入（g）': scaled(nutrition.carb, 'carb'),
    '蛋白质录入（g）': scaled(nutrition.prot, 'prot'), '脂肪录入（g）': scaled(nutrition.fat, 'fat'), '纤维录入（g）': scaled(nutrition.fiber, 'fiber'),
    '本次成本（元）': cost, 估算方式: [fallback ? categoryEstimateMethod : /标签|包装/.test(entry['营养资料来源'] ?? '') ? '包装标签' : '其他估算'],
    备注: fallback
      ? `${autoNote}（${meal.slot} ${meal.key}）；原文「${item.原文}」→ 未收录，按${fallback.category}默认值估算；待补条目后重跑可校正`
      : `${autoNote}（${meal.slot} ${meal.key}）；原文「${item.原文}」→ ${entry['食物名称']}，${item.basis}${calibrated ? '；按主人备注总计校准' : ''}`,
  });
}

// 备注写回餐次：原文整段保留，解析不出来的部分、没匹配到条目的食物各单独一行；已有原文就不重复写。
// 本管线写的状态行（未解析 / 未匹配 / 待补条目）每次按当前计划重写、不累积：补了条目重跑后，旧的「待补条目」行随之消失。
// 兜底模式下未收录的已建明细，那一行写「待补条目」；严格模式仍写「不自动新建」。
export function mealNoteText(existing, meal, unparsed, unmatched = [], { fallback = false } = {}) {
  const text = String(existing ?? '').trim();
  const header = `血糖仪事件备注（${meal.slot} ${meal.time}）：${meal.note}`;
  const unknown = unparsed.length ? `未解析（份量未知或量词无法换算）：${unparsed.map((item) => `${item.原文 || item.名称}（${item.原因}）`).join('、')}` : null;
  const missing = !unmatched.length ? null : fallback
    ? `待补条目（未收录，已按类别默认值建明细；补条目后重跑可校正）：${unmatched.join('、')}`
    : `未匹配常吃食物（不自动新建，待补条目后重跑）：${unmatched.join('、')}`;
  const lines = text ? text.split('\n').filter((line) => !/^(?:未解析（份量未知或量词无法换算）|待补条目（|未匹配常吃食物（)/.test(line)) : [];
  if (!text.includes(meal.note)) lines.push(header);
  for (const line of [unknown, missing]) if (line && !lines.includes(line)) lines.push(line);
  return lines.join('\n');
}

// 整个导入的食物计划。meals 是 import-glucose 的餐次计划项：{ id, key, date, slot, time, note, existingNote }。
// details 是这些餐次已有的食物明细；有手工明细的餐次 skip（不建、不改备注），只有自动明细的按「餐次 + 食物 + 重量」键补缺，
// 其中的兜底行按出现顺序记入 adoptable，供 withDetailRows 就地更新。
export function planFoods({ meals, catalog, details = [] }) {
  const plans = meals.filter((meal) => meal.note?.trim() && meal.id).map((meal) => {
    const mine = details.filter((row) => row['所属餐次']?.some((link) => link.id === meal.id));
    const manual = mine.filter((row) => !isAuto(row)).length;
    const plan = planMealFoods(meal, { catalog });
    const auto = mine.filter(isAuto);
    const autoRowsByKey = new Map();
    for (const row of auto) {
      const key = detailKey(row);
      if (!autoRowsByKey.has(key)) autoRowsByKey.set(key, []);
      autoRowsByKey.get(key).push(row);
    }
    return { ...plan, existing: mine.length, skip: manual ? `已有 ${mine.length} 条手工明细` : null, autoKeys: new Set(auto.map(detailKey)),
      autoRows: new Map(auto.map((row) => [detailKey(row), row])), autoRowsByKey,
      adoptable: mine.filter((row) => isFallbackRow(row) && row.record_id) };
  });
  return { plans, details: [], updates: [], notes: [] };
}

// 待补条目：这次导入里没匹配到常吃食物的名字（去重，带推断类别），补条目后重跑可校正。
export function pendingEntries(food) {
  const seen = new Map();
  for (const plan of food.plans) for (const item of plan.resolved) if (item.fallback && !seen.has(item.名称)) seen.set(item.名称, item.fallback.category);
  return [...seen].map(([名称, category]) => ({ 名称, category }));
}
export const pendingText = (pending) => pending.map((item) => `${item.名称}（${item.category}）`).join('、');

// 补全要写的明细与餐次备注；preview（dry-run）时匹配到的条目没有 record_id 也照算，只用来数数和打印。
// fallback 模式下未收录的也建行（按类别默认值，不挂常吃食物）；严格模式（默认）只建匹配到的，未收录的只列名。
// 每项先找上次按兜底建的行（同餐次、同原名）：找到就地更新（updates，只写有变化的字段），不再新建；找不到才按「餐次 + 食物 + 重量」键补缺。
export function withDetailRows(food, { catalog, preview = false, fallback = false } = {}) {
  const details = [];
  const updates = [];
  const notes = [];
  for (const plan of food.plans) {
    if (plan.skip) continue;
    let adoptable = plan.adoptable;
    const remainingAuto = new Map(
      plan.autoRowsByKey
        ? [...plan.autoRowsByKey].map(([key, list]) => [key, [...list]])
        : [...(plan.autoKeys ?? [])].map((key) => [key, [plan.autoRows?.get(key) ?? {}]]),
    );
    const createdCounts = new Map();
    for (const item of plan.resolved) {
      const entry = item.entry;
      const estimate = entry ? null : item.fallback;
      if (!entry && (!fallback || !estimate)) continue;
      if (entry && number(item.grams) == null) {
        const nutrition = item.nutrition ?? nutritionOf(item, entry);
        if (Object.values(nutrition).every((value) => value == null)) continue;
      }
      const row = entry ? detailRow(item, plan.meal, entry)
        : detailRow({ ...item, 份量: estimate.份量, 单位: estimate.单位, grams: estimate.grams, nutrition: estimate.nutrition }, plan.meal, { 食物名称: item.名称 });
      // 上次按兜底建的行就地更新：补了条目的改成条目的营养、成本、估算方式与备注；仍是兜底但估算变了的也改这一行。字段没变就不写。
      // 同名兜底行可能不止一条（同一餐写了两遍、重量不同）：优先认领重量相同的那条，没有就取第一条；认领过的不再给后面同名项用。
      // 认领按原名；词表变了之后同一段文字可能解析成别的名字，再按这次匹配到的条目名认一次。
      const name = normalizeName(item.名称);
      const entryName = entry ? normalizeName(entry['食物名称']) : null;
      const candidates = adoptable.filter((stale) => normalizeName(stale['食物']) === name || normalizeName(stale['食物']) === entryName);
      const stale = candidates.find((candidate) => sameValue(candidate['实际重量（g）'], row['实际重量（g）'])) ?? candidates[0];
      if (stale) {
        adoptable = adoptable.filter((other) => other !== stale);
        const staleQueue = remainingAuto.get(detailKey(stale));
        if (staleQueue) {
          const index = staleQueue.indexOf(stale);
          if (index >= 0) staleQueue.splice(index, 1);
        }
        if (entry && !preview && !entry.record_id) continue;
        const fields = changedFields(stale, row);
        if (fields) updates.push({ id: stale.record_id, meal: plan.meal, fields });
        continue;
      }
      if (entry && !preview && !entry.record_id) continue;
      const key = detailKey(row);
      const queue = remainingAuto.get(key);
      if (queue?.length) {
        const staleRow = queue.shift();
        // 旧自动明细没有本次新增的字段（如早期导入缺蛋白质/脂肪录入、条目补齐纤维后旧行为空）时，只补空字段，不改已有快照。
        if (staleRow?.record_id) {
          const missing = {};
          for (const field of detailFields) {
            if (field === '所属餐次' || !(field in row) || row[field] == null) continue;
            const current = staleRow[field];
            if (current == null || current === '') missing[field] = row[field];
          }
          if (Object.keys(missing).length) updates.push({ id: staleRow.record_id, meal: plan.meal, fields: missing });
        }
        continue;
      }
      const occurrence = (createdCounts.get(key) ?? 0) + 1;
      createdCounts.set(key, occurrence);
      details.push({ key: occurrence === 1 ? `${plan.meal.id}|${key}` : `${plan.meal.id}|${key}#${occurrence}`, meal: plan.meal, fields: row });
    }
    const note = mealNoteText(plan.meal.existingNote, plan.meal, plan.unparsed, plan.unmatched, { fallback });
    if (note !== String(plan.meal.existingNote ?? '').trim()) notes.push({ meal: plan.meal, fields: { [noteField]: note } });
  }
  return { ...food, details, updates, notes, fallback };
}

// 价格补全计划：只查需要北京价的条目（没价、或现有行情来自外地），主人购入价与已有北京价的条目不动。
export async function planPrices(entries, { priceRows, price = true, fetchImpl, date } = {}) {
  const result = [];
  const seen = new Set();
  let cachedLatestDate = date;
  let fetchedLatestDate = date !== undefined;
  for (const entry of entries) {
    const id = entry.record_id ?? entry['食物名称'];
    if (!entry || seen.has(id)) continue;
    seen.add(id);
    const channel = priceChannel(entry);
    const base = { entry, channel };
    const price0 = number(entry['最近购入价（元）']);
    if (!price) { result.push({ ...base, status: '--no-price 跳过' }); continue; }
    if (!needsBeijingPrice(entry, priceRows)) { result.push({ ...base, status: price0 == null ? '已有北京价，不重复查' : '主人购入价或已有北京价，保留', kept: price0 }); continue; }
    if (!channel) { result.push({ ...base, status: '无查价渠道（自制/熟食/饮品），留空' }); continue; }
    let quote;
    if (channel === 'xinfadi') {
      if (!fetchedLatestDate) {
        cachedLatestDate = await xinfadiLatestDate(fetchImpl);
        fetchedLatestDate = true;
      }
      quote = await xinfadiQuote(entry, { fetchImpl, date: cachedLatestDate });
    } else {
      quote = douyinQuote(entry);
    }
    if (quote.avg == null) { result.push({ ...base, quote, status: `查不到：${quote.reason}` }); continue; }
    const fields = priceRecordFields(entry, quote);
    if (hasPriceRecord(priceRows, fields)) { result.push({ ...base, quote, fields, status: '价格记录已有同一行，不重复' }); continue; }
    result.push({ ...base, quote, fields, catalog: catalogPriceFields(quote), status: '写入' });
  }
  return result;
}

// 这次导入涉及的常吃食物条目：每餐匹配到的（匹配不到的没有条目，不在内）。
export const touchedEntries = (food) => [...new Map(food.plans.flatMap((plan) => plan.resolved.map((item) => item.entry)).filter(Boolean).map((row) => [row.record_id ?? row['食物名称'], row])).values()];

export async function readFoodContext(mealIds) {
  const catalog = await records('常吃食物', null, catalogFields);
  const priceRows = await records('价格记录', null, priceFields);
  const details = mealIds.length ? await records('食物明细', [['所属餐次', 'intersects', mealIds.map((id) => ({ id }))]], detailFields) : [];
  return { catalog, priceRows, details };
}

// 执行：重新读一遍目录与明细 → 先补齐北京价格并合并到内存目录 → 再构建明细（首次导入即有成本）→ 就地校正兜底行 → 写明细 → 回写餐次备注。
export async function applyFoods({ meals }, { price = true, fetchImpl, log = () => {} } = {}) {
  const fresh = await readFoodContext(meals.map((meal) => meal.id).filter(Boolean));
  const notesNow = new Map((await recordsByIds('餐次记录', meals.map((meal) => meal.id).filter(Boolean), [noteField])).map((row) => [row.record_id, row[noteField]]));
  const food = planFoods({ meals: meals.map((meal) => ({ ...meal, existingNote: notesNow.get(meal.id) })), catalog: fresh.catalog, details: fresh.details });
  const pending = pendingEntries(food);
  log(`待补条目（未收录，按类别默认值建明细）：${pending.length ? pendingText(pending) : '无'}`);
  const prices = await planPrices(touchedEntries(food), { priceRows: fresh.priceRows, price, fetchImpl });
  const priceRows = prices.filter((item) => item.status === '写入').map((item) => item.fields);
  if (priceRows.length) await createRecords('价格记录', priceRows.map(compact));
  const catalogUpdates = Object.fromEntries(prices.filter((item) => item.status === '写入' && item.catalog && item.entry.record_id).map((item) => [item.entry.record_id, item.catalog]));
  if (Object.keys(catalogUpdates).length) await updateRecords('常吃食物', catalogUpdates);
  for (const item of prices) {
    if (item.status === '写入' && item.catalog) Object.assign(item.entry, item.catalog);
  }
  const planned = withDetailRows(food, { catalog: fresh.catalog, fallback: true });
  const { details, updates } = planned;
  if (updates.length) await updateRecords('食物明细', Object.fromEntries(updates.map((item) => [item.id, item.fields])));
  const detailIds = details.length ? await createRecords('食物明细', details.map((item) => item.fields)) : [];
  details.forEach((item, index) => { item.id = detailIds[index]; });
  const noteUpdates = Object.fromEntries(planned.notes.map((item) => [item.meal.id, item.fields]));
  if (Object.keys(noteUpdates).length) await updateRecords('餐次记录', noteUpdates);
  return { ...planned, prices };
}

const foodText = (item) => `${item.名称} ${item.份量} ${item.单位} ≈ ${item.grams} g`;
const totalText = (total) => [total.kcal != null && `${total.kcal} kcal`, total.prot != null && `蛋白 ${total.prot} g`, total.carb != null && `碳水 ${total.carb} g`, total.fat != null && `脂肪 ${total.fat} g`, total.fiber != null && `纤维 ${total.fiber} g`, total.sodium != null && `钠 ${total.sodium} mg`, total.sugar != null && `糖 ${total.sugar} g`, total.calcium != null && `钙 ${total.calcium} mg`].filter(Boolean).join(' / ');
export function describeFoodPlan(food, prices) {
  const lines = ['食物明细（事件备注自动解析）：'];
  for (const plan of food.plans) {
    const meal = plan.meal;
    lines.push(`  ${meal.key} ${meal.slot}：${plan.skip ? `${plan.skip}，不重复建` : `新建 ${food.details.filter((item) => item.meal === meal).length} 条明细${food.updates?.some((item) => item.meal === meal) ? `、就地更新 ${food.updates.filter((item) => item.meal === meal).length} 条兜底明细` : ''}`}`);
    for (const item of plan.resolved) {
      // 兜底模式按要建行的份量与克重显示；严格模式显示解析层的。
      const estimate = food.fallback && item.fallback ? item.fallback : null;
      const shown = estimate ? { ...item, 份量: estimate.份量, 单位: estimate.单位, grams: estimate.grams } : item;
      lines.push(`    ${foodText(shown)} → ${item.entry ? item.entry['食物名称'] : `无条目（${item.名称}）`}（${item.method ?? (estimate ? `未匹配，按${estimate.category}默认值` : '未匹配')}${item.candidates.length ? `，歧义：${item.candidates.join('、')}` : ''}）`);
    }
    if (plan.total) {
      const { low, high, hedged } = plan.estimate;
      lines.push(plan.total.kcal == null ? `    备注营养单项：${totalText(plan.total)}（没有热量值，不作为总计）`
        : hedged
        ? `    备注估算：${totalText(plan.total)}${low != null ? `（区间 ${low}–${high}）` : ''}（大致估算，写整餐热量录入，明细不按它缩放）`
        : `    备注总计：${totalText(plan.total)}（以此为准；${plan.calibration?.reason ?? '未校准'}${plan.calibration?.calibrated ? `，缩放 ${plan.calibration.scaled.join('/')}` : ''}）`);
    }
    if (plan.unmatched.length) lines.push(food.fallback ? `    待补条目（已按类别默认值建明细）：${plan.unmatched.join('、')}` : `    未匹配常吃食物（不自动新建）：${plan.unmatched.join('、')}`);
    if (plan.unparsed.length) lines.push(`    未解析：${plan.unparsed.map((item) => `${item.原文 || item.名称}（${item.原因}）`).join('、')}`);
  }
  // 待补条目：导入结束时打印——没收录的食物名与推断类别，补条目后重跑可校正。
  const pending = pendingEntries(food);
  if (pending.length) lines.push(`待补条目（${food.fallback ? '未收录，已按类别默认值建明细，补条目后重跑可校正' : '未收录，未建明细，补条目后重跑'}）：${pendingText(pending)}`);
  if (food.notes.length) lines.push(`餐次备注：补写 ${food.notes.length} 餐（原文 + 未解析/未匹配清单）`);
  lines.push('价格补全（生鲜→北京新发地官网，包装食品→抖音商城；查不到留空）：');
  for (const item of prices) {
    const name = item.entry['食物名称'];
    const before = number(item.entry['最近购入价（元）']);
    if (item.status !== '写入') { lines.push(`  ${name}（${item.channel === 'xinfadi' ? '新发地' : item.channel === 'douyin' ? '抖音' : '无渠道'}）：${item.status}${item.kept != null ? ` ${item.kept}` : ''}`); continue; }
    const { quote } = item;
    const detail = quote.item ? `${quote.item.unit} ${quote.item.price} 元` : `${quote.prodName}（${quote.spec}）最低 ${quote.low} / 平均 ${quote.avg} / 最高 ${quote.high} 元/斤`;
    lines.push(`  ${name}：${item.channel === 'xinfadi' ? '新发地' : '抖音'} ${quote.date} ${detail} → ${item.fields['单价（元/500g）']} 元/500g；最近购入价 ${before == null ? '空' : before} → ${item.catalog['最近购入价（元）']}`);
  }
  return lines.join('\n');
}
