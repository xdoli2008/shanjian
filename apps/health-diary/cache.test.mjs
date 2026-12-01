import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createDiaryCache } from './cache.mjs';

const date = '2026-11-28';
const sampleTime = Date.parse(`${date}T08:59:00+08:00`);
const activity = { note: '' };
const original = {
  days: [{ date, activity }], meals: [], purchases: [], warnings: [],
  workbooks: { source: { byDate: { [date]: [[sampleTime, 5.6]] }, exercises: [] } },
};

async function cacheFile(t) {
  const folder = await mkdtemp(join(tmpdir(), 'shanjian-cache-test-'));
  const file = join(folder, 'cache.json');
  t.after(async () => {
    await rm(file, { force: true });
    await rmdir(folder);
  });
  return () => file;
}

test('deduplicates the first visit, reuses curves and persists across restarts until Shanghai midnight', async (t) => {
  const location = await cacheFile(t);
  let time = Date.parse('2026-11-28T15:59:00Z');
  let reads = 0;
  const dependency = {
    location, now: () => time,
    syncDiary: async (cached) => {
      reads += 1;
      if (reads > 1) assert.deepEqual(cached, original.workbooks);
      return original;
    },
  };
  let store = createDiaryCache(dependency);
  const first = await Promise.all([store.load(), store.load(), store.load()]);
  assert.equal(reads, 1);
  assert.equal(first[0].today, date);
  assert.equal(first[0].sync.syncedAt, time);
  assert.deepEqual((await store.curve(date)).samples, [[sampleTime, 5.6]]);
  assert.deepEqual((await store.curve('2026-11-25')).samples, []);
  store = createDiaryCache(dependency);
  assert.deepEqual(await store.load(), first[0]);
  assert.equal(reads, 1);
  time = Date.parse('2026-11-28T16:00:00Z');
  assert.equal((await store.load()).today, '2026-11-29');
  assert.equal(reads, 2);
  await store.load(true);
  assert.equal(reads, 3);
});

test('keeps the last good snapshot if sync fails and only retries when asked that day', async (t) => {
  const location = await cacheFile(t);
  let time = Date.parse('2026-11-28T23:59:00+08:00');
  let attempts = 0;
  const dependency = {
    location, now: () => time,
    syncDiary: async () => {
      if (++attempts === 2) throw new Error('飞书网络不可用');
      return original;
    },
  };
  let store = createDiaryCache(dependency);
  const first = await store.load();
  time += 60000;
  const failed = await store.load();
  assert.equal(failed.today, '2026-11-29');
  assert.equal(failed.sync.error, '飞书网络不可用');
  assert.equal(failed.sync.syncedAt, first.sync.syncedAt);
  assert.deepEqual(failed.days, first.days);
  store = createDiaryCache(dependency);
  assert.deepEqual((await store.curve(date)).samples, [[sampleTime, 5.6]]);
  assert.equal((await store.load()).sync.error, failed.sync.error);
  assert.equal(attempts, 2);
  assert.equal((await store.load(true)).sync.error, null);
  assert.equal(attempts, 3);
});

test('cold-start failure does not sync on every page request', async (t) => {
  const location = await cacheFile(t);
  const syncDiary = t.mock.fn(async () => { throw new Error('离线'); });
  const dependency = { location, syncDiary, now: () => sampleTime };
  const store = createDiaryCache(dependency);
  await assert.rejects(store.load(), /离线/);
  await assert.rejects(createDiaryCache(dependency).load(), /离线/);
  await assert.rejects(store.curve(date), /离线/);
  assert.equal(syncDiary.mock.callCount(), 1);
  await assert.rejects(store.load(true), /离线/);
  assert.equal(syncDiary.mock.callCount(), 2);
});

test('daily glucose statistics are derived from cached curves on read without touching the stored snapshot', async (t) => {
  const path = await cacheFile(t);
  const appDay = { date, activity, glucose: { mean: 7.4, until: sampleTime, tir: 97.9, tar: null, tbr: null, swing: null, sd: null, cv: null } };
  const other = { date: '2026-11-27', glucose: { mean: 6.5, until: null, tir: 93.1, tar: 2, tbr: 0, swing: 5, sd: 1.1, cv: 16 } };
  const dependency = { location: path, now: () => sampleTime, syncDiary: async () => ({ ...original, days: [appDay, other] }) };
  const [computed, untouched] = (await createDiaryCache(dependency).load()).days;
  assert.deepEqual([computed.glucose.mean, computed.glucose.min, computed.glucose.max, computed.glucose.count], [5.6, 5.6, 5.6, 1]);
  assert.deepEqual([computed.glucose.tir, computed.glucose.tar, computed.glucose.tbr, computed.glucose.swing, computed.glucose.sd, computed.glucose.cv], [100, 0, 0, 0, 0, 0]);
  assert.equal(computed.glucose.until, sampleTime);
  assert.deepEqual(untouched, other);
  assert.equal(JSON.parse(await readFile(path(), 'utf8')).snapshot.days[0].glucose.tir, 97.9);
});

test('a confirmed meal patches the existing cache without running a full sync', async (t) => {
  const location = await cacheFile(t);
  const syncDiary = t.mock.fn(async () => original);
  const meal = { id: 'recMeal', date, samples: [], ate: sampleTime };
  const dependency = {
    location, now: () => sampleTime, syncDiary,
    writeMeal: async () => ({ id: meal.id, date }),
    confirmMeal: async () => ({ day: { date, activity, energy: 240 }, meal }),
  };
  const store = createDiaryCache(dependency);
  const before = await store.load();
  const saved = await store.save({});
  assert.equal(saved.diary.days[0].energy, 240);
  assert.equal(saved.diary.meals[0].id, meal.id);
  assert.equal(saved.diary.sync.syncedAt, before.sync.syncedAt);
  const reopened = await createDiaryCache(dependency).load();
  assert.equal(reopened.meals[0].id, meal.id);
  assert.equal(syncDiary.mock.callCount(), 1);
});

test('a confirmed purchase patches the existing cache without running a full sync', async (t) => {
  const location = await cacheFile(t);
  const syncDiary = t.mock.fn(async () => original);
  const item = { id: 'recBuy', date, item: '西兰花', category: '食材', amount: 6.5 };
  const dependency = { location, now: () => sampleTime, syncDiary, writePurchase: async () => item };
  const store = createDiaryCache(dependency);
  const before = await store.load();
  assert.deepEqual(before.purchases, []);
  const saved = await store.savePurchase({});
  assert.equal(saved.diary.purchases[0].id, item.id);
  assert.equal(saved.diary.sync.syncedAt, before.sync.syncedAt);
  const reopened = await createDiaryCache(dependency).load();
  assert.deepEqual(reopened.purchases, [item]);
  assert.equal(syncDiary.mock.callCount(), 1);
});
