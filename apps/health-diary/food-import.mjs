// 餐次备注 → 食物明细 → 价格补全。import-glucose.mjs 写完餐次记录后对带「事件备注」的餐次调用：
// 解析（food-parse）→ 匹配常吃食物、匹配不到就新建 → 写食物明细 → 补北京价格（food-prices）。
// 幂等：餐次已有手工明细就整餐跳过（不改备注）；只有本管线自动建的明细时按「餐次 + 食物 + 重量」键补缺。
import { createRecords, records, recordsByIds, updateRecords } from './feishu.mjs';
import { genericUnits, matchFood, newEntryFields, normalizeName, parseFoods, resolveGrams } from './food-parse.mjs';
import { catalogPriceFields, douyinQuote, hasPriceRecord, needsBeijingPrice, priceChannel, priceRecordFields, xinfadiQuote } from './food-prices.mjs';
import { portionCost } from './public/pricing.mjs';

export const autoNote = '自动解析：血糖仪事件备注';
export const catalogFields = ['食物名称', '别名', '品牌或规格', '每份单位', '每份重量（g）', '每份热量（kcal）', '每份碳水（g）', '每份纤维（g）', '营养资料来源', '来源和备注',
  '最近购入价（元）', '包装份数', '包装净重（g）', '每100g能量（kcal）', '每100g蛋白质（g）', '每100g脂肪（g）', '每100g碳水（g）', '每100g膳食纤维（g）', '每100g钠（mg）'];
export const priceFields = ['食物名称', '常吃食物', '记录日期', '单价（元/500g）', '原价（元/公斤）', '来源', '市场或渠道', '备注'];
export const detailFields = ['食物', '所属餐次', '常吃食物', '实际份量', '份量单位', '实际重量（g）', '热量录入（kcal）', '碳水录入（g）', '纤维录入（g）', '本次成本（元）', '估算方式', '备注'];
const noteField = '豆包原文或备注';

const compact = (row) => Object.fromEntries(Object.entries(row).filter(([, value]) => value != null));
const number = (value) => typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' && value.trim() && Number.isFinite(Number(value)) ? Number(value) : null;
const detailKey = (row) => `${row['食物']}|${row['实际重量（g）']}`;
const isAuto = (row) => String(row['备注'] ?? '').startsWith(autoNote);

// 一餐的备注 → 每个食物的匹配结果与克重；匹配不到的标出要新建的条目名。重量算不出来的进未解析。
export function planMealFoods(meal, { catalog }) {
  const { items, unparsed } = parseFoods(meal.note);
  const resolved = [];
  for (const item of items) {
    const { row, method, candidates } = matchFood(item.名称, catalog);
    const entry = { ...item, ...resolveGrams(item, row), entry: row, method, candidates, newName: row ? null : newEntryFields(item.名称, { date: meal.date })['食物名称'] };
    // parseFoods 已把重量算不出来的放进 unparsed，这里只留能建明细的。
    if (entry.grams != null) resolved.push(entry);
  }
  return { meal, resolved, unparsed };
}

export function newEntryNames(plans) {
  const names = new Map();
  for (const plan of plans) {
    if (plan.skip) continue;
    for (const item of plan.resolved.filter((entry) => !entry.entry)) {
      const fields = newEntryFields(item.名称, { date: plan.meal.date });
      if (!names.has(normalizeName(fields['食物名称']))) names.set(normalizeName(fields['食物名称']), fields);
    }
  }
  return [...names.values()];
}

// 明细行：食物与营养都取匹配到的常吃食物（每 100 g × 实际重量）；成本按最近购入价 × 重量 / 包装净重，没价留空。
export function detailRow(item, meal, entry) {
  const weight = item.grams;
  const per100 = (field) => number(entry[`每100g${field}`]);
  const scale = (value) => value == null ? null : Number((value * weight / 100).toFixed(2));
  const cost = portionCost(
    { price: number(entry['最近购入价（元）']), packageWeight: number(entry['包装净重（g）']), packageCount: number(entry['包装份数']), servingWeight: number(entry['每份重量（g）']), unit: entry['每份单位'] },
    { weight, portion: item.份量, unit: item.单位 },
  );
  // 「一个威化」「一个黑巧」：条目按支/袋计份时，份量单位写条目的单位。
  const unit = genericUnits.has(item.单位) && entry['每份单位'] && !genericUnits.has(entry['每份单位']) ? entry['每份单位'] : item.单位;
  return compact({
    食物: entry['食物名称'], 所属餐次: [{ id: meal.id }], 常吃食物: [{ id: entry.record_id }],
    实际份量: item.份量, 份量单位: unit, '实际重量（g）': weight,
    '热量录入（kcal）': scale(per100('能量（kcal）')), '碳水录入（g）': scale(per100('碳水（g）')), '纤维录入（g）': scale(per100('膳食纤维（g）')),
    '本次成本（元）': cost, 估算方式: [/标签|包装/.test(entry['营养资料来源'] ?? '') ? '包装标签' : '其他估算'],
    备注: `${autoNote}（${meal.slot} ${meal.key}）；原文「${item.原文}」→ ${entry['食物名称']}，${item.basis}`,
  });
}

// 备注写回餐次：原文整段保留，解析不出来的部分单独一行；已有原文就不重复写，只补未解析行。
export function mealNoteText(existing, meal, unparsed) {
  const text = String(existing ?? '').trim();
  const header = `血糖仪事件备注（${meal.slot} ${meal.time}）：${meal.note}`;
  const unknown = unparsed.length ? `未解析（份量未知或量词无法换算）：${unparsed.map((item) => `${item.原文 || item.名称}（${item.原因}）`).join('、')}` : null;
  const lines = text ? text.split('\n') : [];
  if (!text.includes(meal.note)) lines.push(header);
  if (unknown && !lines.includes(unknown)) lines.push(unknown);
  return lines.join('\n');
}

// 整个导入的食物计划。meals 是 import-glucose 的餐次计划项：{ id, key, date, slot, time, note, existingNote }。
// details 是这些餐次已有的食物明细；有手工明细的餐次 skip（不建、不改备注），只有自动明细的按「餐次 + 食物 + 重量」键补缺。
export function planFoods({ meals, catalog, details = [] }) {
  const plans = meals.filter((meal) => meal.note?.trim() && meal.id).map((meal) => {
    const mine = details.filter((row) => row['所属餐次']?.some((link) => link.id === meal.id));
    const manual = mine.filter((row) => !isAuto(row)).length;
    const plan = planMealFoods(meal, { catalog });
    return { ...plan, existing: mine.length, skip: manual ? `已有 ${mine.length} 条手工明细` : null, autoKeys: new Set(mine.filter(isAuto).map(detailKey)) };
  });
  return { plans, newEntries: newEntryNames(plans), details: [], notes: [] };
}

// 新建常吃食物之后补全要写的明细与餐次备注（catalog 含新建的行）；preview 时新条目还没有 record_id，只用来数数和打印。
export function withDetailRows(food, { catalog, preview = false }) {
  const details = [];
  const notes = [];
  for (const plan of food.plans) {
    if (plan.skip) continue;
    for (const item of plan.resolved) {
      const entry = item.entry ?? catalog.find((row) => normalizeName(row['食物名称']) === normalizeName(item.newName));
      if (!entry || (!preview && !entry.record_id)) continue;
      const row = detailRow(item, plan.meal, entry);
      const key = `${plan.meal.id}|${detailKey(row)}`;
      if (plan.autoKeys.has(detailKey(row)) || details.some((other) => other.key === key)) continue;
      details.push({ key, meal: plan.meal, fields: row });
    }
    const note = mealNoteText(plan.meal.existingNote, plan.meal, plan.unparsed);
    if (note !== String(plan.meal.existingNote ?? '').trim()) notes.push({ meal: plan.meal, fields: { [noteField]: note } });
  }
  return { ...food, details, notes };
}

// 价格补全计划：只查需要北京价的条目（没价、或现有行情来自外地），主人购入价与已有北京价的条目不动。
export async function planPrices(entries, { priceRows, price = true, fetchImpl, date } = {}) {
  const result = [];
  const seen = new Set();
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
    const quote = channel === 'xinfadi' ? await xinfadiQuote(entry, { fetchImpl, date }) : douyinQuote(entry);
    if (quote.avg == null) { result.push({ ...base, quote, status: `查不到：${quote.reason}` }); continue; }
    const fields = priceRecordFields(entry, quote);
    if (hasPriceRecord(priceRows, fields)) { result.push({ ...base, quote, fields, status: '价格记录已有同一行，不重复' }); continue; }
    result.push({ ...base, quote, fields, catalog: catalogPriceFields(quote), status: '写入' });
  }
  return result;
}

// 这次导入涉及的常吃食物条目：每餐匹配到的 + 要新建的（新建的还没有 record_id）。
export const touchedEntries = (food) => [...new Map(food.plans.flatMap((plan) => plan.resolved.map((item) => item.entry)).concat(food.newEntries).filter(Boolean).map((row) => [row.record_id ?? row['食物名称'], row])).values()];

export async function readFoodContext(mealIds) {
  const catalog = await records('常吃食物', null, catalogFields);
  const priceRows = await records('价格记录', null, priceFields);
  const details = mealIds.length ? await records('食物明细', [['所属餐次', 'intersects', mealIds]], detailFields) : [];
  return { catalog, priceRows, details };
}

// 执行：重新读一遍目录与明细 → 新建常吃食物 → 写明细 → 回写餐次备注 → 写价格记录与最近购入价。写前重算，中断重跑不会重复建。
export async function applyFoods({ meals }, { price = true, fetchImpl, log = () => {} } = {}) {
  const fresh = await readFoodContext(meals.map((meal) => meal.id).filter(Boolean));
  const notesNow = new Map((await recordsByIds('餐次记录', meals.map((meal) => meal.id).filter(Boolean), [noteField])).map((row) => [row.record_id, row[noteField]]));
  const food = planFoods({ meals: meals.map((meal) => ({ ...meal, existingNote: notesNow.get(meal.id) })), catalog: fresh.catalog, details: fresh.details });
  const existingNames = new Set(fresh.catalog.map((row) => normalizeName(row['食物名称'])));
  const rows = food.newEntries.filter((fields) => !existingNames.has(normalizeName(fields['食物名称'])));
  const ids = rows.length ? await createRecords('常吃食物', rows.map(compact)) : [];
  const created = rows.map((fields, index) => ({ ...fields, record_id: ids[index] }));
  log(`常吃食物：新建 ${created.length} 条${created.length ? `（${created.map((row) => row['食物名称']).join('、')}）` : ''}`);
  const planned = withDetailRows(food, { catalog: [...fresh.catalog, ...created] });
  const details = planned.details;
  const detailIds = details.length ? await createRecords('食物明细', details.map((item) => item.fields)) : [];
  details.forEach((item, index) => { item.id = detailIds[index]; });
  const noteUpdates = Object.fromEntries(planned.notes.map((item) => [item.meal.id, item.fields]));
  if (Object.keys(noteUpdates).length) await updateRecords('餐次记录', noteUpdates);
  const prices = await planPrices(touchedEntries({ ...food, newEntries: created }), { priceRows: fresh.priceRows, price, fetchImpl });
  const priceRows = prices.filter((item) => item.status === '写入').map((item) => item.fields);
  if (priceRows.length) await createRecords('价格记录', priceRows.map(compact));
  const catalogUpdates = Object.fromEntries(prices.filter((item) => item.status === '写入' && item.catalog && item.entry.record_id).map((item) => [item.entry.record_id, item.catalog]));
  if (Object.keys(catalogUpdates).length) await updateRecords('常吃食物', catalogUpdates);
  return { ...planned, created, prices };
}

const foodText = (item) => `${item.名称} ${item.份量} ${item.单位} ≈ ${item.grams} g`;
export function describeFoodPlan(food, prices) {
  const lines = ['食物明细（事件备注自动解析）：'];
  for (const plan of food.plans) {
    const meal = plan.meal;
    lines.push(`  ${meal.key} ${meal.slot}：${plan.skip ? `${plan.skip}，不重复建` : `新建 ${food.details.filter((item) => item.meal === meal).length} 条明细`}`);
    for (const item of plan.resolved) {
      lines.push(`    ${foodText(item)} → ${item.entry ? item.entry['食物名称'] : plan.skip ? `无条目（${item.newName}，本餐不动）` : `新建常吃食物「${item.newName}」`}（${item.method ?? '未匹配'}${item.candidates.length ? `，歧义：${item.candidates.join('、')}` : ''}）`);
    }
    if (plan.unparsed.length) lines.push(`    未解析：${plan.unparsed.map((item) => `${item.原文 || item.名称}（${item.原因}）`).join('、')}`);
  }
  if (food.newEntries.length) lines.push(`常吃食物：新建 ${food.newEntries.length} 条（${food.newEntries.map((row) => row['食物名称']).join('、')}）`);
  if (food.notes.length) lines.push(`餐次备注：补写 ${food.notes.length} 餐（原文 + 未解析清单）`);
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
