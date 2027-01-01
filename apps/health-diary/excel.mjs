import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const scratchName = 'source.xlsx';

// 在工作目录里对 source.xlsx 跑 read-glucose.py（openpyxl），返回 { samples, exercises, meals }。
export async function parseGlucoseExcel(directory) {
  const python = process.env.SHANJIAN_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  try {
    const { stdout } = await run(python, [join(import.meta.dirname, 'read-glucose.py'), scratchName], {
      cwd: directory, env: { ...process.env, PYTHONUTF8: '1' }, windowsHide: true, timeout: 120000, maxBuffer: 32 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout);
    if (!Array.isArray(parsed.samples) || !Array.isArray(parsed.meals) || !Array.isArray(parsed.exercises)) throw new SyntaxError('结构不完整');
    return parsed;
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(`连续血糖 Excel 内容无法识别（${error.message}）。`);
    const reason = String(error.stderr || error.code || error.message).trim().split(/\r?\n/).at(-1);
    throw new Error(`连续血糖 Excel 读取失败（${reason}）。`);
  }
}
