import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rewriteSwing } from './fix-swing-text.mjs';

const legacy = '鱼跃安耐糖导出的连续血糖采样（3 分钟一格）：餐前 6.0@09:23；最高 8.1@11:01，升糖幅度 2.1，波动值 2.2（波动值算法待验证）。';

test('rewrites the legacy swing text to 餐后2h − 餐前 and leaves everything else alone', () => {
  assert.equal(rewriteSwing(legacy, 6, 7.4), '鱼跃安耐糖导出的连续血糖采样（3 分钟一格）：餐前 6.0@09:23；最高 8.1@11:01，升糖幅度 2.1，波动值 1.4（餐后2h − 餐前）。');
  assert.ok(rewriteSwing(legacy, 7.3, 6.1).endsWith('升糖幅度 2.1，波动值 -1.2（餐后2h − 餐前）。'));
  assert.ok(rewriteSwing(legacy, 6.1, 6.1).endsWith('升糖幅度 2.1，波动值 0.0（餐后2h − 餐前）。'));
  // 2h 或餐前缺测时写明具体缺项，非数字也按缺失处理，不瞎填。
  assert.match(rewriteSwing(legacy, 6.2, null), /波动值无法计算（2h 采样缺失）。$/);
  assert.match(rewriteSwing(legacy, null, 8.6), /波动值无法计算（餐前采样缺失）。$/);
  assert.match(rewriteSwing(legacy, null, null), /波动值无法计算（餐前与 2h 采样缺失）。$/);
  assert.match(rewriteSwing(legacy, 'bad', 8.6), /波动值无法计算（餐前采样缺失）。$/);
  assert.match(rewriteSwing(legacy, 6.2, 'NaN'), /波动值无法计算（2h 采样缺失）。$/);
  assert.ok(rewriteSwing(legacy, '6.0', '7.4').endsWith('波动值 1.4（餐后2h − 餐前）。'));
  // 旧管线里没写波动值的行按同口径补上一句。
  assert.equal(rewriteSwing('鱼跃安耐糖导出的连续血糖采样（3 分钟一格）：餐前 6.8@13:45。', 6.8, 7.9), '鱼跃安耐糖导出的连续血糖采样（3 分钟一格）：餐前 6.8@13:45；波动值 1.1（餐后2h − 餐前）。');
  // 已经是新口径、主人/APP 自己的文本、看不懂的写法都不动。
  assert.equal(rewriteSwing(legacy.replace('（波动值算法待验证）', '（餐后2h − 餐前）'), 6, 7.4), null);
  assert.equal(rewriteSwing('来源为用户提供的早餐血糖记录。\n餐前 08:58，5.6\n…原文升糖幅度 2.2，波动值 1.9。', 5.6, 7.5), null);
  assert.equal(rewriteSwing('鱼跃安耐糖导出的连续血糖采样（3 分钟一格）：餐前 6.0@09:23；波动值 1.4。', 6, 7.4), null);
  assert.equal(rewriteSwing('', 6, 7.4), null);
});
