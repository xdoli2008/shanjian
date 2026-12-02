import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readFile, readdir, rmdir, unlink, writeFile, access, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
    '步数', '活动时长（分钟）', '活动热量（kcal）', '运动明细', '血糖 Excel', '运动后血糖（mmol/L）', '运动后血糖时间'],
  '餐次记录': ['餐次名称', '餐次', '记录类型', '进食时间', '所属日记', '热量（kcal）', '碳水（g）',
    '餐前血糖', '餐后1h', '餐后2h', '餐后3h', '餐后4h', '2h采样时间', '2h变化',
    '血糖采样详情', '跨餐时点', '下次进食时间', '豆包原文或备注'],
  '食物明细': ['食物', '所属餐次', '实际份量', '份量单位', '实际重量（g）',
    '热量（kcal）', '碳水（g）', '纤维（g）', '热量录入（kcal）', '碳水录入（g）', '本次成本（元）', '备注'],
  '常吃食物': ['食物名称', '品牌或规格', '每份单位', '每份重量（g）', '每份热量（kcal）', '每份碳水（g）',
    '每份纤维（g）', '来源和备注', '最近购入价（元）', '包装份数', '包装净重（g）',
    '配料表', '营养资料来源', '每100g能量（kcal）', '每100g蛋白质（g）', '每100g脂肪（g）',
    '每100g碳水（g）', '每100g膳食纤维（g）', '每100g钠（mg）'],
  '购物记录': ['物品', '日期', '分类', '金额（元）', '数量', '备注', '录入来源'],
};
const env = { ...process.env, LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1', LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1' };

async function installedCli() {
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

async function lark(args, cwd = root) {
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
      try {
        const { error: remote } = JSON.parse(error.stderr);
        if (remote) reason = [remote.message, remote.code].filter(Boolean).join('，');
      } catch (parseError) {
        if (!(parseError instanceof SyntaxError)) throw parseError;
        reason = error.stderr.split(/\r?\n/).find(Boolean) || reason;
      }
    }
    throw new Error(redact(`飞书 ${command} 失败（${reason}）。请检查网络与飞书登录后重试。`));
  }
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
  return ['base', command, '--base-token', token, '--table-id', tables.get(table), '--as', 'user'];
}

export async function scratch(work) {
  const directory = await mkdtemp(join(tmpdir(), 'shanjian-diary-'));
  try {
    return await work(directory);
  } finally {
    for (const name of await readdir(directory)) await unlink(join(directory, name));
    await rmdir(directory);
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

export async function createRecords(table, rows) {
  const args = await baseArgs('+record-batch-create', table);
  return scratch(async (directory) => {
    await writeFile(join(directory, 'records.json'), JSON.stringify({ create_records: rows }), 'utf8');
    const result = await lark([...args, '--json', '@records.json'], directory);
    if (!result.ok || result.data?.ignored_fields?.length || result.data?.record_id_list?.length !== rows.length) {
      throw new Error(`飞书「${table}」写入回执不完整。再次保存前会检查已写入的记录。`);
    }
    return result.data.record_id_list;
  });
}

export async function updateRecords(table, updates) {
  const args = await baseArgs('+record-batch-update', table);
  return scratch(async (directory) => {
    await writeFile(join(directory, 'records.json'), JSON.stringify({ update_records: updates }), 'utf8');
    const result = await lark([...args, '--json', '@records.json'], directory);
    if (!result.ok || result.data?.ignored_fields?.length) throw new Error(`飞书「${table}」更新回执不完整。`);
  });
}

export function updateRecord(table, id, fieldsToChange) {
  return updateRecords(table, { [id]: fieldsToChange });
}

// 附件追加到指定记录的字段；以文件所在目录为工作目录传相对路径，文件名里有中文也不受影响。
export async function uploadAttachment(table, id, field, file) {
  const args = await baseArgs('+record-upload-attachment', table);
  const result = await lark([...args, '--record-id', id, '--field-id', field, '--file', file.split(/[\\/]/).at(-1)], file.replace(/[\\/][^\\/]+$/, '') || '.');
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
  return { ...parsed, name: file.split(/[\\/]/).at(-1), size };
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
