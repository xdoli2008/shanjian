// 价格补全：生鲜查北京新发地农产品批发市场官网的当日批发价（元/斤），网红/包装食品用人工核过的抖音商城价。
// 主人在北京，不用外地市场价；查不到就留空，不估算。抖音页面抓不到，同款价由 agent 用 smart-search 核过登记在 douyinPrices。
import { categoryOf, normalizeName } from './food-parse.mjs';
import { round, shanghaiDateOf } from './utils.mjs';

export const xinfadiEndpoint = 'http://www.xinfadi.com.cn/getPriceData.html';
export const xinfadiMarket = '北京新发地农产品批发市场官网（xinfadi.com.cn）';
const headers = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'content-type': 'application/x-www-form-urlencoded; charset=UTF-8', 'x-requested-with': 'XMLHttpRequest', referer: 'http://www.xinfadi.com.cn/priceDetail.html',
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round2 = (value) => round(value, 2);
const same = (left, right) => normalizeName(left) === normalizeName(right);

// 常吃食物名称 → 新发地品名（品名与常吃食物叫法不同时）；spec 指定规格就取那条，否则取同品名里平均价最低的（大宗/普通规格）。
export const xinfadiNames = {
  洋葱: { prodName: '葱头' }, 豆角王: { prodName: '豆王' }, 西红柿: { prodName: '番茄', spec: '白框' }, 鲤鱼: { prodName: '鲤鱼', spec: '750g-1000g' },
  花椰菜: { prodName: '散菜花' }, 鸡胸肉: { prodName: '鸡胸' }, 胡萝卜: { prodName: '胡萝卜', spec: '泥' },
  鸡蛋: { prodName: '散鸡蛋' }, 土豆: { prodName: '土豆' }, 草莓: { prodName: '丹东九九草莓' }, 羊肉: { prodName: '羊肉片' },
};
// 需要人工核价的包装食品（电商价，抖音商城/京东/什么值得买等）；每条都带来源链接与日期，脚本不抓这些页面。
export const douyinPrices = [
  { food: '紫苏籽油', price: 61.81, unit: '500ml', packageWeight: 465, date: '2026-11-23', channel: '抖音商城（戈壁工坊 100% 纯正有机紫苏籽油 500 ml · 什么值得买 2026-11-23 爆料）', url: 'https://www.smzdm.com/p/186648352/',
    note: '近 30 天在抖音商城成交 1 单 61.81 元/500 ml；油的密度按 0.93 g/ml 折 465 g。主人未注明品牌，同款待确认。' },
  { food: '真空免煮水果甜玉米段', price: 29.9, unit: '100g×10袋', packageCount: 10, packageWeight: 1000, date: '2026-12-04', channel: '抖音商城（明良 即食水果甜玉米段 100g×10 袋 · 什么值得买爆料，发布时间较早）', url: 'https://www.smzdm.com/p/182819152/',
    note: '抖音商城促销到手价 29.9 元/件（100 g×10 袋），爆料时间较早、价格可能已过期；按常吃食物「每段净粒 60 g、整包约 1000 g 含芯、10 段」折算。' },
  { food: '全脂牛奶（通用）', price: 41.27, unit: '250ml×24盒', packageWeight: 6000, date: '2026-12-28', channel: '京东商城（伊利 全脂纯牛奶 250ml×24盒 · 逛丢活动价）', url: 'https://guangdiu.com/detail.php?id=28816770',
    note: '2026-12-28 检索：京东活动价 41.27 元/箱（需买 2 件，共 82.54 元；日常约 41–47 元/箱）。按 24 盒×250 ml≈6000 g、1 ml≈1 g 折算 3.44 元/500 g。无品牌时作通用全脂牛奶参考价。' },
  { food: '杂粮饭（熟）', price: 39.9, unit: '2500g 生米（折熟饭约 5814g）', packageWeight: 5814, date: '2026-12-28', channel: '按常吃食物「十色糙米」主人购入价折算（美农哥 2500g 生米 39.9 元，生米 43g→熟饭 100g）', url: '',
    source: ['估算'],
    note: '2026-12-28 按十色糙米 39.9 元/2500 g 生米、生米 43 g → 熟饭 100 g 折算：2500 g 生米约得熟饭 5814 g，折 3.43 元/500 g；非独立包装，属估算。' },
  { food: '纳豆', price: 29.9, unit: '50g×3盒×2组', packageCount: 6, packageWeight: 300, date: '2026-12-28', channel: '京东（燕京纳豆 极小粒 50g×3盒×2组 · 什么值得买）', url: 'https://m.smzdm.com/dynamic_detail/40257528',
    note: '2026-12-28 检索：页面标注实时低价 29.9 元/6 盒（50 g×3 盒×2 组），折 4.98 元/盒、49.83 元/500 g；页面未标发布日期。' },
  { food: '燕麦麸皮', price: 26.25, unit: '500g×1罐', packageWeight: 500, date: '2025-10-19', channel: '京东（燕麦麦麸 500g×1罐 · 什么值得买）', url: 'https://www.smzdm.com/p/160056766/',
    note: '京东活动价 26.25 元/500 g（什么值得买 2025-10-19 爆料，拍 4 件叠券后约 10.25 元/罐；历史价，可能已过期）；2026-12-28 检索。折 5.25 元/100 g。' },
  { food: '酸奶', price: 19.8, unit: '100g×8杯', packageWeight: 800, date: '2026-12-28', channel: '什么值得买（伊利 风味发酵乳 原味 100g×8杯 · 商品页参考价）', url: 'https://wiki.m.smzdm.com/p/rnnw640/',
    note: '2026-12-28 检索：伊利原味风味发酵乳 100 g×8 杯约 19.8 元，折 2.48 元/100 g；通用酸奶无品牌时作参考价，具体品牌见散牧散养水牛酸奶、物美精选0蔗糖纯酸奶。' },
  { food: '生可可粉', price: 51.3, unit: '255g/罐', packageWeight: 255, date: '2026-12-28', channel: '京东商城（CHOCZERO 生可可粉未碱化 255g · 逛丢活动价）', url: 'https://iguangdiu.com/detail.php?id=26535486',
    note: '2026-12-28 检索：京东活动价 51.3 元/255 g（需首购/买 2 件共 102.6 元；常购价约 63–72 元），折 20.12 元/100 g、100.59 元/500 g；活动价可能过期。' },
];
const packagedFoods = new Set(['生可可粉', '紫苏籽油']);
const packagedCategories = new Set(['零食', '奶', '调味', '饮品']);
const freshCategories = new Set(['蔬菜', '水果', '肉', '水产', '蛋']);
const bulkUnits = new Set(['g', '克', 'ml', '毫升', '']);

// 查价渠道：登记过的抖音同款 → 抖音；生鲜（蔬菜/水果/肉/水产/蛋）→ 新发地，主人在品牌栏写的「同青椒」「带壳约 63 g/个」不算包装食品（真空甜玉米段这类包装生鲜在 douyinPrices 里指定）；
// 其余有品牌规格、按个/杯/袋计份或零食/奶/调味/饮品 → 抖音；自制/熟食无渠道。
export function priceChannel(entry) {
  const name = entry['食物名称'];
  if (douyinPrices.some((item) => same(item.food, name))) return 'douyin';
  if (packagedFoods.has(name)) return 'douyin';
  const category = categoryOf(name);
  if (freshCategories.has(category)) return 'xinfadi';
  const packaged = Boolean(entry['品牌或规格']) || !bulkUnits.has(String(entry['每份单位'] ?? '').toLowerCase()) || packagedCategories.has(category);
  if (packaged) return 'douyin';
  return name in xinfadiNames ? 'xinfadi' : null;
}

const beijingSource = /新发地|抖音|京东|什么值得买|逛丢/;
// 主人自己记的购入价（价格记录里没有网络行情行）是权威，不拿行情覆盖；已有北京来源行的也不重复查。
export function needsBeijingPrice(entry, priceRows) {
  const mine = priceRows.filter((row) => same(row['食物名称'], entry['食物名称']));
  if (mine.some((row) => beijingSource.test(row['市场或渠道'] ?? '') || /主人/.test(row['市场或渠道'] ?? '') || row['来源']?.includes?.('主人购入'))) return false;
  return entry['最近购入价（元）'] == null || mine.length > 0;
}

export async function xinfadiRows({ prodName, date, limit = 100, fetchImpl = globalThis.fetch, retries = 3, pause = 1500 }) {
  const body = new URLSearchParams({ limit: String(limit), current: '1', pubDateStartTime: date ?? '', pubDateEndTime: date ?? '', prodPcatid: '', prodCatid: '', prodName: prodName ?? '' });
  for (let attempt = 0; ; attempt += 1) {
    let data;
    try {
      const response = await fetchImpl(xinfadiEndpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(20000) });
      data = JSON.parse(await response.text());
      if (!Array.isArray(data.list)) throw new Error('结构不完整');
      return data.list;
    } catch (error) {
      // 官网偶尔返回验证页（HTML）而不是 JSON，隔一会儿再试。
      if (attempt >= retries) throw new Error(`新发地报价读取失败（${String(error.message).slice(0, 80)}）。`);
      await sleep(pause * (attempt + 1));
    }
  }
}

export const xinfadiLatestDate = async (fetchImpl, options) => (await xinfadiRows({ limit: 1, fetchImpl, ...options }))[0]?.pubDate?.slice(0, 10) ?? null;

// 从报价行里选一条：按斤报价、品名完全一致；指定规格取规格，否则取平均价最低的那条（大宗/普通规格）。
export function pickQuote(rows, { prodName, spec, name }) {
  const sameName = rows.filter((row) => row.prodName === prodName && row.unitInfo === '斤');
  if (!sameName.length) return { name, prodName, spec: null, low: null, avg: null, high: null, date: null, all: [], reason: `新发地当日没有品名「${prodName}」的按斤报价` };
  const row = spec ? sameName.find((item) => item.specInfo === spec) : sameName.reduce((lowest, item) => Number(item.avgPrice) < Number(lowest.avgPrice) ? item : lowest);
  const all = sameName.map((item) => `${item.specInfo || '普通'} ${item.avgPrice}`);
  if (!row) return { name, prodName, spec: null, low: null, avg: null, high: null, date: null, all, reason: `新发地品名「${prodName}」当日没有规格「${spec}」，只有：${all.join('、')}` };
  return { name, prodName, spec: row.specInfo || '普通', low: Number(row.lowPrice), avg: Number(row.avgPrice), high: Number(row.highPrice), date: row.pubDate?.slice(0, 10) ?? null, all, reason: null };
}

export async function xinfadiQuote(entry, { date, fetchImpl, ...options } = {}) {
  const { prodName = entry['食物名称'], spec } = xinfadiNames[entry['食物名称']] ?? {};
  const day = date ?? await xinfadiLatestDate(fetchImpl, options);
  return pickQuote(await xinfadiRows({ prodName, date: day, fetchImpl, ...options }), { prodName, spec, name: entry['食物名称'] });
}

export const douyinQuote = (entry) => {
  const item = douyinPrices.find((candidate) => same(candidate.food, entry['食物名称']));
  if (!item) return { name: entry['食物名称'], avg: null, date: null, all: [], reason: '抖音商城没有核过的同款价（需人工用 smart-search 查后登记）' };
  return { name: item.food, avg: item.packageWeight ? round2(item.price * 500 / item.packageWeight) : null, date: item.date, channel: item.channel, item, all: [`${item.unit} ${item.price} 元`], reason: null };
};

// 价格记录追加一行；常吃食物只存最新值：新发地按「元/500 g、净重 500 g」记，抖音按整包价与包装记。
export function priceRecordFields(entry, quote) {
  const base = { 食物名称: entry['食物名称'], 常吃食物: entry.record_id ? [{ id: entry.record_id }] : [], 记录日期: `${quote.date}T00:00:00+08:00`, 来源: quote.item?.source ?? ['网络行情'] };
  if (quote.item) {
    const { item } = quote;
    return { ...base, '单价（元/500g）': quote.avg, '原价（元/公斤）': item.packageWeight ? round2(item.price * 1000 / item.packageWeight) : null,
      '市场或渠道': `${item.channel} · ${item.date}`, 备注: `${item.note}${item.url ? ` 来源：${item.url}` : ''}` };
  }
  const others = quote.all.filter((text) => !text.startsWith(`${quote.spec} `));
  return { ...base, '单价（元/500g）': round2(quote.avg), '原价（元/公斤）': round2(quote.avg * 2), '市场或渠道': `${xinfadiMarket} · ${quote.date} 报价`,
    备注: `公示品名「${quote.prodName}」规格「${quote.spec}」：最低 ${quote.low} / 平均 ${quote.avg} / 最高 ${quote.high} 元/斤${others.length ? `；同品名其他规格：${others.join('、')}` : ''}。常吃食物「${entry['食物名称']}」最近购入价按平均价折 ${round2(quote.avg)} 元/500 g，包装净重 500。` };
}

export function catalogPriceFields(quote) {
  if (quote.item) {
    const { item } = quote;
    return { '最近购入价（元）': item.price, ...(item.packageWeight ? { '包装净重（g）': item.packageWeight } : {}), ...(item.packageCount ? { '包装份数': item.packageCount } : {}) };
  }
  return { '最近购入价（元）': round2(quote.avg), '包装净重（g）': 500 };
}

// 幂等键：同一食物、同一天、同一渠道只记一行。
export const priceKey = (fields) => `${fields['食物名称']}|${shanghaiDateOf(fields['记录日期']) ?? ''}|${fields['市场或渠道']}`;
export const hasPriceRecord = (priceRows, fields) => priceRows.some((row) => same(row['食物名称'], fields['食物名称']) && shanghaiDateOf(row['记录日期']) === shanghaiDateOf(fields['记录日期']) && row['市场或渠道'] === fields['市场或渠道']);
