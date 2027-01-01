// 跨模块共享纯工具函数：数值解析、舍入、上海时区日期与时刻格式化。
const shanghaiDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', dateStyle: 'short' });
const shanghaiClock = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const plainDate = /^\d{4}-\d{2}-\d{2}$/;
const naiveDateTime = /^(\d{4}-\d{2}-\d{2})[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

export function num(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}
export const knownNumber = num;

export const round = (value, digits = 1) => value == null || !Number.isFinite(value) ? null : Number(value.toFixed(digits));

// 安全提取上海时区日期（YYYY-MM-DD）：支持 Date、时间戳毫秒、纯日期字符串、无时区本地日期时间、
// 以及带 +08:00 或 UTC Z 偏移的 ISO 字符串，避免 .slice(0, 10) 在 UTC 字符串上产生跨日偏移。
export function shanghaiDateOf(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) return Number.isFinite(+value) ? shanghaiDate.format(value) : null;
  if (typeof value === 'number') return Number.isFinite(value) ? shanghaiDate.format(value) : null;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return null;
    if (plainDate.test(text)) return text;
    const naive = naiveDateTime.exec(text);
    if (naive) return naive[1];
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) ? shanghaiDate.format(parsed) : null;
  }
  return null;
}

export function localDay(at) {
  if (at == null) return null;
  if (typeof at === 'number') return Number.isFinite(at) ? shanghaiDate.format(at) : null;
  if (at instanceof Date) return Number.isFinite(+at) ? shanghaiDate.format(at) : null;
  return shanghaiDateOf(at);
}

export function localClock(at) {
  if (at == null) return null;
  if (typeof at === 'number' && !Number.isFinite(at)) return null;
  if (at instanceof Date && !Number.isFinite(+at)) return null;
  return shanghaiClock.format(at);
}
