// 血糖仪「事件」表的备注（如「洋葱55g大蒜8g…一个甜玉米段」）→ 食物清单；量词→克重换算表、常吃食物匹配和新建条目的营养通用值也在这里。
// 纯函数，不碰飞书：import-glucose.mjs 处理完餐次后调用，写入与幂等在 food-import.mjs。

export const massUnits = { 克: 1, g: 1, 公斤: 1000, 千克: 1000, kg: 1000, 斤: 500, 两: 50, 毫升: 1, ml: 1 };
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
  { unit: '勺', category: '调味', grams: 10, source: '一勺油/粉按 10 g' },
  { food: '虾仁', unit: ['个', '只'], grams: 8.5, source: '主人 12-02 晚餐手工记录：虾仁 6 只 × 8.5 g = 51 g' },
  { food: '蓝莓', unit: ['颗', '个'], grams: 1.7, source: '主人 12-02 早餐手工记录：9 个蓝莓约 15 g，单颗按 1.7 g' },
  { food: '秋葵', unit: '个', grams: 12, source: '主人 12-02 晚餐手工记录：秋葵每个按 12 g' },
  { food: ['西兰花', '花椰菜', '菜花'], unit: '个', grams: 30, source: '一朵菜花/西兰花按 30 g；小块见下一行' },
  { food: ['西兰花', '花椰菜', '菜花'], unit: ['块', '朵'], grams: 10, source: '主人 12-02 晚餐手工记录：西兰花小块每块按 10 g' },
  { food: '餐包', unit: '个', grams: 48, source: '常吃食物「糖学友咸乳酪夹心餐包」48 g/个' },
  { food: '威化', unit: ['个', '支'], grams: 12, source: '常吃食物「糖友厨房乳清蛋白威化」12 g/支' },
  { food: '黑巧', unit: ['个', '块', '袋'], grams: 5, source: '常吃食物「森昀100%黑巧克力」5 g/袋' },
  { food: '玉米', unit: ['段', '个'], grams: 60, source: '常吃食物「真空免煮水果甜玉米段」每段净粒 60 g' },
  { food: '酸奶', unit: ['杯', '个', '盒'], grams: 120, source: '常吃食物「散牧散养水牛酸奶」120 g/杯' },
];

export function gramsFor(unit, { category, food } = {}) {
  const name = food ? normalizeName(food) : '';
  const rows = unitGrams.filter((row) => [].concat(row.unit).includes(unit));
  const hit = rows.find((row) => row.food && name && [].concat(row.food).some((item) => name.includes(normalizeName(item))))
    ?? rows.find((row) => row.category === category)
    ?? rows.find((row) => !row.food && !row.category);
  return hit ? { grams: hit.grams, source: hit.source } : null;
}

// 品类只用来挑默认克重，按关键字粗分，顺序即优先级。
const categoryWords = [
  ['蛋', /^(鸡蛋|鸭蛋|鹅蛋|鹌鹑蛋|蛋)/], ['奶', /(酸奶|牛奶|奶牛|奶|乳)/], ['水产', /(鱼|虾|蟹|贝|鱿|海参|蛤|蛎)/],
  ['肉', /(鸡胸|鸡腿|鸡排|鸡肉|猪肉|牛肉|羊肉|肉|排|肠|鸡翅|鸭)/],
  ['水果', /(莓|苹果|梨|橙|橘|柑|柚|柠檬|蕉|猕猴桃|桃|李|杏|枣|葡萄|瓜|果|榴莲|荔枝|龙眼|樱桃|枇杷|芒果|菠萝)/],
  ['主食', /(饭|面|馒头|面包|包子|饺子|馄饨|粥|粉|饼|玉米|燕麦|麦片|紫薯|红薯|土豆|山药|年糕|吐司|餐包)/],
  ['零食', /(饼干|威化|巧克力|黑巧|薯片|锅巴|蛋糕|糖果|布丁|冰淇淋|雪糕|辣条|小条|爆米花|坚果|豆干|肉干|蛋卷|曲奇|酥)/],
  ['饮品', /(咖啡|茶|可乐|汁|奶昔|苏打|气泡|豆浆|汽水|酒)/], ['调味', /(油|盐|糖|酱油|醋|胡椒|粉|酱|味精|鸡精|蚝油)/],
  ['蔬菜', /(菜|葱|蒜|椒|萝卜|菇|菌|笋|芹|茄|豆|芽|藕|菠|韭|秋葵|西红柿)/],
];
export function categoryOf(name) {
  const text = bare(name);
  return categoryWords.find(([, pattern]) => pattern.test(text))?.[0] ?? '其他';
}

// 分隔：句号/逗号/顿号/加号/斜杠/冒号都算；「饮食/早餐：」这类前缀先剥掉。
const separators = /[。．，,、；;＋+／/｜|\n：:]+/;
const prefix = /^\s*(?:\d{4}-\d{1,2}-\d{1,2}\s*)?(?:\d{1,2}:\d{2}\s*)?(?:饮食|早餐|午餐|晚餐|加餐)?\s*[／/]?\s*(?:饮食|早餐|午餐|晚餐|加餐)?\s*[：:]\s*/;
// 修饰词：从名称里去掉；带「一些/少许/少量/若干」又没有数字的，份量记为未知而不是丢掉。
const modifiers = ['差不多', '大约', '大概', '左右', '一些', '少许', '少量', '若干', '新鲜', '散养', '散牧', '有机', '原味', '无糖', '低脂', '脱脂', '全脂', '纯', '再来', '还有', '另外', '再加', '加了', '剩余'];
const vagueWords = new Set(['一些', '少许', '少量', '若干']);
const genericWords = ['饼干', '饮料', '饮品'];
const synonyms = [[/百分之百|百分百/g, '100%'], [/奶酪/g, '乳酪'], [/番茄/g, '西红柿'], [/马铃薯/g, '土豆'], [/黑巧(?!克力)/g, '黑巧克力']];

export function normalizeName(name, { query = false } = {}) {
  let text = String(name ?? '').toLowerCase()
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(/．/g, '.');
  for (const [pattern, value] of synonyms) text = text.replace(pattern, value);
  for (const word of modifiers) text = text.split(word).join('');
  // 「威化饼干」找「乳清蛋白威化」：泛称后缀只从查询里去，目录里的名字保留。
  if (query) for (const word of genericWords) if (text.length - word.length >= 2 && text.endsWith(word)) text = text.slice(0, -word.length);
  // 「咸奶酪味餐包」「柠檬味威化」：口味后缀「味」不参与比对。
  text = text.replace(/味(?=.)/g, (char, offset) => offset >= 2 ? '' : char);
  return text.replace(/[\s（）()·・，,、/／\-_—~～]/g, '');
}

// 烹调/温度前缀（熟饭、煮鸡蛋、热咖啡）去掉后至少剩两个字才去，避免「生菜」「生抽」被削成一个字。
const bare = (name) => name.length >= 3 && /^[熟煮蒸热冰冻]/.test(name) ? name.slice(1) : name;
function cleanName(raw) {
  let name = raw.trim();
  let vague = false;
  for (const word of modifiers) {
    if (!name.includes(word)) continue;
    name = name.split(word).join('');
    vague ||= vagueWords.has(word);
  }
  return { name: bare(name).replace(/^的|的$/g, '').trim(), vague };
}

const unitWords = '小碗|大碗|小杯|大杯|小勺|大勺|小份|大份|小块|大块|小袋|小包|小碟|汤匙|茶匙|毫升|公斤|千克|克|勺|杯|碗|碟|片|块|袋|包|根|段|支|条|瓣|朵|罐|瓶|盒|板|把|份|个|只|颗|粒|枚|斤|两|g|kg|ml';
const unitAliases = { 小碗: '碗', 大碗: '碗', 小杯: '杯', 大杯: '杯', 小勺: '勺', 大勺: '勺', 小份: '份', 大份: '份', 小块: '块', 大块: '块', 小袋: '袋', 小包: '包' };
const quantity = new RegExp(`(\\d+(?:\\.\\d+)?|[一二三四五六七八九十]+|两|半|几[十百]?)\\s*(${unitWords})?`, 'gi');
const chineseDigits = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function chineseNumber(text) {
  if (text === '半') return 0.5;
  if (text === '两') return 2;
  if (/^几/.test(text)) return null;
  if (/^\d/.test(text)) return Number(text);
  if (!text.includes('十')) return text.split('').reduce((sum, ch) => sum * 10 + (chineseDigits[ch] ?? 0), 0);
  const [tens, ones] = text.split('十');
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

function scan(segment) {
  const tokens = [];
  let last = 0;
  for (const match of segment.matchAll(quantity)) {
    const [raw, number, unit] = match;
    const start = match.index;
    const end = start + raw.length;
    if (!unit && !atBoundary(segment, start, end, number)) continue;
    const value = chineseNumber(number);
    const text = segment.slice(last, start).trim();
    // 只剩修饰词的文字（「大约 2 个苹果」里的「大约」）不是名称。
    if (text && cleanName(text).name) tokens.push({ kind: 'text', value: text });
    tokens.push({ kind: 'qty', value, unit: unitAliases[unit] ?? normalizeUnit(unit), number, raw: raw.trim() });
    last = end;
  }
  const rest = segment.slice(last).trim();
  if (rest) tokens.push({ kind: 'text', value: rest });
  return tokens;
}

// 名称和份量相邻就配对，谁前谁后都行：「洋葱55g」「5g 生可可粉」；一个段落里没有份量的名称保留为「缺份量」。
function bind(tokens) {
  const items = [];
  let pendingText = null;
  let pendingQty = null;
  let justEmitted = false;
  const emit = (name, qty, order) => items.push({ 名称: name, 份量: qty?.value ?? null, 单位: qty?.unit ?? null, order, 原文: qty ? (order === 'name-first' ? `${name}${qty.raw}` : `${qty.raw} ${name}`) : name });
  for (const token of tokens) {
    if (token.kind === 'text') {
      justEmitted = false;
      if (pendingQty) { emit(token.value, pendingQty, 'qty-first'); pendingQty = null; } else pendingText = token.value;
      continue;
    }
    if (pendingText) { emit(pendingText, token, 'name-first'); pendingText = null; justEmitted = true; }
    // 「一个半」「西红柿一个半」：紧跟在份量后面的「半」加到那份上。
    else if (token.number === '半' && (pendingQty || justEmitted)) {
      if (pendingQty) pendingQty = { ...pendingQty, value: (pendingQty.value ?? 0) + 0.5, raw: `${pendingQty.raw}半` };
      else { items.at(-1).份量 = (items.at(-1).份量 ?? 0) + 0.5; items.at(-1).原文 += '半'; }
    }
    // 「1斤3两」：相邻两个质量份量合成一个克数。
    else if (pendingQty && isMass(pendingQty.unit) && isMass(token.unit)) pendingQty = { ...token, value: pendingQty.value * massUnits[pendingQty.unit] + token.value * massUnits[token.unit], unit: 'g', raw: `${pendingQty.raw}${token.raw}` };
    else pendingQty = token;
  }
  if (pendingText) emit(pendingText, null, null);
  // 只有份量没有名称（「再来 2 个」）：名称留空，交由上层记进未解析。
  if (pendingQty) emit('', pendingQty, 'qty-first');
  return items;
}

export const normalizeUnit = (unit) => {
  const text = String(unit ?? '').toLowerCase();
  return text || null;
};
const round = (value, digits = 1) => value == null || !Number.isFinite(value) ? null : Number(value.toFixed(digits));

// 解析一段备注 → { items: [{ 名称, 份量, 单位, 重量g, 原文, 依据 }], unparsed: [{ 名称, 原文, 原因 }] }。
// 重量g 只用量词默认表；匹配到常吃食物后用 resolveGrams 按条目的每份重量重算。
export function parseFoods(text) {
  const items = [];
  const unparsed = [];
  for (const segment of String(text ?? '').replace(prefix, '').split(separators)) {
    if (!segment.trim()) continue;
    for (const item of bind(scan(segment.trim()))) {
      const { name, vague } = cleanName(item.名称);
      const { 原文, order, 份量 } = item;
      if (!name) { unparsed.push({ 名称: '', 原文, 原因: '只有份量没有食物名' }); continue; }
      // 份数在前没单位（「6 虾仁」）按个数；名称在前没单位（「杂粮饭40」）按克。
      const entry = { 名称: name, 份量, 单位: item.单位 ?? (份量 == null ? null : order === 'qty-first' ? '个' : 'g'), 原文 };
      if (份量 == null) { unparsed.push({ 名称: name, 原文, 原因: vague ? '份量含糊（少量/一些）' : '缺份量' }); continue; }
      const grams = resolveGrams(entry, null);
      items.push({ ...entry, 重量g: grams.grams, 依据: grams.basis });
      if (grams.grams == null) unparsed.push({ 名称: name, 原文, 原因: grams.basis });
    }
  }
  return { items, unparsed };
}

// 重量：称重单位直接换算；个数优先套常吃食物的每份重量（一个威化 = 一支 12 g），再查量词默认表。
export function resolveGrams(item, entry) {
  const unit = normalizeUnit(item.单位);
  if (item.份量 == null) return { grams: null, basis: '缺份量' };
  if (unit == null) return { grams: null, basis: '没有单位' };
  if (isMass(unit)) return { grams: round(item.份量 * massUnits[unit]), basis: '称重' };
  const servingWeight = Number(entry?.['每份重量（g）']);
  const servingUnit = entry?.['每份单位'];
  if (entry && servingWeight > 0 && isCount(servingUnit) && (genericUnits.has(unit) || unit === servingUnit)) {
    return { grams: round(item.份量 * servingWeight), basis: `常吃食物每${servingUnit} ${servingWeight} g` };
  }
  const hit = gramsFor(unit, { category: categoryOf(entry?.['食物名称'] ?? item.名称), food: entry?.['食物名称'] ?? item.名称 });
  return hit ? { grams: round(item.份量 * hit.grams), basis: `默认每${unit} ${hit.grams} g：${hit.source}` } : { grams: null, basis: `量词「${unit}」没有换算依据` };
}

const splitAliases = (text) => String(text ?? '').split(/[、,，;；/|\s]+/).filter(Boolean);
const isSubsequence = (query, name) => {
  let index = 0;
  for (const ch of name) if (ch === query[index]) index += 1;
  return index === query.length;
};
function scoreEntry(query, row) {
  let best = { score: 0, method: null };
  for (const name of [row['食物名称'], ...splitAliases(row['别名'])].map(normalizeName).filter(Boolean)) {
    if (name === query) return { score: 100, method: '精确' };
    const hit = query.length >= 2 && (name.includes(query) || query.includes(name))
      ? { score: 80 + Math.round(15 * Math.min(name.length, query.length) / Math.max(name.length, query.length)), method: '包含' }
      : query.length >= 2 && isSubsequence(query, name) ? { score: 60 + Math.round(20 * query.length / name.length), method: '字序' } : null;
    if (hit && hit.score > best.score) best = hit;
  }
  return best;
}

// 名称匹配常吃食物：精确（名称或别名）> 包含 > 字序；并列最高分视为歧义不匹配，交由上层新建。
export function matchFood(name, rows) {
  const query = normalizeName(name, { query: true });
  const scored = rows.map((row) => ({ row, ...scoreEntry(query, row) })).filter((item) => item.score >= 60).sort((left, right) => right.score - left.score);
  if (!scored.length || (scored[1] && scored[0].score === scored[1].score)) {
    return { row: null, score: scored[0]?.score ?? 0, method: scored.length ? '歧义' : null, candidates: scored.slice(0, 2).map((item) => item.row['食物名称']) };
  }
  return { row: scored[0].row, score: scored[0].score, method: scored[0].method, candidates: [] };
}

// 新建常吃食物用的营养通用值（每 100 g 可食部）。优先中国食物成分表第 6 版；表里没有的注明替代来源。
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

// 新建常吃食物的行：散装口径与主人 12-03 建的条目一致——每份 1 g，每份营养 = 每克值，每100g 字段 = 每百克值；价格留空待补。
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
