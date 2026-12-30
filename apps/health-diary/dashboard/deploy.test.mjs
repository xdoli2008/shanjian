import assert from 'node:assert/strict';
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

test('windows prefers Git Bash derived from git executable over WSL bash', () => {
  const gitBash = 'D:\\devTools\\svn\\Git\\bin\\bash.exe';
  const result = findBash({
    platform: 'win32',
    env: { ProgramFiles: 'C:\\Program Files' },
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
      findGit: () => 'C:\\WINDOWS\\system32\\git.exe',
      exists: (p) => /system32|windowsapps/i.test(p),
    }),
    /未找到 Git Bash/,
  );
});

test('runDeploy forwards arguments and normalizes script path slashes', () => {
  const calls = [];
  const res = runDeploy(['--dry-run'], {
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
    args: ['D:/repo/apps/health-diary/dashboard/deploy.sh', '--dry-run'],
    opts: { stdio: 'inherit' },
  }]);
});
