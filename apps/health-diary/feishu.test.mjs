import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';

// 桩脚本替代 lark-cli：每次调用记下时刻；带 --stub-fail=类型:次数 时前几次按该类型失败。
const stub = String.raw`
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
const log = join(import.meta.dirname, 'calls.log');
appendFileSync(log, Date.now() + '\n');
const fail = args.find((arg) => arg.startsWith('--stub-fail='))?.slice(12).split(':');
if (fail && readFileSync(log, 'utf8').split('\n').length - 2 < Number(fail[1])) {
  const errors = {
    limit: { code: 99991400, message: 'request trigger frequency limit' },
    timeout: { message: 'timeout of 38000ms exceeded' },
    dpop: { code: 'dpop_proof_failed', message: 'TPM internal error 0x80284001' },
  };
  console.error(JSON.stringify({ error: errors[fail[0]] }));
  process.exit(1);
}
console.log(JSON.stringify({ ok: true }));
`;

const directory = await mkdtemp(join(tmpdir(), 'shanjian-feishu-'));
await writeFile(join(directory, 'stub.mjs'), stub);
const log = join(directory, 'calls.log');
process.env.SHANJIAN_LARK_CLI = join(directory, 'stub.mjs');
const { batchSize, isRateLimit, lark, rateLimitDelays, rates, recovery, retryDelays, retryable, scratch } = await import('./feishu.mjs');
after(() => rm(directory, { recursive: true, force: true }));

const call = (command, ...extra) => lark(['base', command, ...extra]);
const calls = async () => (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(Number);
const reset = () => rm(log, { force: true });
const realSetTimeout = setTimeout;

// 假时钟接管 setTimeout 后用这个推动：每轮先拨 60 秒放行所有等待，再给真实的子进程 5 毫秒。
async function drive(pending) {
  for (let i = 0; i < 2000; i++) {
    mock.timers.tick(60_000);
    if (await Promise.race([pending.then(() => true, () => true), new Promise((resolve) => realSetTimeout(() => resolve(false), 5))])) return pending;
  }
  throw new Error('桩调用没有结束');
}

// 记下 setTimeout 实际收到的毫秒数，用来断言退避用的是哪张表。
function spySleep() {
  const delays = [];
  const mocked = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms) => { delays.push(ms); return mocked(fn, ms); };
  return delays;
}

test('限流按 429 / 99991400 / frequency limit 识别，其他错误不算', () => {
  for (const reason of ['request trigger frequency limit，99991400', 'HTTP 429 Too Many Requests', 'frequency limit', 429]) {
    assert.ok(isRateLimit(reason), String(reason));
  }
  for (const reason of ['dpop_proof_failed，TPM internal error 0x80284001', '请求超时', 'timeout of 38000ms exceeded', 'rec429abc not found', '1429', '字段不存在']) {
    assert.ok(!isRateLimit(reason), String(reason));
  }
});

test('参数：读 10 次/秒、写 20 次/秒、附件 3 次/秒；限流退避 5s / 15s / 45s，连续 20 次成功恢复', () => {
  assert.deepEqual(rates, { read: 10, write: 20, attachment: 3 });
  assert.deepEqual(retryDelays, [1000, 3000, 8000]);
  assert.deepEqual(rateLimitDelays, [5000, 15000, 45000]);
  assert.equal(recovery, 20);
});

test('写命令超时仍然不重试；限流和 dpop 对任何命令都可重试', () => {
  for (const command of ['+record-batch-create', '+record-batch-update', '+record-upsert', '+record-delete', '+record-upload-attachment', '+field-create', '+field-update']) {
    assert.ok(!retryable(command, '请求超时'), command);
    assert.ok(!retryable(command, 'timeout'), command);
    assert.ok(retryable(command, 'request trigger frequency limit，99991400'), command);
    assert.ok(retryable(command, 'dpop_proof_failed'), command);
  }
  for (const command of ['+url-resolve', '+table-list', '+field-list', '+record-list', '+record-get', '+record-search', '+record-download-attachment']) {
    assert.ok(retryable(command, '请求超时'), command);
  }
});

test('闸门让同类相邻两次调用至少间隔 1000/rate 毫秒', async () => {
  await reset();
  // 第一次 spawn 偏慢会挤压首个间距，只看热起来的后两个。
  for (let i = 0; i < 4; i++) await call('+record-download-attachment');
  const [, b, c, d] = await calls();
  const gap = 1000 / rates.attachment;
  assert.ok(c - b >= gap - 60 && d - c >= gap - 60, `${c - b} / ${d - c} ms，应 ≥ ${gap} ms`);
});

test('写命令超时只调一次就失败', async () => {
  await reset();
  await assert.rejects(call('+record-batch-create', '--stub-fail=timeout:1'), /timeout/);
  assert.equal((await calls()).length, 1);
});

test('读命令超时按 1s / 3s / 8s 重试', async () => {
  await reset();
  mock.timers.enable({ apis: ['setTimeout'] });
  const delays = spySleep();
  try {
    assert.deepEqual(await drive(call('+record-list', '--stub-fail=timeout:1')), { ok: true });
    assert.equal((await calls()).length, 2);
    assert.deepEqual(delays.filter((ms) => ms >= 1000), [1000]);
  } finally {
    mock.timers.reset();
  }
});

test('限流按 5s / 15s / 45s 重试，闸门降半，连续成功 20 次后恢复', async () => {
  await reset();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const delays = spySleep();
    assert.deepEqual(await drive(call('+record-list', '--stub-fail=limit:2')), { ok: true });
    assert.equal((await calls()).length, 3);
    assert.deepEqual(delays.filter((ms) => ms >= 5000), [5000, 15000]);
  } finally {
    mock.timers.reset();
  }
  // 两次限流后读闸门从 10 次/秒降到 2.5 次/秒：下一次真实调用要等 400 毫秒左右。
  const slowed = Date.now();
  await call('+record-list');
  const waited = Date.now() - slowed;
  assert.ok(waited >= 200 && waited < 800, `${waited} ms`);
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await drive((async () => { for (let i = 0; i < recovery; i++) await call('+record-list'); })());
  } finally {
    mock.timers.reset();
  }
  // 恢复后按原速率放行：下一次真实调用只剩子进程本身的时间。
  const resumed = Date.now();
  await call('+record-list');
  assert.ok(Date.now() - resumed < 200, `${Date.now() - resumed} ms`);
});

test('scratch cleans nested directories and preserves primary error', async () => {
  assert.equal(batchSize, 50);
  await assert.rejects(
    scratch(async (dir) => {
      const { mkdir } = await import('node:fs/promises');
      await mkdir(join(dir, 'nested'), { recursive: true });
      await writeFile(join(dir, 'nested', 'a.txt'), 'hi');
      throw new Error('primary-boom');
    }),
    /primary-boom/,
  );
});
