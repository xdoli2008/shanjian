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
    const payload = JSON.stringify(parsed), temporary = `${path}.${randomUUID()}.tmp`;
    await mkdir(cacheDirectory, { recursive: true, mode: 0o700 });
    try {
      await writeFile(temporary, JSON.stringify({ version: 1, metadata, payload, sha256: digest(payload) }), { flag: 'wx', mode: 0o600 });
      await rename(temporary, path);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw new Error(`附件缓存写入失败（${error.code ?? error.message}）。请检查缓存目录权限后重试。`);
    }
  }
  return parsed;
}

export async function loadFeishuSource({ readRecords = records, readWorkbook = workbook, log = () => {},
  cacheDirectory = dashboardCacheDirectory, forceCold = process.env.SHANJIAN_DASHBOARD_COLD_RESTORE === '1',
} = {}) {
  const input = {};
  for (const [key, table] of Object.entries(tables)) {
    try { input[key] = await readRecords(table, null, []); }
    catch (error) { throw new Error(`读飞书「${table}」失败：${error.message}`); }
  }
  const files = new Map();
  for (const row of [...input.dayRows].sort((a, b) => String(a['日期'] ?? a['日记']).localeCompare(String(b['日期'] ?? b['日记'])))) {
    for (const file of row['血糖 Excel'] ?? []) {
      if (!/\.xlsx$/i.test(file.name ?? '')) continue;
      if (!file.file_token) throw new Error(`飞书血糖附件「${file.name}」缺少文件标识，请重新归档。`);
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
    if (!Number.isSafeInteger(Number(raw)) || Number(raw) !== (counts.get(date) ?? 0)) throw new Error(`飞书 ${date} 记录监测点数 ${raw}，附件恢复 ${counts.get(date) ?? 0} 点，请检查附件归档和日统计后重试。`);
  }
  input.samples = [...samples].sort((a, b) => a[0] - b[0]);
  input.events = [...events.values()].sort((a, b) => a.t - b.t);
  log(`飞书原件恢复完成：${files.size} 个附件，${samples.size} 个血糖采样，${events.size} 条运动事件。`);
  return input;
}
