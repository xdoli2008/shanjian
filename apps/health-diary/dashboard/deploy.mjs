// 跨平台启动 deploy.sh：在 Windows 上优先选用 Git Bash，避免命中 WSL（常见旧版 Node 导致 wrangler 报错）。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), 'deploy.sh');
const isWslBash = (path) => /[\\/](?:system32|sysnative|windowsapps)[\\/]bash\.exe$/i.test(path);

function findGitExecutable() {
  const result = spawnSync('where', ['git'], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0 || !result.stdout) return null;
  return result.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? null;
}

export function findBash({
  platform = process.platform,
  env = process.env,
  exists = existsSync,
  findGit = findGitExecutable,
} = {}) {
  if (platform !== 'win32') return 'bash';
  if (env.SHANJIAN_BASH) {
    if (!exists(env.SHANJIAN_BASH)) {
      throw new Error(`SHANJIAN_BASH 指向的文件不存在：${env.SHANJIAN_BASH}`);
    }
    return env.SHANJIAN_BASH;
  }

  const candidates = [];
  const gitPath = findGit();
  if (gitPath) {
    const gitRoot = dirname(dirname(gitPath));
    candidates.push(join(gitRoot, 'bin', 'bash.exe'), join(gitRoot, 'usr', 'bin', 'bash.exe'));
  }
  for (const base of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LocalAppData && join(env.LocalAppData, 'Programs')]) {
    if (base) candidates.push(join(base, 'Git', 'bin', 'bash.exe'));
  }

  const match = candidates.find((candidate) => !isWslBash(candidate) && exists(candidate));
  if (!match) {
    throw new Error('未找到 Git Bash（为避免命中 WSL 旧版 Node 导致 wrangler 报错，已跳过 system32\\bash.exe）。请安装 Git for Windows 或设置 SHANJIAN_BASH。');
  }
  return match;
}

export function runDeploy(argv = process.argv.slice(2), options = {}) {
  const bash = findBash(options);
  const target = (options.scriptPath ?? scriptPath).replaceAll('\\', '/');
  const spawn = options.spawn ?? spawnSync;
  return spawn(bash, [target, ...argv], { stdio: 'inherit' });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = runDeploy();
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
