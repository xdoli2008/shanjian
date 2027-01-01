import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, writeFile, access, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { parseGlucoseExcel, scratchName } from './excel.mjs';

const run = promisify(execFile);
const root = resolve(import.meta.dirname, '../..');
const fields = {
  '每日总览': ['日期', '日记', '饮食已记完整', '全天摄入（kcal）', '全天总消耗（kcal）', '热量缺口（kcal）', '体重（kg）', '称重时间',
    '血糖均值（mmol/L）', '血糖最低（mmol/L）', '血糖最高（mmol/L）', '血糖监测点数', '血糖统计截至',
    '血糖目标范围内比例（%）', 'TAR（%）', 'TBR（%）', '最大波动（mmol/L）', '标准差（mmol/L）', '变异系数（%）',
    '血糖最低时间', '血糖最高时间',
    '凌晨', '早餐前', '早餐后2h', '午餐前', '午餐后2h', '晚餐前', '晚餐后2h', '睡前',
    '步数', '活动时长（分钟）', '活动热量（kcal）', '运动明细', '血糖 Excel', '运动后血糖（mmol/L）', '运动后血糖时间', '数据来源和备注'],
  '餐次记录': ['餐次名称', '餐次', '记录类型', '进食时间', '所属日记', '热量（kcal）', '碳水（g）', '蛋白质（g）', '脂肪（g）', '纤维（g）',
    '整餐热量录入（kcal）', '整餐碳水录入（g）', '整餐蛋白质录入（g）', '整餐脂肪录入（g）', '整餐纤维录入（g）',
    '热量来源', '热量区间下限（kcal）', '热量区间上限（kcal）',
    '餐前血糖', '餐后1h', '餐后2h', '餐后3h', '餐后4h', '2h采样时间', '2h变化',
    '血糖采样详情', '跨餐时点', '下次进食时间', '豆包原文或备注'],
  '食物明细': ['食物', '所属餐次', '常吃食物', '实际份量', '份量单位', '实际重量（g）',
    '热量（kcal）', '碳水（g）', '蛋白质（g）', '脂肪（g）', '纤维（g）', '热量录入（kcal）', '碳水录入（g）',
    '蛋白质录入（g）', '脂肪录入（g）', '纤维录入（g）', '本次成本（元）', '估算方式', '备注'],
  '常吃食物': ['食物名称', '别名', '品牌或规格', '每份单位', '每份重量（g）', '每份热量（kcal）', '每份碳水（g）',
    '每份纤维（g）', '来源和备注', '最近购入价（元）', '包装份数', '包装净重（g）',
    '配料表', '营养资料来源', '每100g能量（kcal）', '每100g蛋白质（g）', '每100g脂肪（g）',
    '每100g碳水（g）', '每100g膳食纤维（g）', '每100g钠（mg）'],
  '购物记录': ['物品', '日期', '分类', '金额（元）', '数量', '备注', '录入来源'],
  '价格记录': ['食物名称', '常吃食物', '记录日期', '单价（元/500g）', '原价（元/公斤）', '来源', '市场或渠道', '备注'],
};
const env = { ...process.env, LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1', LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1' };

async function installedCli() {
  // 指定入口脚本（用当前 node 执行）时跳过查找：测试桩和锁定版本都走这里。
  if (process.env.SHANJIAN_LARK_CLI) return [process.execPath, process.env.SHANJIAN_LARK_CLI];
  if (process.platform !== 'win32') return ['lark-cli'];
  try {
    const { stdout } = await run('where.exe', ['lark-cli.cmd'], { cwd: root, windowsHide: true });
    for (const cmd of stdout.trim().split(/\r?\n/)) {
      const script = resolve(cmd, '../node_modules/@larksuite/cli/scripts/run.js');
      try {
        await access(script);
        return [process.execPath, script];
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  } catch (error) {
    if (error.code !== 1 && error.code !== 'ENOENT') throw error;
  }
  throw new Error('找不到飞书 CLI 的 npm 安装。请确认 lark-cli 已安装并在 PATH 中。');
}

const redact = (text) => String(text).replace(/https?:\/\/\S+/g, '[链接]').replace(
  /\b(?:u|t)-[A-Za-z0-9_-]{16,}\b/g, '[凭据]',
);

// 所有 lark-cli 调用排成一条队列，全局并发上限 1：Windows 上多个 lark-cli 同时用 TPM 做 DPoP 签名会报
// dpop_proof_failed（CNG ECDSA 0x80284001 TPM internal error），而且之后一段时间连串行调用也跟着失败。
let queue = Promise.resolve();
function serialize(work) {
  const pending = queue.then(work);
  queue = pending.then(() => undefined, () => undefined);
  return pending;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// 飞书多维表格频控（官方）：batch_create / batch_update / batch_delete 50 次/秒，list / search / batch_get / fields 20 次/秒，
// 附件接口未公开。这里取一半当安全线，附件更保守。只保证同类相邻两次调用至少间隔 1000/rate 毫秒，不做令牌桶；
// 闸门只在进程内生效，多个 worktree 各算各的。
export const rates = { read: 10, write: 20, attachment: 3 };
const attachments = new Set(['+record-upload-attachment', '+record-download-attachment']);
const reads = new Set(['+url-resolve', '+table-list', '+field-list', '+record-list', '+record-get', '+record-search', '+record-download-attachment']);
// 非限流错误沿用原来的指数退避；限流按飞书 60 秒窗口保守退避。
export const retryDelays = [1000, 3000, 8000];
export const rateLimitDelays = [5000, 15000, 45000];
// 命中限流就把该类闸门速率降半，连续成功这么多次再恢复；降到底也不慢于 1 次/秒，免得越退越死。
export const recovery = 20;
const slowest = 1000;
const gates = new Map();

function gateFor(command) {
  const kind = attachments.has(command) ? 'attachment' : reads.has(command) ? 'read' : 'write';
  if (!gates.has(kind)) gates.set(kind, { base: 1000 / rates[kind], interval: 1000 / rates[kind], next: 0, passed: 0 });
  return gates.get(kind);
}

// 在串行队列里紧挨着发起调用前取号：间隔按真实发出的时刻算，不会被排队时间稀释。
async function admit(command) {
  const gate = gateFor(command);
  const wait = gate.next - Date.now();
  if (wait > 0) await sleep(wait);
  gate.next = Date.now() + gate.interval;
}

function halve(command) {
  const gate = gateFor(command);
  gate.interval = Math.min(slowest, gate.interval * 2);
  gate.passed = 0;
}

function recover(command) {
  const gate = gateFor(command);
  if (++gate.passed < recovery) return;
  gate.passed = 0;
  gate.interval = gate.base;
  gate.next = Math.min(gate.next, Date.now() + gate.base);
}

export const isRateLimit = (reason) => /\b429\b|99991400|frequency limit/i.test(reason);
// DPoP/TPM 错误发生在本机签名阶段，请求没有发出，任何命令都可以重试；超时则请求可能已经到达飞书，
// 只重试只读命令，写命令交给上层的「先读后写」兜底，避免重复建行。
// 限流（429 / 99991400）是飞书明确拒收、没有处理这次请求，所以写命令重试也不会重复建行。
export function retryable(command, reason) {
  if (isRateLimit(reason) || /dpop|TPM/i.test(reason)) return true;
  return /超时|timeout/i.test(reason) && reads.has(command);
}

async function invoke(args, cwd) {
  const [binary, ...prefix] = await (cli ??= installedCli().catch((error) => {
    cli = undefined;
    throw error;
  }));
  const command = args[1];
  try {
    const { stdout } = await run(binary, [...prefix, ...args], { cwd, env, windowsHide: true, timeout: 38000, maxBuffer: 8 * 1024 * 1024 });
    return JSON.parse(stdout);
  } catch (error) {
    let reason = error.killed ? '请求超时' : (error.code ?? error.name);
    if (error.stderr) {
      let extra = null;
      try {
        const { error: remote } = JSON.parse(error.stderr);
        if (remote) extra = [remote.message, remote.code].filter(Boolean).join('，');
      } catch (parseError) {
        if (!(parseError instanceof SyntaxError)) throw parseError;
        extra = error.stderr.split(/\r?\n/).find(Boolean) || null;
      }
      if (extra) reason = error.killed ? `请求超时：${extra}` : extra;
    }
    const failure = new Error(redact(`飞书 ${command} 失败（${reason}）。请检查网络与飞书登录后重试。`));
    failure.reason = reason;
    throw failure;
  }
}

// 最多重试 3 次，仍失败才算失败；等待期间队列里的其他调用也一起等。限流走 rateLimitDelays 并把闸门降半，其余走 retryDelays。
export function lark(args, cwd = root) {
  return serialize(async () => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await admit(args[1]);
        const result = await invoke(args, cwd);
        recover(args[1]);
        return result;
      } catch (error) {
        const reason = error.reason ?? error.message;
        const limited = isRateLimit(reason);
        const delays = limited ? rateLimitDelays : retryDelays;
        if (attempt >= delays.length || !retryable(args[1], reason)) throw error;
        if (limited) halve(args[1]);
        await sleep(delays[attempt]);
      }
    }
  });
}

let cli;
let context;
let binding;
export function localBinding() {
  return binding ??= readBinding().catch((error) => {
    binding = undefined;
    throw error;
  });
}

async function readBinding() {
  let stdout;
  try {
    ({ stdout } = await run('git', ['config', '--local', '--get', 'shanjian.feishu-base-url'], { cwd: root, windowsHide: true }));
  } catch (error) {
    if (error.code === 1) throw new Error('当前工作区缺少飞书健康日记绑定。');
    throw error;
  }
  const url = new URL(stdout.trim());
  if (url.protocol !== 'https:' || !/(^|\.)(feishu\.cn|larksuite\.com)$/.test(url.hostname)) {
    throw new Error('工作区绑定需要使用飞书或 Lark 的 HTTPS 链接。');
  }
  return url;
}

async function connect() {
  const url = await localBinding();
  const resolved = await lark(['base', '+url-resolve', '--url', url.href, '--as', 'user']);
  const token = resolved.data?.base_token;
  if (!resolved.ok || !token) throw new Error('工作区绑定的链接无法解析为飞书多维表格。');
  const list = await lark(['base', '+table-list', '--base-token', token, '--as', 'user']);
  if (!list.ok) throw new Error('飞书表目录读取失败。');
  const tables = new Map(list.data.tables.map((table) => [table.name, table.id]));
  for (const name of Object.keys(fields)) {
    if (!tables.has(name)) throw new Error(`飞书健康日记缺少「${name}」表。`);
  }
  return { token, tables };
}

async function baseArgs(command, table) {
  const { token, tables } = await (context ??= connect().catch((error) => {
    context = undefined;
    throw error;
  }));
  const tableId = tables.get(table);
  if (!tableId) throw new Error(`飞书健康日记缺少「${table}」表。`);
  return ['base', command, '--base-token', token, '--table-id', tableId, '--as', 'user'];
}

export async function scratch(work) {
  const directory = await mkdtemp(join(tmpdir(), 'shanjian-diary-'));
  try {
    return await work(directory);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

export async function records(table, filter, projection = fields[table]) {
  const args = await baseArgs('+record-list', table);
  for (const field of projection) args.push('--field-id', field);
  if (filter) args.push('--filter-json', JSON.stringify({ logic: 'and', conditions: filter }));
  return scratch(async (directory) => {
    const result = [];
    let offset = 0;
    while (true) {
      const file = `rows-${offset}.ndjson`;
      const manifest = await lark([...args, '--offset', String(offset), '--format', 'ndjson', '--output', file], directory);
      const rows = await readFile(join(directory, file), 'utf8');
      for (const line of rows.split(/\r?\n/)) {
        if (line.trim()) result.push(JSON.parse(line));
      }
      if (manifest.has_more === false) return result;
      if (!Number.isSafeInteger(manifest.next_offset) || manifest.next_offset <= offset) {
        throw new Error(`飞书「${table}」分页不完整，请刷新重试。`);
      }
      offset = manifest.next_offset;
    }
  });
}

export const batchSize = 50;
function chunks(items, size = batchSize) {
  const result = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

export async function recordsByIds(table, ids, projection = fields[table]) {
  if (!ids.length) return [];
  const base = await baseArgs('+record-get', table);
  for (const field of projection) base.push('--field-id', field);
  const result = [];
  for (const batch of chunks(ids)) {
    const args = [...base];
    for (const id of batch) args.push('--record-id', id);
    const rows = await scratch(async (directory) => {
      await lark([...args, '--format', 'ndjson', '--output', 'rows.ndjson'], directory);
      const text = await readFile(join(directory, 'rows.ndjson'), 'utf8');
      return text.split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line));
    });
    result.push(...rows);
  }
  return result;
}

export async function createRecords(table, rows) {
  if (!rows.length) return [];
  const args = await baseArgs('+record-batch-create', table);
  const ids = [];
  for (const batch of chunks(rows)) {
    const created = await scratch(async (directory) => {
      await writeFile(join(directory, 'records.json'), JSON.stringify({ create_records: batch }), 'utf8');
      const result = await lark([...args, '--json', '@records.json'], directory);
      if (!result.ok || result.data?.ignored_fields?.length || result.data?.record_id_list?.length !== batch.length) {
        throw new Error(`飞书「${table}」写入回执不完整。再次保存前会检查已写入的记录。`);
      }
      return result.data.record_id_list;
    });
    ids.push(...created);
  }
  return ids;
}

export async function updateRecords(table, updates) {
  const entries = Object.entries(updates);
  if (!entries.length) return;
  const args = await baseArgs('+record-batch-update', table);
  for (const batch of chunks(entries)) {
    await scratch(async (directory) => {
      await writeFile(join(directory, 'records.json'), JSON.stringify({ update_records: Object.fromEntries(batch) }), 'utf8');
      const result = await lark([...args, '--json', '@records.json'], directory);
      if (!result.ok || result.data?.ignored_fields?.length) throw new Error(`飞书「${table}」更新回执不完整。`);
    });
  }
}

export function updateRecord(table, id, fieldsToChange) {
  return updateRecords(table, { [id]: fieldsToChange });
}

// 飞书把 +record-delete 列为高风险写，需要显式 --yes；导入只用它删去重时那条空的餐次行，调用方负责判定。
export async function deleteRecords(table, ids) {
  if (!ids.length) return;
  const base = await baseArgs('+record-delete', table);
  for (const batch of chunks(ids)) {
    const args = [...base];
    for (const id of batch) args.push('--record-id', id);
    const result = await lark([...args, '--yes']);
    if (!result.ok) throw new Error(`飞书「${table}」删除失败。`);
  }
}

// 附件追加到指定记录的字段；以文件所在目录为工作目录传相对路径，文件名里有中文也不受影响。
export async function uploadAttachment(table, id, field, file) {
  const args = await baseArgs('+record-upload-attachment', table);
  const fullPath = resolve(file);
  const result = await lark([...args, '--record-id', id, '--field-id', field, '--file', basename(fullPath)], dirname(fullPath));
  if (!result.ok) throw new Error(`飞书「${table}」附件上传失败。`);
  return result.data;
}

// 把本地 xlsx 复制进临时目录再解析；临时目录里的固定文件名不含路径信息，也不受中文名影响。
export async function parseGlucoseFile(file) {
  const { size } = await stat(file);
  const parsed = await scratch(async (directory) => {
    await copyFile(file, join(directory, scratchName));
    return parseGlucoseExcel(directory);
  });
  return { ...parsed, name: basename(file), path: file, size };
}

export function workbook(rowId, token) {
  return scratch(async (directory) => {
    const args = await baseArgs('+record-download-attachment', '每日总览');
    const result = await lark([...args, '--record-id', rowId, '--file-token', token, '--output', scratchName], directory);
    if (!result.ok) throw new Error('飞书血糖附件下载失败。');
    try {
      return await parseGlucoseExcel(directory);
    } catch (error) {
      throw new Error(`连续血糖 Excel 读取失败（${error.message}）。`);
    }
  });
}
