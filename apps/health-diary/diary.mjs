import { createHash } from 'node:crypto';
import { createRecords, records, updateRecord, workbook } from './feishu.mjs';
import { glucoseStats, mergedSamples } from './glucose.mjs';
import { portionCost, servingsUsed } from './public/pricing.mjs';

export const mealTypes = ['早餐', '午餐', '晚餐', '加餐'];
export const purchaseCategories = ['食材', '主食', '零食', '饮料', '药品', '其他'];
const slots = ['凌晨', '早餐前', '早餐后2h', '午餐前', '午餐后2h', '晚餐前', '晚餐后2h', '睡前'];
const sampleFields = ['餐前血糖', '餐后1h', '餐后2h', '餐后3h', '餐后4h'];
const num = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
};
const stamp = (value) => value ? Date.parse(value) || null : null;
const dateOf = (value) => value?.slice(0, 10);
const withTime = (date, time) => stamp(`${date}T${time}:00+08:00`);
const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', dateStyle: 'short' });
export const dayOf = (value) => localDate.format(value);
const noteKey = '网页录入编号';
const withoutKey = (note) => String(note ?? '').replace(/(?:^|\n)网页录入编号：[a-f\d-]+(?:\/\d+)?(?=\n|$)/gi, '').trim();
const catalogKey = '网页食品编号';
const catalogKeyPattern = /(?:^|\n)网页食品编号：[a-f\d-]+(?=\n|$)/gi;
const requestIdPattern = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const recordIdPattern = /^rec[a-z0-9]+$/i;

export function validDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const instant = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(+instant) && instant.toISOString().slice(0, 10) === date;
}

function dateKey(value) {
  return value instanceof Date ? dayOf(value) : dateOf(value);
}

function dayView(record) {
  return {
    date: dateKey(record['日期']) || record['日记'],
    complete: record['饮食已记完整'] === true,
    energy: num(record['全天摄入（kcal）']),
    expenditure: num(record['全天总消耗（kcal）']), deficit: num(record['热量缺口（kcal）']),
    weightKg: num(record['体重（kg）']), weighedAt: stamp(record['称重时间']),
    glucose: {
      mean: num(record['血糖均值（mmol/L）']), min: num(record['血糖最低（mmol/L）']),
      max: num(record['血糖最高（mmol/L）']), count: num(record['血糖监测点数']), until: stamp(record['血糖统计截至']),
      tir: num(record['血糖目标范围内比例（%）']), tar: num(record['TAR（%）']), tbr: num(record['TBR（%）']),
      swing: num(record['最大波动（mmol/L）']), sd: num(record['标准差（mmol/L）']), cv: num(record['变异系数（%）']),
      minAt: stamp(record['血糖最低时间']), maxAt: stamp(record['血糖最高时间']),
    },
    slots: slots.map((key) => ({ label: key.replace('后2h', '后 2 小时'), value: num(record[key]) })),
    activity: {
      minutes: num(record['活动时长（分钟）']), steps: num(record['步数']),
      energy: num(record['活动热量（kcal）']), note: record['运动明细'] || '',
      afterGlucose: num(record['运动后血糖（mmol/L）']), afterAt: stamp(record['运动后血糖时间']),
    },
  };
}

// 有采样点就整体改用采样点统计（均值、极值及时刻、点数、TIR/TAR/TBR、波动、标准差、变异系数），统计截至时间仍用 APP 汇总。
export function withGlucoseStats(day, samples) {
  const stats = glucoseStats(samples);
  if (!stats || !day.glucose) return day;
  const { mean, min, max, minAt, maxAt, count, tir, tar, tbr, swing, sd, cv } = stats;
  return { ...day, glucose: { ...day.glucose, mean, min, max, minAt, maxAt, count, tir, tar, tbr, swing, sd, cv } };
}

function foodView(rec) {
  return {
    id: rec.record_id, name: rec['食物'], portion: num(rec['实际份量']), unit: rec['份量单位'],
    weight: num(rec['实际重量（g）']), energy: num(rec['热量（kcal）']), carbs: num(rec['碳水（g）']),
    fiber: num(rec['纤维（g）']), cost: num(rec['本次成本（元）']), note: withoutKey(rec['备注']),
  };
}

function catalogView(record) {
  return {
    id: record.record_id, name: record['食物名称'], brand: record['品牌或规格'] || '',    unit: record['每份单位'] || '份', servingWeight: num(record['每份重量（g）']),
    energy: num(record['每份热量（kcal）']), carbs: num(record['每份碳水（g）']), fiber: num(record['每份纤维（g）']),
    price: num(record['最近购入价（元）']), packageCount: num(record['包装份数']), packageWeight: num(record['包装净重（g）']),
    nutrition: {
      ingredients: record['配料表'] || '', source: record['营养资料来源'] || '',
      per100: {
        energy: num(record['每100g能量（kcal）']), protein: num(record['每100g蛋白质（g）']),
        fat: num(record['每100g脂肪（g）']), carbs: num(record['每100g碳水（g）']),
        fiber: num(record['每100g膳食纤维（g）']), sodium: num(record['每100g钠（mg）']),
      },
    },
    note: String(record['来源和备注'] ?? '').replace(catalogKeyPattern, '').trim(),
  };
}

function purchaseView(record) {
  return {
    id: record.record_id, date: dateOf(record['日期']), item: record['物品'] || '',
    category: record['分类']?.[0] ?? '', amount: num(record['金额（元）']),
    quantity: record['数量'] || '', note: withoutKey(record['备注']), source: record['录入来源'] || '',
  };
}

function mealView(record, date, foods) {
  const ate = stamp(record['进食时间']);
  const next = stamp(record['下次进食时间']);
  const detail = record['血糖采样详情'] || '';
  let lastTime = ate;
  const samples = sampleFields.map((field, index) => {
    const pattern = index === 0 ? /餐前(?:[（(\s]*)?(\d{2}:\d{2})/ : new RegExp(`(?:餐后\\s*)?${index}\\s*(?:h|小时)[（(\\s]*(\\d{2}:\\d{2})`);
    const time = detail.match(pattern)?.[1];
    let at = index === 2 ? stamp(record['2h采样时间']) : null;
    if (at === null && time && ate != null) {
      at = withTime(date, time);
      // 跨午夜时，选择离该餐目标采样时刻最近的同名时钟读数。
      const target = ate + index * 3600000;
      if (target - at > 43200000) at += 86400000;
      if (at - target > 43200000) at -= 86400000;
    }
    if (at != null) lastTime = at;
    return {
      label: index === 0 ? '餐前' : `${index} 小时`, at, value: num(record[field]),
      crossed: new RegExp(`(?:^|[^0-9])${index}h`).test(record['跨餐时点'] || '') || (next != null && at != null && at >= next),
    };
  });
  const peak = detail.match(/最高(?:血糖)?\s*([\d.]+)\s*[（(](\d{2}:\d{2})[）)]/);
  let extra = null;
  if (peak && ate != null) {
    let at = withTime(date, peak[2]);
    if (at < ate - 43200000) at += 86400000;
    if (at >= (samples[0].at ?? ate - 300000) && at <= Math.max(ate + 4 * 3600000, lastTime ?? ate)) {
      extra = { label: '原文最高值', at, value: num(peak[1]), crossed: next != null && at >= next };
    }
  }
  return {
    id: record.record_id, date, ate, next, name: record['餐次名称'], type: record['餐次']?.[0], foods,
    energy: num(record['热量（kcal）']), carbs: num(record['碳水（g）']), change2h: num(record['2h变化']),
    samples, extra, detail, note: withoutKey(record['豆包原文或备注']),
  };
}

export async function readDiary(previousWorkbooks = {}) {
  // 逐表顺序读取：lark-cli 在 feishu.mjs 里全局串行（TPM 签名不能并发），这里不再 Promise.all。
  const dayRows = await records('每日总览');
  const mealRows = await records('餐次记录');
  const foodRows = await records('食物明细');
  const catalog = await records('常吃食物');
  const purchaseRows = await records('购物记录');
  const dates = new Map();
  const days = dayRows.map((row) => {
    const day = dayView(row);
    dates.set(row.record_id, day.date);
    return day;
  });
  const foods = new Map();
  for (const row of foodRows) {
    for (const { id } of row['所属餐次'] ?? []) {
      if (!foods.has(id)) foods.set(id, []);
      foods.get(id).push(foodView(row));
    }
  }
  const meals = mealRows.filter((row) => row['记录类型']?.includes('实际')).map((row) => {
    const date = dates.get(row['所属日记']?.[0]?.id) || dateOf(row['进食时间']);
    return mealView(row, date, foods.get(row.record_id) ?? []);
  }).filter((meal) => validDate(meal.date));
  const { workbooks, warnings } = await readWorkbooks(dayRows, previousWorkbooks);
  const purchases = purchaseRows.filter((row) => row['物品']).map(purchaseView).filter((purchase) => validDate(purchase.date));
  return { days: days.filter((day) => validDate(day.date)), meals, catalog: catalog.filter((row) => row['食物名称']).map(catalogView), purchases, workbooks, warnings };
}

export function addCrossMealFlags(source) {
  const meals = source.map((meal) => ({
    ...meal, samples: meal.samples.map((point) => ({ ...point })), extra: meal.extra && { ...meal.extra },
  })).sort((left, right) => (left.ate ?? Infinity) - (right.ate ?? Infinity));
  // 对从网页补记的后续进食也标出跨餐采样，无需覆盖飞书原始记录。
  let laterTime = null;
  let groupTime = null;
  for (let index = meals.length - 1; index >= 0; index -= 1) {
    const meal = meals[index];
    if (meal.ate == null) continue;
    if (meal.ate !== groupTime) {
      laterTime = groupTime;
      groupTime = meal.ate;
    }
    if (laterTime == null || (meal.next != null && meal.next <= laterTime)) continue;
    meal.next = laterTime;
    for (const point of [...meal.samples, meal.extra].filter(Boolean)) {
      if (point.at != null && point.at >= laterTime) point.crossed = true;
    }
    if (meal.samples[2].crossed) meal.change2h = null;
  }
  return meals;
}

function noteExercises(day) {
  const text = day.activity.note;
  if (!text) return [];
  const matches = text.matchAll(/(\d{2}:\d{2})\s*[–—−~～-]\s*(\d{2}:\d{2})(?:[（(]([^）)]+)[）)])?/g);
  return [...matches].flatMap((match) => {
    const prefix = text.slice(0, match.index).split(/[：:；。、，）)\n]/).at(-1).trim();
    const start = withTime(day.date, match[1]);
    let end = withTime(day.date, match[2]);
    if (end < start) end += 86400000;
    if (start == null || end == null || end <= start) return [];
    return [{ start, end, name: prefix || '运动', energy: num(match[3]?.match(/([\d.]+)\s*kcal/i)?.[1]), source: '活动记录' }];
  });
}

// 同一份 xlsx 每次上传都会得到新的 file_token（mao-glucose-2026-11-24.xlsx 传了 16 次），所以按 name+size 去重；
// 键仍用 sha256，中文和特殊字符不进缓存键。
export const attachmentKey = (file) => createHash('sha256').update(JSON.stringify([file.name, file.size])).digest('hex');
export function collectAttachments(days) {
  const attachments = new Map();
  for (const day of days) {
    for (const file of day['血糖 Excel'] ?? []) {
      if (!/\.xlsx$/i.test(file.name) || !file.file_token) continue;
      attachments.set(attachmentKey(file), { row: day.record_id, name: file.name, token: file.file_token });
    }
  }
  return attachments;
}

async function readWorkbooks(days, previous) {
  const attachments = collectAttachments(days);
  const workbooks = {};
  const warnings = [];
  for (const [key, file] of attachments) {
    try {
      workbooks[key] = previous[key] ?? await readWorkbook(file);
    } catch (error) {
      warnings.push(`${file.name}：${error.message}`);
    }
  }
  return { workbooks, warnings };
}

async function readWorkbook(file) {
  const source = await workbook(file.row, file.token);
  const byDate = {};
  for (const sample of source.samples) (byDate[dayOf(sample[0])] ??= []).push(sample);
  return { byDate, exercises: source.exercises };
}

export function readCurve(date, diary) {
  const start = withTime(date, '00:00');
  const end = start + 86400000;
  const exercises = new Map();
  const warnings = [...diary.warnings];
  const addExercise = (exercise) => {
    if (exercise.start >= end || (exercise.end ?? exercise.start) < start) return;
    const key = `${exercise.start}:${exercise.end}`;
    if (!exercises.has(key)) exercises.set(key, exercise);
  };
  const { samples, conflicts } = mergedSamples(date, diary.workbooks);
  for (const source of Object.values(diary.workbooks)) {
    for (const exercise of source.exercises) {
      addExercise({ ...exercise, energy: num(exercise.energy), source: '血糖 Excel' });
    }
  }
  if (conflicts.size) warnings.push(`${conflicts.size} 个采样时间在不同附件中有冲突，曲线留空。`);
  for (const day of diary.days) {
    if (day.date !== date && withTime(day.date, '00:00') !== start - 86400000) continue;
    for (const exercise of noteExercises(day)) addExercise(exercise);
  }
  return {
    date, samples,
    exercises: [...exercises.values()].sort((a, b) => a.start - b.start), warnings,
  };
}

export class InputError extends Error {}

const wrong = (message) => { throw new InputError(message); };
const max = (value, size, label, needed = false) => {
  if (value == null && !needed) return '';
  if (typeof value !== 'string') wrong(`${label}必须是文本。`);
  const text = value.trim();
  if ((needed && !text) || text.length > size) wrong(`${label}需填写 1–${size} 个字符。`);
  return text;
};
const optionalNumber = (value, label) => {
  if (value == null) return null;
  if (!Number.isFinite(value) || value < 0 || value > 999999) wrong(`${label}需填写有效的非负数字。`);
  return value;
};
const assigned = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== null && value !== ''));

function validateMeal(input) {
  if (!input || !requestIdPattern.test(input.requestId)) wrong('保存请求编号无效。');
  if (input.mealId != null && (typeof input.mealId !== 'string' || !recordIdPattern.test(input.mealId))) wrong('餐次编号无效。');
  if (!validDate(input.date)) wrong('请选择有效的进食日期。');
  if (!input.mealId && (!mealTypes.includes(input.type) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time))) wrong('请选择餐次和进食时间。');
  if (!Array.isArray(input.foods) || !input.foods.length || input.foods.length > 40) wrong('每次请填写 1–40 项食物。');
  const foods = input.foods.map((food, index) => {
    if (!food || typeof food !== 'object') wrong(`第 ${index + 1} 项食物无效。`);
    if (food.catalogId && (typeof food.catalogId !== 'string' || !recordIdPattern.test(food.catalogId))) wrong('食品库编号无效。');
    return {
      name: max(food.name, 100, `第 ${index + 1} 项食物名称`, true),
      portion: optionalNumber(food.portion, '份量'), unit: max(food.unit, 16, '单位'),
      weight: optionalNumber(food.weight, '重量'), energy: optionalNumber(food.energy, '热量'),
      carbs: optionalNumber(food.carbs, '碳水'), cost: optionalNumber(food.cost, '本次成本'),
      catalogId: food.catalogId,
      note: [max(food.note, 400, '食物备注'), `${noteKey}：${input.requestId}/${index}`].filter(Boolean).join('\n'),
    };
  });
  return { foods, note: max(input.note, 1000, '餐次备注'), date: input.date, time: input.time, type: input.type, mealId: input.mealId, requestId: input.requestId };
}

let writes = Promise.resolve();
export function saveMeal(input) {
  const data = validateMeal(input);
  const pending = writes.then(() => writeMeal(data));
  writes = pending.then(() => undefined, () => undefined);
  return pending;
}

async function writeMeal({ foods, note, date, time, type, mealId, requestId }) {
  const catalog = foods.some((food) => food.catalogId) ? await records('常吃食物') : [];
  const entries = new Map(catalog.map((row) => [row.record_id, catalogView(row)]));
  const rows = foods.map((food) => {
    const entry = entries.get(food.catalogId);
    if (food.catalogId && !entry) wrong(`食品库找不到「${food.name}」，请刷新后重新选择。`);
    const servings = entry ? servingsUsed(entry, food) : null;
    const scaled = (value) => value == null || servings == null ? null : Math.round(value * servings * 10) / 10;
    return assigned({
      '食物': food.name, '实际份量': food.portion, '份量单位': food.unit, '实际重量（g）': food.weight,
      '热量录入（kcal）': food.energy ?? scaled(entry?.energy), '碳水录入（g）': food.carbs ?? scaled(entry?.carbs),
      '纤维录入（g）': scaled(entry?.fiber), '本次成本（元）': portionCost(entry, food), '备注': food.note,
      '常吃食物': entry ? [{ id: entry.id }] : null,
    });
  });
  const [day, ...otherDays] = await records('每日总览', [['日期', '==', `ExactDate(${date})`]], ['日记']);
  if (otherDays.length) wrong(`${date} 有多条每日总览，请先在飞书确认对应日记。`);
  if (mealId && !day) wrong('找不到该餐次的所属日记。');
  const dayId = day?.record_id ?? (await createRecords('每日总览', [{ '日记': date, '日期': `${date}T00:00:00+08:00` }]))[0];
  const meals = await records('餐次记录', [['所属日记', 'intersects', [{ id: dayId }]]], ['记录类型', '豆包原文或备注']);
  const marker = `${noteKey}：${requestId}`;
  let id = mealId;
  if (mealId) {
    const meal = meals.find((record) => record.record_id === mealId && record['记录类型']?.includes('实际'));
    if (!meal) wrong('找不到这条实际餐次，请刷新后重试。');
  } else {
    const saved = meals.find((record) => record['豆包原文或备注']?.split('\n').includes(marker));
    id = saved?.record_id ?? (await createRecords('餐次记录', [{
      '餐次名称': `${date} ${time} ${type}`, '餐次': [type], '记录类型': ['实际'],
      '所属日记': [{ id: dayId }], '进食时间': `${date}T${time}:00+08:00`,
      '豆包原文或备注': [note, marker].filter(Boolean).join('\n'),
    }]))[0];
  }
  try {
    const existing = await records('食物明细', [['所属餐次', 'intersects', [{ id }]]], ['备注']);
    const done = new Set(existing.flatMap((record) => record['备注']?.split('\n') ?? []));
    const added = rows.filter((food) => !done.has(food['备注'].split('\n').at(-1)));
    if (added.length) await createRecords('食物明细', added.map((food) => ({ ...food, '所属餐次': [{ id }] })));
  } catch (error) {
    throw new Error(`餐次已在飞书保存，食物明细尚未全部确认。${error.message}请留在当前表单重新保存。`);
  }
  return { id, date, dayId, foodMarkers: rows.map((food) => food['备注'].split('\n').at(-1)) };
}

export async function readMealUpdate({ id, date, dayId, foodMarkers }) {
  const days = await records('每日总览', [['日期', '==', `ExactDate(${date})`]]);
  const meals = await records('餐次记录', [['所属日记', 'intersects', [{ id: dayId }]]]);
  const foods = await records('食物明细', [['所属餐次', 'intersects', [{ id }]]]);
  const row = meals.find((meal) => meal.record_id === id);
  const day = days.find((record) => record.record_id === row?.['所属日记']?.[0]?.id);
  const seen = new Set(foods.flatMap((item) => item['备注']?.split('\n') ?? []));
  if (!day || !foodMarkers.every((marker) => seen.has(marker))) {
    throw new Error('飞书暂未返回完整的餐次或食物明细。');
  }
  return { day: dayView(day), meal: mealView(row, date, foods.map(foodView)) };
}

export async function saveCatalogFood(input) {
  if (!input || !requestIdPattern.test(input.requestId)) wrong('保存请求编号无效。');
  if (input.id != null && (typeof input.id !== 'string' || !recordIdPattern.test(input.id))) wrong('食品编号无效。');
  const name = max(input.name, 100, '食物名称', true);
  const price = optionalNumber(input.price, '购入总价');
  const servingWeight = optionalNumber(input.servingWeight, '每份重量');
  const packageCount = optionalNumber(input.packageCount, '包装份数');
  const packageWeight = optionalNumber(input.packageWeight, '包装净重');
  if ([servingWeight, packageCount, packageWeight].includes(0)) wrong('包装份数和重量需要大于零。');
  if (price != null && !packageCount && !(packageWeight && servingWeight)) wrong('计价需要包装份数，或同时填写包装净重和每份重量。');
  const marker = `${catalogKey}：${input.requestId}`;
  const note = max(input.note, 1000, '来源和备注');
  const payload = {
    '食物名称': name, '品牌或规格': max(input.brand, 120, '品牌或规格') || null,
    '每份单位': max(input.unit, 16, '每份单位') || '份', '每份重量（g）': servingWeight,
    '每份热量（kcal）': optionalNumber(input.energy, '每份热量'),
    '每份碳水（g）': optionalNumber(input.carbs, '每份碳水'),
    '每份纤维（g）': optionalNumber(input.fiber, '每份纤维'),
    '最近购入价（元）': price, '包装份数': packageCount, '包装净重（g）': packageWeight,
    '来源和备注': [note, marker].filter(Boolean).join('\n'),
  };
  let id = input.id;
  if (id) {
    const existing = (await records('常吃食物', null, ['食物名称'])).some((row) => row.record_id === id);
    if (!existing) wrong('找不到该食品，请刷新后重试。');
    await updateRecord('常吃食物', id, payload);
  } else {
    const current = await records('常吃食物', [['食物名称', '==', name]], ['来源和备注']);
    const saved = current.find((row) => row['来源和备注']?.split('\n').includes(marker));
    id = saved?.record_id ?? (await createRecords('常吃食物', [assigned(payload)]))[0];
  }
  const confirmed = await records('常吃食物', [['食物名称', '==', name]]);
  const row = confirmed.find((item) => item.record_id === id && item['来源和备注']?.split('\n').includes(marker));
  if (!row) throw new Error('食品写入已提交，飞书暂未返回最新记录。请用当前表单重试。');
  return catalogView(row);
}

function validatePurchase(input) {
  if (!input || !requestIdPattern.test(input.requestId)) wrong('保存请求编号无效。');
  if (!validDate(input.date)) wrong('请选择有效的购买日期。');
  const amount = optionalNumber(input.amount, '金额');
  if (amount == null) wrong('请填写金额。');
  if (input.category && !purchaseCategories.includes(input.category)) wrong('请选择有效的分类。');
  return {
    date: input.date, item: max(input.item, 100, '物品', true), category: input.category ?? '',
    amount: Math.round(amount * 100) / 100, quantity: max(input.quantity, 32, '数量'),
    note: [max(input.note, 400, '备注'), `${noteKey}：${input.requestId}`].filter(Boolean).join('\n'),
  };
}

export async function savePurchase(input) {
  const data = validatePurchase(input);
  const marker = data.note.split('\n').at(-1);
  const findSaved = async () => (await records('购物记录', [['备注', 'intersects', marker]]))
    .find((row) => row['备注']?.split('\n').includes(marker));
  let row = await findSaved();
  if (!row) {
    const [id] = await createRecords('购物记录', [assigned({
      '物品': data.item, '日期': `${data.date}T00:00:00+08:00`, '分类': data.category ? [data.category] : null,
      '金额（元）': data.amount, '数量': data.quantity || null, '备注': data.note, '录入来源': '网页录入',
    })]);
    row = await findSaved();
    // 飞书写入后索引有延迟；回执已给出编号时按已提交内容返回，下次整体同步再校正。
    if (!row) return { id, date: data.date, item: data.item, category: data.category, amount: data.amount, quantity: data.quantity, note: withoutKey(data.note), source: '网页录入' };
  }
  return purchaseView(row);
}
