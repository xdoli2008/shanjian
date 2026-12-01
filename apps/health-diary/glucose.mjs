// 血糖采样统计：网页 dayView 与 report.mjs 共用同一套函数，同一天只出一组数。
export const target = [3.9, 10.0];

// 合并各附件里同一天的采样点；同一时刻读数冲突时该点留空。
export function mergedSamples(date, workbooks) {
  const samples = new Map();
  const conflicts = new Set();
  for (const source of Object.values(workbooks)) {
    for (const [at, value] of source.byDate[date] ?? []) {
      if (conflicts.has(at)) continue;
      if (samples.has(at) && samples.get(at) !== value) {
        conflicts.add(at);
        samples.delete(at);
      } else {
        samples.set(at, value);
      }
    }
  }
  return { samples: [...samples].sort(([a], [b]) => a - b), conflicts };
}

export function glucoseStats(samples) {
  if (!samples.length) return null;
  const values = samples.map(([, value]) => value);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const sd = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
  const share = (test) => (values.filter(test).length / values.length) * 100;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const at = (value) => samples.find(([, reading]) => reading === value)[0];
  return {
    mean, min, max, minAt: at(min), maxAt: at(max), count: values.length, sd, cv: mean ? (sd / mean) * 100 : null,
    tir: share((value) => value >= target[0] && value <= target[1]), tar: share((value) => value > target[1]),
    tbr: share((value) => value < target[0]), swing: max - min,
  };
}
