import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { findBash, runDeploy } from './deploy.mjs';

test('non-windows uses bash from PATH', () => {
  assert.equal(findBash({ platform: 'linux', env: {} }), 'bash');
  assert.equal(findBash({ platform: 'darwin', env: {} }), 'bash');
});

test('windows honors SHANJIAN_BASH override when present', () => {
  const custom = 'D:\\custom\\Git\\bin\\bash.exe';
  assert.equal(
    findBash({ platform: 'win32', env: { SHANJIAN_BASH: custom }, exists: (p) => p === custom }),
    custom,
  );
  assert.throws(
    () => findBash({ platform: 'win32', env: { SHANJIAN_BASH: custom }, exists: () => false }),
    /SHANJIAN_BASH 指向的文件不存在/,
  );
});

test('windows prefers Git Bash derived from git --exec-path (Scoop/Chocolatey shim compatible)', () => {
  const scoopBash = 'C:\\Users\\demo\\scoop\\apps\\git\\current\\bin\\bash.exe';
  const result = findBash({
    platform: 'win32',
    env: { ProgramFiles: 'C:\\Program Files' },
    findGitExecPath: () => 'C:\\Users\\demo\\scoop\\apps\\git\\current\\mingw64\\libexec\\git-core',
    findGit: () => 'C:\\Users\\demo\\scoop\\shims\\git.exe',
    exists: (p) => p === scoopBash,
  });
  assert.equal(result, scoopBash);
});

test('windows prefers Git Bash derived from git executable over WSL bash', () => {
  const gitBash = 'D:\\devTools\\svn\\Git\\bin\\bash.exe';
  const result = findBash({
    platform: 'win32',
    env: { ProgramFiles: 'C:\\Program Files' },
    findGitExecPath: () => null,
    findGit: () => 'D:\\devTools\\svn\\Git\\cmd\\git.exe',
    exists: (p) => p === gitBash || /system32/i.test(p),
  });
  assert.equal(result, gitBash);
});

test('windows skips WSL bash and fails clearly when Git Bash is missing', () => {
  assert.throws(
    () => findBash({
      platform: 'win32',
      env: { ProgramFiles: 'C:\\Program Files' },
      findGitExecPath: () => null,
      findGit: () => 'C:\\WINDOWS\\system32\\git.exe',
      exists: (p) => /system32|windowsapps/i.test(p),
    }),
    /未找到 Git Bash/,
  );
});

test('runDeploy forwards arguments and normalizes script and path argument slashes', () => {
  const calls = [];
  const res = runDeploy(['D:\\tmp\\dist', '--dry-run'], {
    platform: 'win32',
    env: { SHANJIAN_BASH: 'D:\\Git\\bin\\bash.exe' },
    exists: () => true,
    scriptPath: 'D:\\repo\\apps\\health-diary\\dashboard\\deploy.sh',
    spawn: (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      return { status: 0 };
    },
  });
  assert.equal(res.status, 0);
  assert.deepEqual(calls, [{
    cmd: 'D:\\Git\\bin\\bash.exe',
    args: ['D:/repo/apps/health-diary/dashboard/deploy.sh', 'D:/tmp/dist', '--dry-run'],
    opts: { stdio: 'inherit' },
  }]);
});

test('deploy.sh --dry-run parses nested }; JSON safely, emits security headers, and blocks privacy leaks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'shanjian-deploy-test-'));
  const bash = findBash();
  const script = join(import.meta.dirname, 'deploy.sh').replaceAll('\\', '/');
  const runDry = (distDir) => spawnSync(bash, [script, distDir.replaceAll('\\', '/'), '--dry-run'], { encoding: 'utf8', windowsHide: true });
  try {
    // 1. 合法页面（含 template.html 真实的带空格 window.__D = {...}、字符串内 }; 与正常英文变量名 recordedLabel）必须通过，并输出新增安全头。
    const okHtml = `<!doctype html><html><head></head><body><div data-sj-ref></div><script>const recordedLabel='ok';window.__D = {"days":[],"meta":{"first":"2025-05-15","last":"2025-05-15"},"noteText":"safe }; value"};</script><script>window.SJ={"catalog":[{"name":"a};b"}]};</script></body></html>`;
    await writeFile(join(dir, 'index.html'), okHtml, 'utf8');
    const ok = runDry(dir);
    assert.equal(ok.status, 0, ok.stderr || ok.stdout);
    assert.match(ok.stdout, /X-Content-Type-Options: nosniff/);
    assert.match(ok.stdout, /X-Frame-Options: DENY/);

    // 2. 在 }; 之后隐藏敏感字段（旧非贪婪正则会被绕过），新状态机必须拦截。
    const bypassHtml = `<!doctype html><html><head></head><body><div data-sj-ref></div><script>window.__D={"days":[],"x":"};","备注":"secret"};</script><script>window.SJ={"catalog":[]};</script></body></html>`;
    await writeFile(join(dir, 'index.html'), bypassHtml, 'utf8');
    const blocked1 = runDry(dir);
    assert.notEqual(blocked1.status, 0);
    assert.match(blocked1.stderr, /含非展示字段/);

    // 3. HTML 文本残留飞书域名或 ID 必须拦截。
    const leakHtml = `<!doctype html><html><head></head><body><div data-sj-ref>https://example.feishu.cn/base/bascn12345678</div><script>window.__D={"days":[]};</script><script>window.SJ={"catalog":[]};</script></body></html>`;
    await writeFile(join(dir, 'index.html'), leakHtml, 'utf8');
    const blocked2 = runDry(dir);
    assert.notEqual(blocked2.status, 0);
    assert.match(blocked2.stderr, /飞书域名残留/);
    assert.match(blocked2.stderr, /飞书标识符残留/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
