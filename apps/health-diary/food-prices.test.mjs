import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogPriceFields, douyinQuote, hasPriceRecord, needsBeijingPrice, pickQuote, priceChannel, priceKey, priceRecordFields, xinfadiLatestDate, xinfadiQuote, xinfadiRows } from './food-prices.mjs';

// 新发地官网的报价行（2026-12-03 实测形状）；桩 fetch 第一次返回验证页 HTML，第二次才给 JSON。
const row = (prodName, specInfo, lowPrice, avgPrice, highPrice, unitInfo = '斤') => ({ prodName, specInfo, lowPrice, avgPrice, highPrice, unitInfo, pubDate: '2026-12-03 00:00:00' });
const rows = [row('葱头', '黄', '0.75', '0.8', '0.85'), row('葱头', '红', '0.9', '1.0', '1.1'), row('鲤鱼', '750g-1000g', '5.5', '5.5', '5.5'), row('鲤鱼', '>1000g', '5.5', '5.75', '6.0'), row('鸡蛋', '', '170.0', '172.5', '175.0', '筐'), row('鸡蛋', '', '3.86', '3.92', '3.98')];
const stub = (replies) => async (url, options) => {
  const body = Object.fromEntries(options.body.entries());
  calls.push([url, body]);
  const reply = replies.shift();
  return { text: async () => (typeof reply === 'string' ? reply : JSON.stringify({ list: reply.filter((item) => !body.prodName || item.prodName === body.prodName) })) };
};
let calls = [];
const fast = { pause: 0, retries: 1 };

test('新发地报价：POST 官网接口，验证页重试一次后拿到 JSON；品名映射与规格选择', async () => {
  calls = [];
  const list = await xinfadiRows({ prodName: '葱头', date: '2026-12-03', fetchImpl: stub(['<!DOCTYPE html>', rows]), ...fast });
  assert.deepEqual(list.map((item) => item.specInfo), ['黄', '红']);
  assert.equal(calls[0][0], 'http://www.xinfadi.com.cn/getPriceData.html');
  assert.deepEqual([calls[0][1].prodName, calls[0][1].pubDateStartTime, calls[0][1].limit], ['葱头', '2026-12-03', '100']);
  await assert.rejects(xinfadiRows({ prodName: '葱头', date: '2026-12-03', fetchImpl: stub(['<!DOCTYPE html>', '{}']), ...fast }), /新发地报价读取失败（结构不完整）。/);
  assert.equal(calls.length, 4);
  const quote = pickQuote(rows, { prodName: '葱头', name: '洋葱' });
  assert.deepEqual([quote.avg, quote.low, quote.high, quote.spec, quote.date, quote.all], [0.8, 0.75, 0.85, '黄', '2026-12-03', ['黄 0.8', '红 1.0']]);
  const carp = pickQuote(rows, { prodName: '鲤鱼', spec: '750g-1000g', name: '鲤鱼' });
  assert.deepEqual([carp.avg, carp.spec], [5.5, '750g-1000g']);
  assert.equal(pickQuote(rows, { prodName: '鲤鱼', spec: '活鱼', name: '鲤鱼' }).avg, null);
  assert.match(pickQuote(rows, { prodName: '秋葵', name: '秋葵' }).reason, /没有品名「秋葵」/);
  // 筐装报价不算按斤报价，鸡蛋只认斤的那条。
  assert.equal(pickQuote(rows, { prodName: '鸡蛋', name: '鸡蛋' }).avg, 3.92);
});

test('洋葱 → 葱头、鲤鱼 → 750g-1000g 的映射走 xinfadiQuote；找不到时 avg 为空而不是估一个', async () => {
  calls = [];
  const onion = await xinfadiQuote({ 食物名称: '洋葱' }, { date: '2026-12-03', fetchImpl: stub([rows]), ...fast });
  assert.deepEqual([onion.avg, onion.prodName, onion.spec, onion.date], [0.8, '葱头', '黄', '2026-12-03']);
  const carp = await xinfadiQuote({ 食物名称: '鲤鱼' }, { date: '2026-12-03', fetchImpl: stub([rows]), ...fast });
  assert.equal(carp.avg, 5.5);
  const okra = await xinfadiQuote({ 食物名称: '秋葵' }, { date: '2026-12-03', fetchImpl: stub([rows]), ...fast });
  assert.deepEqual([okra.avg, okra.date], [null, null]);
  assert.match(okra.reason, /秋葵/);
});

test('查价渠道：生鲜走新发地、包装食品走抖音、自制熟食无渠道；主人购入价和已有北京来源的条目不再查', () => {
  const channel = (entry) => priceChannel({ 食物名称: entry[0], 每份单位: entry[1], 品牌或规格: entry[2] });
  assert.deepEqual([channel(['洋葱', 'g']), channel(['鸡蛋', '个']), channel(['蓝莓', 'g']), channel(['鸡胸肉', 'g']), channel(['螺丝椒', 'g', '同青椒']), channel(['鸡蛋', '个', '带壳约63g/个'])], ['xinfadi', 'xinfadi', 'xinfadi', 'xinfadi', 'xinfadi', 'xinfadi']);
  assert.deepEqual([channel(['草莓', 'g']), channel(['羊肉', 'g']), channel(['土豆', 'g'])], ['xinfadi', 'xinfadi', 'xinfadi']);
  assert.deepEqual([channel(['生可可粉', 'g']), channel(['紫苏籽油', 'g']), channel(['真空免煮水果甜玉米段', '段', '单段带芯']), channel(['糖学友咸乳酪夹心餐包', '个', '48g/个']), channel(['美式咖啡', 'g'])], ['douyin', 'douyin', 'douyin', 'douyin', 'douyin']);
  assert.equal(channel(['杂粮饭（熟）', 'g']), 'douyin');
  const priceRows = [
    { 食物名称: '洋葱', 市场或渠道: '武汉白沙洲农副产品市场（武汉市农业农村局公示）' },
    { 食物名称: '豆角王', 市场或渠道: '北京新发地（爱查询 · 2026-12-02 报价）' },
    { 食物名称: '豆角王', 市场或渠道: '武汉白沙洲农副产品市场（武汉市农业农村局公示）' },
  ];
  // 武汉价不是北京价，要重查；已有新发地行的不再查；主人自己记的购入价（没有行情行）是权威；没价的要查。
  assert.equal(needsBeijingPrice({ 食物名称: '洋葱', '最近购入价（元）': 1.4 }, priceRows), true);
  assert.equal(needsBeijingPrice({ 食物名称: '豆角王', '最近购入价（元）': 3.1 }, priceRows), false);
  assert.equal(needsBeijingPrice({ 食物名称: '鸡蛋', '最近购入价（元）': 4 }, priceRows), false);
  assert.equal(needsBeijingPrice({ 食物名称: '鲤鱼', '最近购入价（元）': null }, priceRows), true);
  // 价格记录里已有主人实购行时，主人购入价是权威，不再查行情覆盖。
  assert.equal(needsBeijingPrice({ 食物名称: '鸡蛋', '最近购入价（元）': 4.3 }, [{ 食物名称: '鸡蛋', 市场或渠道: '主人实购', 来源: ['主人购入'] }]), false);
  // 京东、京东商城、什么值得买、逛丢均视为已核过的可用渠道，不重复查。
  assert.equal(needsBeijingPrice({ 食物名称: '纳豆', '最近购入价（元）': 29.9 }, [{ 食物名称: '纳豆', 市场或渠道: '京东（燕京纳豆）' }]), false);
  assert.equal(needsBeijingPrice({ 食物名称: '全脂牛奶（通用）', '最近购入价（元）': 41.27 }, [{ 食物名称: '全脂牛奶（通用）', 市场或渠道: '京东商城（伊利）' }]), false);
  assert.equal(needsBeijingPrice({ 食物名称: '酸奶', '最近购入价（元）': 19.8 }, [{ 食物名称: '酸奶', 市场或渠道: '什么值得买（伊利）' }]), false);
});

test('价格记录行与常吃食物更新：新发地按元/500g、净重 500；抖音按整包价与包装；幂等键按食物+日期+渠道', async () => {
  const onion = { record_id: 'recOnion', 食物名称: '洋葱' };
  const quote = await xinfadiQuote(onion, { date: '2026-12-03', fetchImpl: stub([rows]), ...fast });
  const fields = priceRecordFields(onion, quote);
  assert.deepEqual([fields['食物名称'], fields['常吃食物'], fields['记录日期'], fields['单价（元/500g）'], fields['原价（元/公斤）'], fields['来源']], ['洋葱', [{ id: 'recOnion' }], '2026-12-03T00:00:00+08:00', 0.8, 1.6, ['网络行情']]);
  assert.equal(fields['市场或渠道'], '北京新发地农产品批发市场官网（xinfadi.com.cn） · 2026-12-03 报价');
  assert.match(fields['备注'], /公示品名「葱头」规格「黄」：最低 0.75 \/ 平均 0.8 \/ 最高 0.85 元\/斤；同品名其他规格：红 1.0/);
  assert.deepEqual(catalogPriceFields(quote), { '最近购入价（元）': 0.8, '包装净重（g）': 500 });
  const oil = { record_id: 'recOil', 食物名称: '紫苏籽油' };
  const douyin = douyinQuote(oil);
  assert.deepEqual([douyin.avg, douyin.date], [66.46, '2026-11-23']);
  const oilFields = priceRecordFields(oil, douyin);
  assert.deepEqual([oilFields['单价（元/500g）'], oilFields['原价（元/公斤）'], oilFields['市场或渠道']], [66.46, 132.92, '抖音商城（戈壁工坊 100% 纯正有机紫苏籽油 500 ml · 什么值得买 2026-11-23 爆料） · 2026-11-23']);
  assert.match(oilFields['备注'], /密度按 0.93 .*https:\/\/www\.smzdm\.com\/p\/186648352\//);
  assert.deepEqual(catalogPriceFields(douyin), { '最近购入价（元）': 61.81, '包装净重（g）': 465 });
  const corn = douyinQuote({ 食物名称: '真空免煮水果甜玉米段' });
  assert.deepEqual(catalogPriceFields(corn), { '最近购入价（元）': 29.9, '包装净重（g）': 1000, '包装份数': 10 });
  const cocoa = douyinQuote({ 食物名称: '生可可粉' });
  assert.deepEqual([cocoa.avg, cocoa.date], [100.59, '2026-12-28']);
  assert.deepEqual(catalogPriceFields(cocoa), { '最近购入价（元）': 51.3, '包装净重（g）': 255 });
  const unknown = douyinQuote({ 食物名称: '未登记零食' });
  assert.deepEqual([unknown.avg, unknown.date], [null, null]);
  assert.match(unknown.reason, /没有核过的同款价/);
  const grain = douyinQuote({ 食物名称: '杂粮饭（熟）' });
  assert.deepEqual([grain.avg, grain.date], [3.43, '2026-12-28']);
  assert.deepEqual(priceRecordFields({ record_id: 'recRice', 食物名称: '杂粮饭（熟）' }, grain)['来源'], ['估算']);
  const milk = douyinQuote({ 食物名称: '全脂牛奶（通用）' });
  assert.deepEqual([milk.avg, catalogPriceFields(milk)], [3.44, { '最近购入价（元）': 41.27, '包装净重（g）': 6000 }]);
  assert.equal(hasPriceRecord([{ 食物名称: '洋葱', 记录日期: '2026-12-03T00:00:00.000+08:00', 市场或渠道: fields['市场或渠道'] }], fields), true);
  assert.equal(hasPriceRecord([{ 食物名称: '洋葱', 记录日期: '2026-12-02T00:00:00.000+08:00', 市场或渠道: fields['市场或渠道'] }], fields), false);
  // UTC Z 时间按上海时区解析日期：2026-12-02T16:00:00.000Z === 2026-12-03 00:00 +08:00。
  assert.equal(hasPriceRecord([{ 食物名称: '洋葱', 记录日期: '2026-12-02T16:00:00.000Z', 市场或渠道: fields['市场或渠道'] }], fields), true);
  assert.equal(priceKey({ 食物名称: '洋葱', 记录日期: '2026-12-02T16:00:00.000Z', 市场或渠道: '新发地' }), '洋葱|2026-12-03|新发地');
  // pubDate 为空时不抛异常。
  assert.equal(await xinfadiLatestDate(stub([[{ prodName: '葱头', pubDate: null }]]), fast), null);
  assert.equal(pickQuote([{ prodName: '葱头', specInfo: '黄', lowPrice: '0.75', avgPrice: '0.8', highPrice: '0.85', unitInfo: '斤', pubDate: null }], { prodName: '葱头', name: '洋葱' }).date, null);
});
