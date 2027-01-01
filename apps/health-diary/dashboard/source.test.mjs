import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadFeishuSource, tableFields } from './source.mjs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const t = Date.parse('2025-05-15T12:00:00+08:00');
function fixture({ count = 1, conflict = false, fail = false, missing = false, extraDayRows = [], attachments } = {}) {
  const calls = [];
  const logs = [];
  return {
    cacheDirectory: null,
    calls,
    logs,
    log: (msg) => logs.push(msg),
    readRecords: async (table, filter, projection) => {
      assert.deepEqual(projection, tableFields[table]);
      return table === '每日总览' ? [
        { record_id: 'day', 日期: '2025-05-15', '血糖监测点数': count,
          '血糖 Excel': missing ? [] : (attachments ?? [{ name: 'a.xlsx', file_token: 'a', size: 100 }, { name: 'b.xlsx', file_token: 'b', size: 200 }]) },
        ...extraDayRows,
      ] : [];
    },
    readWorkbook: async (row, token) => {
      calls.push([row, token]);
      if (fail) throw new Error('权限失效');
      return { samples: [[t, conflict && token === 'b' ? 7 : 6]], exercises: [{ start: t, end: t + 60000, name: '步行', energy: 5 }] };
    },
  };
}
test('reconstructs duplicate cloud attachments without local Excel or a prior cache', async () => {
  const source = fixture();
  const input = await loadFeishuSource(source);
  assert.deepEqual(input.samples, [[t, 6]]);
  assert.equal(input.events.length, 1);
  assert.equal(source.calls.length, 2);
});
test('reuses verified attachment cache, repairs corruption, and supports cold recovery', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shanjian-source-test-'));
  try {
    const source = { ...fixture(), cacheDirectory: directory };
    const cold = await loadFeishuSource(source);
    assert.equal(source.calls.length, 2);
    assert.deepEqual(await loadFeishuSource(source), cold);
    assert.equal(source.calls.length, 2);
    const [name] = await readdir(directory);
    const path = join(directory, name), item = JSON.parse(await readFile(path, 'utf8'));
    item.payload = item.payload.replace('步行', '跑步');
    await writeFile(path, JSON.stringify(item));
    assert.deepEqual(await loadFeishuSource(source), cold);
    assert.equal(source.calls.length, 3);
    assert.deepEqual(await loadFeishuSource({ ...source, forceCold: true }), cold);
    assert.equal(source.calls.length, 5);
    assert.equal((await readdir(directory)).length, 2);
    const otherBase = { ...source, cacheDirectory: join(directory, 'other-base') };
    await loadFeishuSource(otherBase);
    assert.equal(source.calls.length, 7);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test('stops on missing attachments, download failure, sample conflict or incomplete coverage', async () => {
  await assert.rejects(loadFeishuSource(fixture({ missing: true })), /没有血糖 Excel 附件/);
  await assert.rejects(loadFeishuSource(fixture({ fail: true })), /a.xlsx.*权限失效/);
  await assert.rejects(loadFeishuSource(fixture({ conflict: true })), /读数冲突/);
  await assert.rejects(loadFeishuSource(fixture({ count: 2 })), /记录监测点数 2，附件恢复 1 点/);
});
test('does not fall back after a table read error and rejects exercise conflicts', async () => {
  await assert.rejects(loadFeishuSource({ readRecords: async () => { throw new Error('未登录'); } }), /餐次记录.*未登录/);
  const source = fixture();
  const read = source.readWorkbook;
  source.readWorkbook = async (row, token) => {
    const parsed = await read(row, token);
    if (token === 'b') parsed.exercises[0].energy = 9;
    return parsed;
  };
  await assert.rejects(loadFeishuSource(source), /运动事件冲突/);
});

test('projects explicit allowlist fields and excludes sensitive raw-note columns', () => {
  assert.ok(!tableFields['个人档案'].includes('病情说明'));
  assert.ok(!tableFields['餐次记录'].includes('豆包原文或备注'));
  assert.ok(!tableFields['食物明细'].includes('备注'));
  assert.ok(!tableFields['常吃食物'].includes('来源和备注'));
  assert.ok(!tableFields['购物记录'].includes('备注'));
  assert.ok(tableFields['每日总览'].includes('数据来源和备注'));
  assert.ok(tableFields['每日总览'].includes('运动明细'));
});

test('allows screenshot-only days without Excel attachments by logging a warning instead of blocking', async () => {
  const source = fixture({
    extraDayRows: [{ record_id: 'day2', 日期: '2025-05-16', '血糖监测点数': 480, '血糖 Excel': [] }],
  });
  const input = await loadFeishuSource(source);
  assert.equal(input.samples.length, 1);
  assert.ok(source.logs.some((line) => line.includes('2025-05-16') && line.includes('纯截图日')));
});

test('deduplicates re-uploaded Excel attachments with identical name and size', async () => {
  const source = fixture({
    attachments: [
      { name: 'same.xlsx', file_token: 'tok1', size: 1234 },
      { name: 'same.xlsx', file_token: 'tok2', size: 1234 },
      { name: 'same.xlsx', file_token: 'tok3', size: 5678 },
    ],
  });
  await loadFeishuSource(source);
  assert.deepEqual(source.calls, [['day', 'tok1'], ['day', 'tok3']]);
});

test('degrades gracefully with a warning when cache write fails', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shanjian-source-badcache-'));
  const blockingFile = join(directory, 'not-a-dir');
  try {
    await writeFile(blockingFile, 'x', 'utf8');
    const source = { ...fixture({ attachments: [{ name: 'a.xlsx', file_token: 'a', size: 100 }] }), cacheDirectory: blockingFile };
    const input = await loadFeishuSource(source);
    assert.equal(input.samples.length, 1);
    assert.ok(source.logs.some((line) => line.includes('缓存写入失败') && line.includes('降级')));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
