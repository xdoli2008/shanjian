import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { addCrossMealFlags, dayOf, readCurve, readDiary, readMealUpdate, saveCatalogFood, saveMeal, savePurchase, withGlucoseStats } from './diary.mjs';
import { mergedSamples } from './glucose.mjs';
import { localBinding } from './feishu.mjs';

// 快照结构变更时递增，让旧缓存整体重新同步。
const version = 3;
const empty = () => ({ version, snapshot: null, attemptedDay: null, syncedAt: null, error: null });

// 缓存与导入锁、进度文件都放在 %LOCALAPPDATA%/Shanjian/HealthDiary/ 下。
export function stateDirectory() {
  const profile = process.env.LOCALAPPDATA || process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
  return join(profile, 'Shanjian', 'HealthDiary');
}

// 缓存按工作区绑定的 Base 链接分开存放，链接本身只留在 git 配置里。
export async function defaultCacheLocation() {
  const url = await localBinding();
  const source = createHash('sha256').update(url.origin + url.pathname.replace(/\/$/, '')).digest('hex');
  return join(stateDirectory(), source, 'cache.json');
}

export function createDiaryCache({
  location, now = Date.now, syncDiary = readDiary, writeMeal = saveMeal, confirmMeal = readMealUpdate, writePurchase = savePurchase,
}) {
  let ready;
  let file;
  let state = empty();
  let storageError = null;
  let refreshing;
  let queue = Promise.resolve();

  function initialize() {
    return ready ??= (async () => {
      file = await location();
      try {
        const next = JSON.parse(await readFile(file, 'utf8'));
        const diary = next?.snapshot;
        if (next?.version !== version || (diary !== null && (
          !Array.isArray(diary?.days) || !Array.isArray(diary.meals)
          || !diary.workbooks || !Array.isArray(diary.warnings) || !Array.isArray(diary.purchases)
        ))) throw new Error('文件损坏或版本不兼容');
        state = next;
      } catch (error) {
        if (error.code !== 'ENOENT') storageError = `本机缓存读取失败（${error.code || error.message}）。`;
      }
    })().catch((error) => {
      ready = undefined;
      throw error;
    });
  }

  function serialize(work) {
    const pending = queue.then(work);
    queue = pending.then(() => undefined, () => undefined);
    return pending;
  }

  async function commit(next) {
    state = next;
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(temporary, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
      await rename(temporary, file);
      storageError = null;
    } catch (error) {
      storageError = `本机缓存写入失败（${error.code || error.name}），关闭服务后可能需要重新同步。`;
      try {
        await rm(temporary, { force: true });
      } catch (cleanupError) {
        storageError += `临时文件清理失败（${cleanupError.code || cleanupError.name}）。`;
      }
    }
  }

  function snapshot() {
    if (state.snapshot) return state.snapshot;
    throw new Error([state.error || '本机还没有同步过健康日记，请点「刷新数据」。', storageError].filter(Boolean).join(' '));
  }

  function result() {
    const diary = snapshot();
    // 采样点统计在读取时从快照里的曲线算出，不落盘，和 report.mjs 用同一套函数。
    const days = diary.days.map((day) => withGlucoseStats(day, mergedSamples(day.date, diary.workbooks).samples));
    return {
      today: dayOf(now()), days, meals: addCrossMealFlags(diary.meals), catalog: diary.catalog ?? [],
      purchases: diary.purchases,
      sync: { syncedAt: state.syncedAt, error: state.error, storageError, warnings: diary.warnings },
    };
  }

  async function load(force = false) {
    await initialize();
    if (refreshing) return refreshing;
    if (!force && state.attemptedDay === dayOf(now())) return result();
    const pending = serialize(async () => {
      const attemptedDay = dayOf(now());
      let diary;
      try {
        diary = await syncDiary(state.snapshot?.workbooks);
      } catch (error) {
        await commit({ ...state, attemptedDay, error: error.message });
        return result();
      }
      await commit({ version, snapshot: diary, attemptedDay, syncedAt: now(), error: null });
      return result();
    });
    refreshing = pending.finally(() => { refreshing = undefined; });
    return refreshing;
  }

  async function curve(date) {
    await initialize();
    return readCurve(date, snapshot());
  }

  async function save(input) {
    await initialize();
    return serialize(async () => {
      const saved = await writeMeal(input);
      const { id, date } = saved;
      if (!state.snapshot) return { id, date, cacheError: '本机还没有健康日记缓存。' };
      try {
        const { day, meal } = await confirmMeal(saved);
        const current = state.snapshot;
        const next = {
          ...current, days: [...current.days.filter((item) => item.date !== date), day],
          meals: [...current.meals.filter((item) => item.id !== id), meal],
        };
        await commit({ ...state, snapshot: next });
        return { id, date, diary: result() };
      } catch (error) {
        return { id, date, cacheError: error.message };
      }
    });
  }

  async function saveFood(input) {
    await initialize();
    return serialize(async () => {
      const item = await saveCatalogFood(input);
      if (state.snapshot) {
        const catalog = (state.snapshot.catalog ?? []).filter((food) => food.id !== item.id);
        await commit({ ...state, snapshot: { ...state.snapshot, catalog: [...catalog, item] } });
      }
      return { item, diary: state.snapshot ? result() : null };
    });
  }

  async function savePurchase(input) {
    await initialize();
    return serialize(async () => {
      const item = await writePurchase(input);
      if (state.snapshot) {
        const purchases = state.snapshot.purchases.filter((purchase) => purchase.id !== item.id);
        await commit({ ...state, snapshot: { ...state.snapshot, purchases: [...purchases, item] } });
      }
      return { item, diary: state.snapshot ? result() : null };
    });
  }

  return { load, curve, save, saveFood, savePurchase };
}
