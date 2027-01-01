import { records, workbook, localBinding } from '../feishu.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

// 每次重新查询飞书表格和附件目录，只缓存不可变附件的解析结果。
// 不读取旧表格快照或 dashboard/data，飞书失败即停止构建。
const tables = {
  mealRows: '餐次记录', foodRows: '食物明细', dayRows: '每日总览',
  archiveRows: '食物升糖档案', glylogRows: '升糖记录',
  profileRows: '个人档案', catalogRows: '常吃食物', priceRows: '价格记录',
  weekRows: '周报', reportRows: '血糖报告', slotRows: '时段达标',
  curveRows: '餐后曲线采样', purchaseRows: '购物记录',
};
// 字段白名单投影：逐表只拉取 build.mjs 和 summary.mjs 实际读取的字段，不拉取病情说明/豆包原文/原备注等非展示敏感字段。
// 每日总览保留「数据来源和备注」与「运动明细」，用于提取白名单人体成分和运动指标（原文不进输出）。
export const tableFields = {
  餐次记录: [
    '进食时间', '计入日记', '餐次',
    '热量（kcal）', '碳水（g）', '蛋白质（g）', '脂肪（g）', '纤维（g）',
    '整餐热量录入（kcal）', '整餐碳水录入（g）', '整餐蛋白质录入（g）', '整餐脂肪录入（g）', '整餐纤维录入（g）',
  ],
  食物明细: [
    '所属餐次', '食物', '实际份量', '份量单位', '实际重量（g）',
    '热量（kcal）', '碳水（g）', '蛋白质（g）', '脂肪（g）', '纤维（g）', '本次成本（元）',
  ],
  每日总览: [
    '日期', '日记', '体重（kg）', '基础代谢（kcal）', '全天总消耗（kcal）', '饮食已记完整', '全天摄入（kcal）',
    '步数', '睡眠时长（分钟）', '活动时长（分钟）', '活动热量（kcal）', '活动次数', '运动明细',
    '腰围（cm）', '体脂率（%）', '心率（次/分钟）', '收缩压（mmHg）', '舒张压（mmHg）', '血氧（%）', '压力评分', '听音时长（分钟）',
    '血糖监测点数', '血糖 Excel', '数据来源和备注',
  ],
  食物升糖档案: [
    '食物名称', '观察次数', '幅度下限（mmol/L）', '幅度上限（mmol/L）', '幅度中位数（mmol/L）', '单一食物次数', '平均起峰（分钟）',
  ],
  升糖记录: [
    '食物名称', '记录日期', '餐次', '升糖幅度（mmol/L）', '起始血糖（mmol/L）', '峰值血糖（mmol/L）', '起峰时间（分钟）', '实测份量', '观察条件', '本餐其他食物',
  ],
  个人档案: [
    '身高（cm）', '目标体重（kg）', '起始体重（kg）', '性别', '出生年份', '基础代谢（kcal）', '活动系数', '当前体重（kg）',
  ],
  常吃食物: [
    '食物名称', '每份单位', '每份重量（g）', '每份成本（元）',
    '每100g能量（kcal）', '每100g碳水（g）', '每100g蛋白质（g）', '每100g脂肪（g）', '每100g膳食纤维（g）', '每100g钠（mg）', '营养资料来源',
  ],
  价格记录: ['食物名称', '记录日期', '单价（元/500g）'],
  周报: [
    '周起始日', '周结束日', '周均睡眠（分钟）', '周均清醒（分钟）', '日均步数', '步数合计',
    '日均活动时长（分钟）', '日均活动热量（kcal）', '周总消耗（kcal）', '日均站立次数',
    '运动天数', '达标天数', '运动次数', '运动总时长（分钟）', '运动消耗（kcal）',
  ],
  血糖报告: [
    '报告名称', '周期起', '周期止', 'TIR', 'GMI', '有效测量', '总测量',
    '平均值MG', '标准差SD', '变异系数CV', '最低值', '最高值', '最大波动LAGE',
    'TAR', 'TBR', '正常%', '偏高%', '偏低%', '非常高%', '非常低%',
    '餐前1h平均', '餐后1h平均', '餐后2h平均', '餐后3h平均', '早餐前1h平均',
  ],
  时段达标: ['报告名称', '时段', '正常%', '高血糖%', '低血糖%'],
  餐后曲线采样: ['跨餐采样（mmol/L）'],
  购物记录: ['物品', '日期', '分类', '数量', '金额（元）'],
};
const dayOf = (t) => new Date(t + 8 * 3600_000).toISOString().slice(0, 10);
const digest = (text) => createHash('sha256').update(text).digest('hex');
export async function dashboardCacheDirectory() {
  const url = await localBinding();
  const base = digest(url.origin + url.pathname.replace(/\/$/, ''));
  return join(process.env.LOCALAPPDATA || process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'Shanjian', 'HealthDiary', base, 'dashboard-attachments-v1');
}

async function cachedWorkbook({ cacheDirectory, forceCold, readWorkbook, token, file, log }) {
  const path = cacheDirectory ? join(cacheDirectory, `${digest(token)}.json`) : null;
  const metadata = JSON.stringify([file.name, file.size]);
  if (path && !forceCold) {
    try {
      const item = JSON.parse(await readFile(path, 'utf8'));
      if (item.version !== 1 || item.metadata !== metadata || typeof item.payload !== 'string' || digest(item.payload) !== item.sha256) throw new Error('缓存校验失败');
      const parsed = JSON.parse(item.payload);
      if (!Array.isArray(parsed.samples) || !Array.isArray(parsed.exercises)) throw new Error('缓存结构不完整');
      log(`已校验附件缓存 ${file.name}`);
      return parsed;
    } catch (error) {
      if (error.code !== 'ENOENT') log(`附件缓存「${file.name}」不可用（${error.code ?? error.message}），重新从飞书下载。`);
    }
  }
  const parsed = await readWorkbook(file.row, token);
  if (!Array.isArray(parsed?.samples) || !Array.isArray(parsed.exercises)) throw new Error('附件解析结果不完整');
  if (path) {
    const payload = JSON.stringify(parsed);
    const content = JSON.stringify({ version: 1, metadata, payload, sha256: digest(payload) });
    for (let attempt = 1; attempt <= 2; attempt++) {
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        await mkdir(cacheDirectory, { recursive: true, mode: 0o700 });
        await writeFile(temporary, content, { flag: 'wx', mode: 0o600 });
        await rename(temporary, path);
        break;
      } catch (error) {
        await unlink(temporary).catch(() => {});
        if (attempt === 1) {
          await new Promise((resolve) => setTimeout(resolve, 30));
          continue;
        }
        log(`警告：附件「${file.name}」缓存写入失败（${error.code ?? error.message}），已降级跳过缓存写入。`);
      }
    }
  }
  return parsed;
}

export async function loadFeishuSource({ readRecords = records, readWorkbook = workbook, log = () => {},
  cacheDirectory = dashboardCacheDirectory, forceCold = process.env.SHANJIAN_DASHBOARD_COLD_RESTORE === '1',
} = {}) {
  const input = {};
  for (const [key, table] of Object.entries(tables)) {
    try { input[key] = await readRecords(table, null, tableFields[table]); }
    catch (error) { throw new Error(`读飞书「${table}」失败：${error.message}`); }
  }
  const files = new Map();
  const seenSignature = new Set();
  const daysWithExcel = new Set();
  for (const row of [...input.dayRows].sort((a, b) => String(a['日期'] ?? a['日记'] ?? '').localeCompare(String(b['日期'] ?? b['日记'] ?? '')))) {
    const date = String(row['日期'] ?? row['日记'] ?? '').slice(0, 10);
    for (const file of row['血糖 Excel'] ?? []) {
      if (!/\.xlsx$/i.test(file.name ?? '')) continue;
      if (!file.file_token) throw new Error(`飞书血糖附件「${file.name}」缺少文件标识，请重新归档。`);
      if (date) daysWithExcel.add(date);
      if (files.has(file.file_token)) continue;
      if (file.size !== undefined && file.size !== null) {
        const signature = `${file.name}\0${file.size}`;
        if (seenSignature.has(signature)) continue;
        seenSignature.add(signature);
      }
      files.set(file.file_token, { row: row.record_id, name: file.name, size: file.size });
    }
  }
  if (!files.size) throw new Error('飞书「每日总览」没有血糖 Excel 附件，请先导入并归档原件。');
  const directory = typeof cacheDirectory === 'function' ? await cacheDirectory() : cacheDirectory;
  const samples = new Map(), events = new Map();
  for (const [token, file] of files) {
    let parsed;
    try { parsed = await cachedWorkbook({ cacheDirectory: directory, forceCold, readWorkbook, token, file, log }); }
    catch (error) { throw new Error(`恢复飞书血糖附件「${file.name}」失败：${error.message}`); }
    if (!Array.isArray(parsed.samples) || !Array.isArray(parsed.exercises)) throw new Error(`飞书血糖附件「${file.name}」内容不完整。`);
    for (const [t, v] of parsed.samples) {
      if (!Number.isSafeInteger(t) || !Number.isFinite(v) || v < 0) throw new Error(`飞书血糖附件「${file.name}」包含无效采样。`);
      if (samples.has(t) && samples.get(t) !== v) throw new Error(`飞书血糖附件在 ${new Date(t).toISOString()} 的读数冲突，请核对原件后重试。`);
      samples.set(t, v);
    }
    for (const e of parsed.exercises) {
      if (!Number.isSafeInteger(e.start) || (e.end !== null && (!Number.isSafeInteger(e.end) || e.end < e.start))) throw new Error(`飞书血糖附件「${file.name}」包含无效运动时间。`);
      const event = { t: e.start, end: e.end, name: e.name, energy: e.energy };
      if (events.has(e.start) && JSON.stringify(events.get(e.start)) !== JSON.stringify(event)) throw new Error(`飞书血糖附件在 ${new Date(e.start).toISOString()} 的运动事件冲突，请核对原件后重试。`);
      events.set(e.start, event);
    }
    log(`已恢复飞书附件 ${file.name}`);
  }
  if (!samples.size) throw new Error('飞书血糖附件没有采样，停止构建。');
  const counts = new Map();
  for (const t of samples.keys()) counts.set(dayOf(t), (counts.get(dayOf(t)) ?? 0) + 1);
  for (const row of input.dayRows) {
    const date = String(row['日期'] ?? row['日记'] ?? '').slice(0, 10);
    const raw = row['血糖监测点数'];
    if (raw === null || raw === undefined || raw === '') continue;
    const recovered = counts.get(date) ?? 0;
    if (!daysWithExcel.has(date) && !counts.has(date)) {
      log(`告警：飞书 ${date} 记录监测点数 ${raw}，但当日无关联血糖 Excel 附件（纯截图日），已跳过点数强一致校验。`);
      continue;
    }
    if (!Number.isSafeInteger(Number(raw)) || Number(raw) !== recovered) {
      throw new Error(`飞书 ${date} 记录监测点数 ${raw}，附件恢复 ${recovered} 点，请检查附件归档和日统计后重试。`);
    }
  }
  input.samples = [...samples].sort((a, b) => a[0] - b[0]);
  input.events = [...events.values()].sort((a, b) => a.t - b.t);
  log(`飞书原件恢复完成：${files.size} 个附件，${samples.size} 个血糖采样，${events.size} 条运动事件。`);
  return input;
}
