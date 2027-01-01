// 把旧导入管线写进餐次记录「血糖采样详情」的「波动值 X（波动值算法待验证）」改成新口径「餐后2h − 餐前」，
// 与 glucose.mjs mealReactions 的 swing 和飞书 2h变化 公式同口径；只改这一个文本字段，数字字段不动。
// 主人/APP 自己写的文本、新管线（来源：连续血糖 Excel）的行、已经改过的行都不碰。
// 用法：node apps/health-diary/fix-swing-text.mjs [--apply]   不带 --apply 只打印将改什么。
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { records, updateRecords } from './feishu.mjs';
import { num } from './utils.mjs';

const legacy = /^鱼跃安耐糖导出的连续血糖采样/;
const marker = /波动值 [-−\d.]+（波动值算法待验证）/;

// 返回改写后的文本；不需要改（不是旧管线、已改过、或看不懂的写法）返回 null。
export function rewriteSwing(text, pre, post) {
  if (!legacy.test(text) || /（餐后2h − 餐前）|波动值无法计算/.test(text)) return null;
  if (!marker.test(text) && /波动值/.test(text)) return null;
  const preValue = num(pre);
  const postValue = num(post);
  const value = preValue == null && postValue == null ? '波动值无法计算（餐前与 2h 采样缺失）'
    : preValue == null ? '波动值无法计算（餐前采样缺失）'
    : postValue == null ? '波动值无法计算（2h 采样缺失）'
    // Number(...).toFixed(1) 既去掉 -0.0，也把 0 显示成 0.0。
    : `波动值 ${(Number((postValue - preValue).toFixed(1)) || 0).toFixed(1)}（餐后2h − 餐前）`;
  return marker.test(text) ? text.replace(marker, value) : text.replace(/。?\s*$/, `；${value}。`);
}

async function main() {
  const apply = process.argv.includes('--apply');
  const rows = await records('餐次记录', null, ['餐次名称', '餐前血糖', '餐后2h', '2h采样时间', '血糖采样详情']);
  const updates = {};
  for (const row of rows) {
    const next = rewriteSwing(String(row['血糖采样详情'] ?? ''), row['餐前血糖'], row['餐后2h']);
    if (!next) continue;
    console.log(`${row['餐次名称']} ${row.record_id}（餐前 ${row['餐前血糖']}，2h ${row['餐后2h']}，2h采样时间 ${row['2h采样时间'] ?? '空'}）\n  旧：${row['血糖采样详情']}\n  新：${next}`);
    updates[row.record_id] = { 血糖采样详情: next };
  }
  console.log(`\n${apply ? '已改' : '将改'} ${Object.keys(updates).length} 条`);
  if (apply && Object.keys(updates).length) await updateRecords('餐次记录', updates);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
