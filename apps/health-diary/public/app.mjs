import { clock, glucose, number, renderChart } from './charts.mjs';
import { dailyBudget, dailyLimit, dietCost, portionCost, servingCost } from './pricing.mjs';

const $ = (selector, root = document) => root.querySelector(selector);
const page = $('#page');
const mealsDialog = $('#meal-dialog');
const formDialog = $('#form-dialog');
const dayMs = 86400000;
const hourMs = 3600000;
const kinds = ['早餐', '午餐', '晚餐', '加餐'];
const purchaseCategories = ['食材', '主食', '零食', '饮料', '药品', '其他'];
const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const slotNames = ['凌晨', '早餐前', '早餐后 2 小时', '午餐前', '午餐后 2 小时', '晚餐前', '晚餐后 2 小时', '睡前'];
const kindStyle = ['breakfast', 'lunch', 'dinner', 'snack'];
const modes = { day: '日视图', week: '周视图', month: '月视图', catalog: '食品库' };
const paths = {
  day: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 3v4m8-4v4M4 10h16m-10 5h4m-4 3h4"/>',
  week: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 3v4m8-4v4M4 10h16m-12 5h8m-8 3h8"/>',
  month: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 3v4m8-4v4M4 10h16m-12 4h.01m4 0h.01m4 0h.01m-8 3h.01m4 0h.01m4 0h.01"/>',
  refresh: '<path d="M20 7v4h-4M4 17v-4h4"/><path d="M19.3 11A7.4 7.4 0 0 0 6 7m-1.3 6A7.4 7.4 0 0 0 18 17"/>',
  book: '<path d="M5 5a2 2 0 0 1 2-2h11a1 1 0 0 1 1 1v16H7a2 2 0 1 1 0-4h12M8 7h7m-7 4h5"/>',
  food: '<path d="M4 3v5a3 3 0 0 0 6 0V3M7 3v18M19 21V3a4 4 0 0 0-4 4v5h4"/>',
  catalog: '<path d="M4 8h16l-1.5 12h-13ZM8 8V6a4 4 0 0 1 8 0v2"/>',
  budget: '<rect x="4" y="6" width="16" height="13" rx="2"/><path d="M4 10h16M8 15h3"/>',
  glucose: '<path d="M3 12h5l2-5 4 10 2-5h5"/>',
  activity: '<circle cx="14.8" cy="4.4" r="1.8"/><path d="m5 21 4-4 1.5-5 2-4 3 4h4m-9-4-4 2m5 3 4 4v4"/>',
  weight: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 11a4 4 0 0 1 8 0"/><path d="m12 11 2-2"/>',
  breakfast: '<path d="M3 18h18m-16-3h14m-13 0a6 6 0 0 1 12 0M12 3v2M4 7l2 2m14-2-2 2"/>',
  lunch: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19m0-14-1.5 1.5m-11 11L5 19"/>',
  dinner: '<path d="M20.7 14.2A8.8 8.8 0 0 1 9.8 3.3a8.8 8.8 0 1 0 10.9 10.9Z"/>',
  snack: '<path d="M12 20c-3 0-6-4-6-8 0-4 3-5 6-3 3-2 6-1 6 3 0 4-3 8-6 8Zm0-11c0-3 1-4 4-5M11 8C10 5 8 4 6 5"/>',
  prev: '<path d="m14 6-6 6 6 6"/>', next: '<path d="m10 6 6 6-6 6"/>', close: '<path d="m6 6 12 12M18 6 6 18"/>',
};
const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name] ?? ''}</svg>`;
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const times = (value) => value == null ? '—' : clock(value);
const present = (value, unit) => value == null ? '—' : `${number(value)} ${unit}`;
const yuan = (value) => value == null ? '—' : `${value.toFixed(2)}`;
// 汇总类 mmol/L 指标固定 1 位小数；原始读数仍用 glucose()。
const mmol = (value) => value == null ? '—' : value.toFixed(1);
const unitYuan = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const dateMs = (date) => Date.parse(`${date}T00:00:00Z`);
const localMidnight = (date) => Date.parse(`${date}T00:00:00+08:00`);
const isoDay = (time) => new Date(time).toISOString().slice(0, 10);
const addDay = (date, days) => isoDay(dateMs(date) + days * dayMs);
const weekday = (date) => weekdays[new Date(dateMs(date)).getUTCDay()];
const dateLabel = (date, year = false) => {
  const [y, m, d] = date.split('-').map(Number);
  return `${year ? `${y} 年 ` : ''}${m} 月 ${d} 日`;
};
const short = (date) => date.slice(5).split('-').map(Number).join('/');
const search = new URL(location.href).searchParams;
let mode = Object.hasOwn(modes, search.get('view')) ? search.get('view') : 'day';
let date = search.get('date');
let initialMeal = search.get('meal');
let data;
let days = new Map();
let mealsByDate = new Map();
let purchasesByDate = new Map();
let selectedMeal;
let fetchCounter = 0;
let noticeTimer;
let visitedDay;
const shanghaiDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', dateStyle: 'short' });

for (const button of document.querySelectorAll('[data-view]')) {
  button.insertAdjacentHTML('afterbegin', icon(button.dataset.view));
  button.addEventListener('click', () => navigate(button.dataset.view, date));
}
$('.source-icon').innerHTML = icon('book');
$('#refresh').insertAdjacentHTML('afterbegin', icon('refresh'));
$('#refresh').addEventListener('click', () => { load(true); });
$('#create-meal').addEventListener('click', () => openForm());
$('#create-purchase').addEventListener('click', () => openPurchaseForm());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshAfterMidnight();
});

async function request(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || `请求失败（${response.status}）`);
    error.status = response.status;
    throw error;
  }
  return result;
}

function updateStatus(sync) {
  const node = $('#sync-status');
  const at = sync.syncedAt == null ? '' : `${short(shanghaiDay.format(sync.syncedAt))} ${clock(sync.syncedAt)}`;
  const warning = sync.error || sync.storageError || (sync.warnings.length ? '部分血糖附件未更新' : '');
  node.textContent = sync.error ? `同步失败 · 缓存 ${at}` : `${at ? `同步于 ${at}` : '本机缓存'}${warning ? ' · 有提示' : ''}`;
  node.title = [warning, ...sync.warnings].filter(Boolean).join('\n');
  node.classList.toggle('has-warning', Boolean(warning));
  node.hidden = false;
}

function applyDiary(incoming) {
  data = incoming;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !Number.isFinite(dateMs(date)) || isoDay(dateMs(date)) !== date) date = incoming.today;
  days = new Map(data.days.map((day) => [day.date, day]));
  mealsByDate = new Map();
  for (const meal of data.meals) {
    if (!mealsByDate.has(meal.date)) mealsByDate.set(meal.date, []);
    mealsByDate.get(meal.date).push(meal);
  }
  purchasesByDate = new Map();
  for (const item of data.purchases) {
    if (!purchasesByDate.has(item.date)) purchasesByDate.set(item.date, []);
    purchasesByDate.get(item.date).push(item);
  }
  $('#create-meal').disabled = false;
  $('#create-purchase').disabled = false;
  updateStatus(incoming.sync);
}

async function load(refresh = false) {
  const generation = ++fetchCounter;
  visitedDay = shanghaiDay.format(Date.now());
  $('#refresh').disabled = true;
  $('#main').setAttribute('aria-busy', 'true');
  try {
    const incoming = refresh ? await request('/api/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' } })
      : await request('/api/diary');
    if (generation !== fetchCounter) return;
    const oldToday = data?.today;
    applyDiary(incoming);
    visitedDay = incoming.today;
    if (oldToday && date === oldToday && incoming.today !== oldToday) date = incoming.today;
    showPage();
    const detailId = initialMeal || (mealsDialog.open && selectedMeal?.id);
    initialMeal = null;
    if (detailId && !formDialog.open) {
      if (data.meals.some((meal) => meal.id === detailId)) openMeal(detailId);
      else if (mealsDialog.open) mealsDialog.close();
    }
    if (incoming.sync.error) flash(`同步失败，继续显示上次缓存。 ${incoming.sync.error}`);
    else if (incoming.sync.storageError) flash(incoming.sync.storageError);
    else if (incoming.sync.warnings.length) flash('日记已同步，部分血糖附件未更新。可在曲线区查看原因。');
    else if (refresh) flash('飞书数据已刷新。');
    return true;
  } catch (error) {
    if (generation !== fetchCounter) return;
    if (data) flash(error.message);
    else page.innerHTML = `<section class="panel empty" role="alert">飞书数据读取失败。<p>${escape(error.message)}</p><button class="button" data-action="retry">重试</button></section>`;
    return false;
  } finally {
    if (generation === fetchCounter) {
      $('#refresh').disabled = false;
      $('#main').setAttribute('aria-busy', 'false');
    }
  }
}

function refreshAfterMidnight() {
  if (visitedDay !== shanghaiDay.format(Date.now()) && !$('#refresh').disabled) load();
}

function cachedCurve(dateKey) {
  return request(`/api/curve?date=${encodeURIComponent(dateKey)}`);
}

function flash(message) {
  const notice = $('#notice');
  notice.textContent = message;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 4800);
}

function navigate(view, day) {
  if (!data) return;
  refreshAfterMidnight();
  mode = view;
  date = day;
  showPage();
}

function range() {
  if (mode === 'day') return [date, date];
  if (mode === 'week') {
    const start = weekStart(date);
    return [start, addDay(start, 6)];
  }
  const start = `${date.slice(0, 7)}-01`;
  const first = new Date(dateMs(start));
  return [start, isoDay(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0))];
}

function shift(direction) {
  if (mode === 'day') return addDay(date, direction);
  const [start] = range();
  if (mode === 'week') return addDay(start, direction * 7);
  const first = new Date(dateMs(start));
  return isoDay(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + direction, 1));
}

const daysFrom = (start, end) => {
  const dates = [];
  for (let at = dateMs(start); at <= dateMs(end); at += dayMs) dates.push(isoDay(at));
  return dates;
};
const weekStart = (dateKey) => addDay(dateKey, -((new Date(dateMs(dateKey)).getUTCDay() + 6) % 7));

function knownSum(values) {
  const known = values.filter((value) => value != null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
}

const sumAmount = (items) => knownSum(items.map((item) => item.amount));

const dietOn = (dateKey) => mealsByDate.get(dateKey) ?? [];
const energyOn = (dateKey) => days.get(dateKey)?.energy ?? knownSum(dietOn(dateKey).map((meal) => meal.energy));

function metric(symbol, title, value, unit, explanation, text = false) {
  return `<article class="metric">
    <span class="metric-icon ${symbol}">${icon(symbol)}</span>
    <div><p class="metric-title">${title}</p><div class="metric-value"><strong${text ? ' class="is-text"' : ''}>${value}</strong>${unit ? `<span>${unit}</span>` : ''}</div>
    <p class="metric-note">${explanation}</p></div>
  </article>`;
}

function summary(dates) {
  if (mode === 'day') {
    const day = days.get(date);
    const diet = dietOn(date);
    const readings = day?.glucose;
    const mealCount = diet.length ? `已记录 ${diet.length} 餐` : '暂无餐次';
    const glucoseNote = readings?.min != null && readings?.max != null
      ? `范围 ${mmol(readings.min)}–${mmol(readings.max)}` : '按飞书日汇总';
    const budget = dailyBudget(diet, day?.complete);
    const weight = day?.weightKg;
    const weightNote = weight == null ? '无称重' : day.weighedAt == null ? '时间未记' : `称重 ${clock(day.weighedAt)}`;
    return `<div class="summary with-budget">
      ${metric('food', day?.complete ? '全天摄入' : '已记录摄入', number(energyOn(date)), 'kcal', mealCount)}
      ${metric('glucose', '当天血糖均值', mmol(readings?.mean), 'mmol/L', glucoseNote)}
      ${metric('activity', '活动时长', number(day?.activity.minutes), '分钟', day?.activity.steps == null ? '步数未记录' : `${number(day.activity.steps)} 步`)}
      ${metric('budget', '已知饮食成本', yuan(budget.cost), '元', `目标 &lt; ${dailyLimit} 元 · ${budget.status}`)}
      ${metric('weight', '体重', weight == null ? '未称重' : number(weight), weight == null ? '' : 'kg', weightNote, weight == null)}
    </div>`;
  }
  const energy = dates.map(energyOn);
  const means = dates.map((day) => days.get(day)?.glucose.mean).filter((value) => value != null);
  const active = dates.map((day) => days.get(day)?.activity.minutes);
  return `<div class="summary">
    ${metric('food', '已记录摄入', number(knownSum(energy)), 'kcal', `${energy.filter((value) => value != null).length} 天有热量记录`)}
    ${metric('glucose', '日均血糖的平均', mmol(means.length ? means.reduce((sum, value) => sum + value, 0) / means.length : null), 'mmol/L', `${means.length} 天有日均记录`)}
    ${metric('activity', '累计活动时长', number(knownSum(active)), '分钟', `${active.filter((value) => value != null).length} 天有活动记录`)}
  </div>`;
}

function mealNames(meal) {
  if (!meal.foods.length) return '暂无食物明细';
  const names = meal.foods.slice(0, 3).map((food) => escape(food.name)).join('、');
  return meal.foods.length > 3 ? `${names}等 ${meal.foods.length} 项` : names;
}

function mealList(meals) {
  const rows = [];
  for (const [index, type] of kinds.entries()) {
    const matching = meals.filter((meal) => meal.type === type);
    if (type === '加餐' && !matching.length) continue;
    const style = kindStyle[index];
    for (const meal of matching.length ? matching : [null]) {
      const inner = `<span class="meal-icon ${style}">${icon(style)}</span>
        <span><span class="meal-meta"><strong>${type}</strong>${meal?.ate == null ? '' : `<time>${clock(meal.ate)}</time>`}</span>
          <span class="meal-foods">${meal ? mealNames(meal) : '暂无记录'}</span></span>
        <span class="meal-cal">${number(meal?.energy)}${meal?.energy == null ? '' : '<small>kcal</small>'}</span>`;
      rows.push(meal ? `<button class="meal-row" data-meal="${escape(meal.id)}">${inner}</button>` : `<div class="meal-row is-empty">${inner}</div>`);
    }
  }
  return `<section class="panel" aria-label="餐次记录"><header class="panel-head"><h2>餐次记录</h2><span class="small">${meals.length} 餐</span></header>
    <div class="meal-list">${rows.join('')}</div></section>`;
}

function chartKey(labels) {
  return `<div class="chart-key">${labels.map(([label, style]) => `<span><i class="${style ?? ''}"></i>${label}</span>`).join('')}</div>`;
}

function errors(messages) {
  return messages.map((item) => `<p class="error" role="status">${escape(item)}</p>`).join('');
}

function activityInfo(exercises, note = '', activity = {}) {
  const after = activity.afterGlucose == null ? '' : `<p class="small">运动后血糖 ${glucose(activity.afterGlucose)} mmol/L${activity.afterAt == null ? ' · 时间未记' : ` · ${clock(activity.afterAt)}`}</p>`;
  if (!exercises.length && !note && !after) return '<p class="footnote">暂无活动明细。</p>';
  return `<div class="activity-list">${exercises.map((item) => `<div class="activity-line">
    <strong>${escape(item.name)}</strong><span>${times(item.start)}${item.end == null ? '' : `–${clock(item.end)}`}${item.energy == null ? '' : ` · ${number(item.energy)} kcal`}</span>
    ${item.comparison ? `<p>${item.comparison}</p>` : ''}</div>`).join('')}
    ${after}${note ? `<p class="small">${escape(note)}</p>` : ''}</div>`;
}

function purchasePanel() {
  const items = purchasesByDate.get(date) ?? [];
  const start = weekStart(date);
  const weekTotal = sumAmount(daysFrom(start, addDay(start, 6)).flatMap((key) => purchasesByDate.get(key) ?? []));
  return `<section class="panel" aria-label="购物花费"><header class="panel-head"><h2>购物花费</h2>
    <span class="small">当日 ${yuan(sumAmount(items))} 元 · 本周 ${yuan(weekTotal)} 元</span></header>
    ${items.length ? `<div class="activity-list">${items.map((item) => `<div class="activity-line">
      <strong>${escape(item.item)}</strong><span>${escape(item.category || '未分类')}${item.quantity ? ` · ${escape(item.quantity)}` : ''} · ¥${yuan(item.amount)}</span>
      ${item.note ? `<p>${escape(item.note)}</p>` : ''}</div>`).join('')}</div>` : '<p class="footnote">当天暂无花费记录。</p>'}
  </section>`;
}

// mmol/L 一位小数、百分比一位小数带 %，每项整体不换行。
function glucoseSummaryNote(summary) {
  if (!summary) return '';
  const percent = (value) => value == null ? null : `${value.toFixed(1)}%`;
  const point = (label, value) => value == null ? null : `${label} ${value}`;
  const parts = [
    summary.min == null ? null : `最低 ${mmol(summary.min)}${summary.minAt == null ? '' : `（${clock(summary.minAt)}）`}`,
    summary.max == null ? null : `最高 ${mmol(summary.max)}${summary.maxAt == null ? '' : `（${clock(summary.maxAt)}）`}`,
    point('TIR', percent(summary.tir)), point('TAR', percent(summary.tar)), point('TBR', percent(summary.tbr)),
    point('最大波动', summary.swing == null ? null : `${mmol(summary.swing)} mmol/L`),
    point('标准差', summary.sd == null ? null : `${mmol(summary.sd)} mmol/L`),
    point('变异系数', percent(summary.cv)),
  ].filter(Boolean);
  return parts.length ? `<p class="footnote">日汇总：${parts.map((part) => `<span class="nowrap">${part}</span>`).join(' · ')}</p>` : '';
}

function dailyPage() {
  const day = days.get(date);
  const slots = day?.slots ?? slotNames.map((label) => ({ label, value: null }));
  const glucoseStatus = day?.glucose.count ? `${number(day.glucose.count)} 个采样点${day.glucose.until ? ` · 截至 ${clock(day.glucose.until)}` : ''}` : 'mmol/L';
  return `<div class="day-columns"><div class="stack">
    ${mealList(dietOn(date))}
    ${purchasePanel()}
    <section class="panel"><header class="panel-head"><h2>活动记录</h2></header><div id="day-activity">${activityInfo([], day?.activity.note, day?.activity)}</div></section>
    </div><div class="stack">
      <section class="panel"><header class="panel-head"><h2>日内血糖</h2><span class="small">${glucoseStatus}</span></header>
        <div class="chart-area" id="day-plot"><p class="empty" role="status">正在读取采样…</p></div><div id="day-warnings" class="footnote" hidden></div></section>
      <section class="panel"><header class="panel-head"><h2>8 点血糖</h2><span class="small">mmol/L</span></header>
        <div class="slots">${slots.map(({ label, value }) => `<div class="slot ${value == null ? 'missing' : ''}"><span>${label}</span><strong>${glucose(value)}</strong></div>`).join('')}</div>
        ${slots.every((slot) => slot.value == null) ? '<p class="footnote">当天尚无 8 点血糖记录。单餐读数可在餐次详情查看。</p>' : ''}
        ${glucoseSummaryNote(day?.glucose)}
      </section>
    </div></div>`;
}

const isObserved = (day) => dietOn(day).length || days.has(day);

function calendar(start, dates) {
  const empty = (new Date(dateMs(start)).getUTCDay() + 6) % 7;
  const labels = [...weekdays.slice(1), weekdays[0]].map((caption) => `<span class="calendar-header">${caption}</span>`).join('');
  return `<section class="panel period-panel"><header class="panel-head"><h2>月历</h2><span class="small">点日期查看记录</span></header>
    <div class="calendar">${labels}${'<span></span>'.repeat(empty)}${dates.map((day) => {
      const count = dietOn(day).length;
      return `<button class="calendar-day ${isObserved(day) ? 'has-entry' : ''} ${day === data.today ? 'today' : ''}" data-date="${day}" aria-label="${dateLabel(day)}，${count} 餐">
        <strong>${Number(day.slice(-2))}</strong>${count ? `<small>${count} 餐</small>` : ''}</button>`;
    }).join('')}</div></section>`;
}

function periodPage(start, dates) {
  const shown = mode === 'week' ? dates : dates.filter(isObserved);
  return `<section class="panel period-panel"><header class="panel-head"><h2>每日血糖均值</h2><span class="small">mmol/L</span></header>
      <div class="chart-area" id="period-plot"></div></section>
    ${mode === 'month' ? calendar(start, dates) : ''}
    <section class="panel period-panel"><header class="panel-head"><h2>饮食记录</h2></header><div class="history">
    ${shown.length ? shown.map((day) => `<div class="history-row">
      <button class="button day-link" data-date="${day}">${short(day)}　${weekday(day)}</button>
      <div class="history-meals">${dietOn(day).length ? dietOn(day).map((meal) =>
        `<button class="history-meal" data-meal="${escape(meal.id)}"><strong>${escape(meal.type)}</strong><span>${mealNames(meal)}</span><small>${present(meal.energy, 'kcal')}</small></button>`,
      ).join('') : '<p class="small">暂无餐次记录</p>'}</div></div>`).join('') : '<p class="empty">本月暂无记录。</p>'}
    </div></section>`;
}

function showPage() {
  const url = new URL(location.href);
  url.searchParams.set('date', date);
  url.searchParams.set('view', mode);
  history.replaceState(null, '', url);
  for (const button of document.querySelectorAll('[data-view]')) {
    if (button.dataset.view === mode) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (mode === 'catalog') {
    showCatalog();
    return;
  }
  const [start, end] = range();
  const dates = daysFrom(start, end);
  const heading = mode === 'day' ? dateLabel(date, true) : mode === 'week' ? `${dateLabel(start)} – ${dateLabel(end)}` :
    `${start.slice(0, 4)} 年 ${Number(start.slice(5, 7))} 月`;
  const hint = mode === 'day' ? `${weekday(date)}${date === data.today ? ' · 今天' : ''}` :
    mode === 'week' ? `${start.slice(0, 4)} 年 · 周视图` : '月视图';
  page.innerHTML = `<div class="page-heading">
    <div><p class="period-hint">${hint}</p><h1>${heading}</h1></div>
    <div class="day-controls">
      <button class="button square" data-action="prev" aria-label="上一${{ day: '天', week: '周', month: '月' }[mode]}">${icon('prev')}</button>
      <input class="date-input" id="pick-date" type="date" value="${date}" aria-label="选择日期">
      <button class="button square" data-action="next" aria-label="下一${{ day: '天', week: '周', month: '月' }[mode]}">${icon('next')}</button>
      <button class="button" data-action="today">今天</button>
    </div></div>${summary(dates)}${mode === 'day' ? dailyPage() : periodPage(start, dates)}`;
  $('#pick-date').addEventListener('change', (event) => {
    if (event.target.value && event.target.validity.valid) navigate(mode, event.target.value);
  });
  if (mode === 'day') populateDay(date);
  else {
    const points = dates.map((key) => [dateMs(key), days.get(key)?.glucose.mean ?? null]);
    renderChart($('#period-plot'), { points, start: dateMs(start), end: dateMs(end), axis: (at) => short(isoDay(Math.round(at / dayMs) * dayMs)),
      label: '各日的日均血糖，单位 mmol/L', wide: true });
  }
}

function timedPoints(meals) {
  const points = new Map();
  for (const meal of meals) {
    for (const point of [...meal.samples, meal.extra].filter(Boolean)) {
      if (point.value == null || point.at == null) continue;
      points.set(`${point.at}:${point.value}`, [point.at, point.value, { ...point, label: `${meal.type} · ${point.label}`, peak: point === meal.extra }]);
    }
  }
  return [...points.values()].sort((a, b) => a[0] - b[0]);
}

async function populateDay(key) {
  const plot = $('#day-plot');
  const warning = $('#day-warnings');
  const activity = $('#day-activity');
  const samples = timedPoints(dietOn(key));
  const start = localMidnight(key);
  const end = start + dayMs;
  let result = { samples: [], exercises: [], warnings: [] };
  try {
    result = await cachedCurve(key);
  } catch (error) {
    result.warnings.push(error.message);
  }
  if (!plot.isConnected) return;
  const available = samples.filter(([at]) => at >= start && at < end);
  const continuous = result.samples.length > 0;
  const from = continuous || !available.length ? start : start + Math.floor((available[0][0] - start) / hourMs) * hourMs;
  const to = continuous || !available.length ? end : Math.min(end, Math.max(from + hourMs, start + Math.ceil((available.at(-1)[0] - start) / hourMs) * hourMs));
  const target = document.createElement('div');
  plot.replaceChildren(target);
  renderChart(target, {
    points: result.samples, samples: available, bands: result.exercises.filter((item) => item.end != null), start: from, end: to, gap: 12 * 60000,
    axis: (at) => at === end ? '24:00' : clock(at), timeAxis: true, label: '实际采样时间和血糖读数，单位 mmol/L',
  });
  const keys = [];
  if (continuous) keys.push(['连续血糖']);
  if (available.length) keys.push(['餐次采样', 'sample-dot']);
  if (result.exercises.some((item) => item.end != null) && (continuous || available.length)) keys.push(['运动时段', 'event-dot']);
  if (keys.length) plot.insertAdjacentHTML('beforeend', chartKey(keys));
  if (result.warnings.length) {
    warning.hidden = false;
    warning.innerHTML = errors(result.warnings);
  }
  activity.innerHTML = activityInfo(result.exercises, days.get(key)?.activity.note, days.get(key)?.activity);
}

function detailPanel(meal) {
  const foods = meal.foods;
  const cost = dietCost([meal]);
  const content = foods.length ? `<div class="table-wrap"><table><thead><tr><th>食物</th><th>份量</th><th>热量（kcal）</th><th>碳水（g）</th><th>成本（元）</th></tr></thead>
    <tbody>${foods.map((food) => {
      const amount = food.portion == null ? present(food.weight, 'g') :
        `${number(food.portion)} ${escape(food.unit)}${food.weight != null && food.unit !== 'g' ? `<small>约 ${number(food.weight)} g</small>` : ''}`;
      return `<tr><td><strong>${escape(food.name)}</strong>${food.note ? `<small>${escape(food.note)}</small>` : ''}</td><td>${amount}</td>
        <td>${number(food.energy)}</td><td>${number(food.carbs)}</td><td>${yuan(food.cost)}</td></tr>`;
    }).join('')}</tbody></table></div>` : '<p class="footnote">飞书里还没有逐项食物记录。</p>';
  const sampleStrip = `<div class="sample-strip">${meal.samples.map((point) => `<div class="slot ${point.crossed ? 'crossed' : ''}">
    <span>${point.label}</span><strong>${glucose(point.value)}</strong><span>${point.value == null ? '未记录' : point.at == null ? '时间未记' : clock(point.at)}${point.crossed && point.value != null ? ' · 跨餐' : ''}</span>
    </div>`).join('')}</div>`;
  return `<div class="dialog-head"><div><p class="small">${dateLabel(meal.date, true)} · ${meal.ate == null ? '进食时间未记' : clock(meal.ate)}</p>
    <h2 id="meal-title">${escape(meal.type || '餐次详情')}</h2></div>
    <button class="button square" data-action="close-detail" aria-label="关闭餐次详情">${icon('close')}</button></div>
    <div class="dialog-body">
      <div class="detail-total"><span>这一餐 <strong>${number(meal.energy)}</strong> kcal</span>
      <span>碳水 <strong>${number(meal.carbs)}</strong> g</span>
      <span>已知成本 <strong>${yuan(cost.cost)}</strong> 元</span></div>
      <section class="panel"><header class="panel-head"><h3>食物明细</h3><button class="button" data-action="append">补记食物</button></header>
      ${content}${meal.note ? `<p class="details-note">${escape(meal.note)}</p>` : ''}</section>
      <section class="panel"><header class="panel-head"><h3>餐前至餐后 4 小时</h3><span class="small">mmol/L</span></header>
      <div id="meal-plot" class="chart-area"><p class="empty" role="status">正在读取采样…</p></div>
      <div class="meal-activity"><h4>餐后窗口内的运动</h4><div id="meal-activity"><p class="footnote">正在读取运动记录…</p></div></div>
      ${sampleStrip}
      ${meal.change2h == null ? '' : `<p class="footnote">餐后 2 小时较餐前 ${signed(meal.change2h)} mmol/L</p>`}
      ${meal.detail ? `<details class="footnote"><summary>采样原文</summary><p class="details-note">${escape(meal.detail)}</p></details>` : ''}</section>
      <div id="meal-warnings" hidden></div>
    </div>`;
}

function signed(value) {
  const rounded = Number(value.toFixed(2));
  return `${rounded > 0 ? '+' : ''}${glucose(rounded)}`;
}

function openMeal(id) {
  const meal = data?.meals.find((item) => item.id === id);
  if (!meal) return;
  refreshAfterMidnight();
  selectedMeal = meal;
  const url = new URL(location.href);
  url.searchParams.set('meal', id);
  history.replaceState(null, '', url);
  mealsDialog.innerHTML = detailPanel(meal);
  if (!mealsDialog.open) mealsDialog.showModal();
  mealsDialog.scrollTop = 0;
  populateMeal(meal);
}

function compareExercise(item, raw, meal) {
  if (item.end == null) return '运动结束时间未记。';
  const before = raw.findLast(([at]) => at <= item.start && item.start - at <= 5 * 60000);
  const after = raw.find(([at]) => at >= item.end && at - item.end <= 5 * 60000);
  if (!before || !after) return '运动开始前或结束后 5 分钟内缺少连续血糖读数。';
  const ate = data.meals.some((other) => other.id !== meal.id && other.ate != null && other.ate >= before[0] && other.ate <= after[0]);
  return `${clock(before[0])} 为 ${glucose(before[1])}，${clock(after[0])} 为 ${glucose(after[1])} mmol/L。观察变化 ${signed(after[1] - before[1])} mmol/L。${ate ? '期间另有进食记录。' : ''}`;
}

async function populateMeal(meal) {
  const plot = $('#meal-plot', mealsDialog);
  const activity = $('#meal-activity', mealsDialog);
  const warning = $('#meal-warnings', mealsDialog);
  const startMeal = meal.ate;
  const fourHours = startMeal == null ? null : startMeal + 4 * hourMs;
  const latestSample = Math.max(...meal.samples.filter((point) => point.value != null && point.at != null).map(({ at }) => at), fourHours ?? 0);
  const dates = [meal.date];
  if (startMeal != null) {
    if ((meal.samples[0].at ?? startMeal - 5 * 60000) < localMidnight(meal.date)) dates.unshift(addDay(meal.date, -1));
    if (latestSample >= localMidnight(meal.date) + dayMs) dates.push(addDay(meal.date, 1));
  }
  const pulled = startMeal == null ? [] : await Promise.allSettled(dates.map(cachedCurve));
  if (!plot.isConnected) return;
  const messages = [];
  const sampleByTime = new Map();
  const exerciseByTime = new Map();
  for (const result of pulled) {
    if (result.status === 'rejected') {
      messages.push(result.reason.message);
      continue;
    }
    messages.push(...result.value.warnings);
    for (const [at, value] of result.value.samples) sampleByTime.set(at, value);
    for (const item of result.value.exercises) exerciseByTime.set(`${item.start}:${item.end}`, item);
  }
  const raw = [...sampleByTime].sort((a, b) => a[0] - b[0]);
  const start = startMeal == null ? 0 : Math.min(startMeal - 5 * 60000, meal.samples[0].at ?? Infinity);
  const end = startMeal == null ? 4 : latestSample;
  const exercises = [...exerciseByTime.values()].filter((item) => (item.end ?? item.start) >= startMeal && item.start <= fourHours).sort((a, b) => a.start - b.start);
  const continuous = raw.filter(([at]) => at >= start && at <= end);
  const discrete = meal.samples.map((point, index) => [
    startMeal == null ? index : point.at ?? startMeal + index * hourMs, point.value,
    { ...point, timeLabel: point.at == null ? '标称时点' : clock(point.at) },
  ]);
  const extra = meal.extra?.value != null && meal.extra.at >= start && meal.extra.at <= end ?
    [meal.extra.at, meal.extra.value, { ...meal.extra, timeLabel: clock(meal.extra.at), peak: true }] : null;
  const valid = discrete.filter(([at]) => at >= start && at <= end).sort((a, b) => a[0] - b[0]);
  const target = document.createElement('div');
  plot.replaceChildren(target);
  renderChart(target, {
    points: continuous.length ? continuous : valid, samples: [...(continuous.length ? valid : []), ...(extra ? [extra] : [])],
    bands: exercises.filter((item) => item.end != null), markers: meal.next == null ? [] : [{ at: meal.next, label: '下次进食' }],
    start, end, gap: continuous.length ? 12 * 60000 : 95 * 60000, wide: true,
    axis: startMeal == null ? (at) => at === 0 ? '餐前' : `${Math.round(at)}h` : clock, timeAxis: startMeal != null,
    label: '单餐血糖变化，单位 mmol/L，图后列出各时点读数',
  });
  const keys = [];
  if (continuous.length) keys.push(['连续血糖']);
  if (valid.some((sample) => sample[1] != null)) keys.push(['餐次采样', 'sample-dot']);
  if (extra) keys.push(['原文最高值']);
  if (exercises.some((item) => item.end != null) && (continuous.length || valid.some((sample) => sample[1] != null))) keys.push(['运动时段', 'event-dot']);
  if (meal.next != null && meal.next <= end && meal.next >= start) keys.push([`下次进食 ${clock(meal.next)}`, 'next-dot']);
  if (meal.samples.some((point) => point.crossed && point.value != null)) keys.push(['跨餐采样', 'cross-dot']);
  if (keys.length) plot.insertAdjacentHTML('beforeend', chartKey(keys));
  if (valid.some((sample) => sample[1] != null && sample[2].at == null) && startMeal != null) {
    plot.insertAdjacentHTML('beforeend', '<p class="chart-reading">未记录采样时间的读数按标称时点定位。</p>');
  }
  if (exercises.length) {
    activity.innerHTML = activityInfo(exercises.map((item) => ({ ...item, comparison: compareExercise(item, raw, meal) })))
      + '<p class="footnote">前后读数的差值用于回看，单次记录无法判断差值由运动造成。</p>';
  } else {
    activity.innerHTML = `<p class="footnote">${startMeal == null ? '进食时间未记，无法与运动时段对齐。' : '此餐后 4 小时内暂无带时间的运动记录。'}</p>`;
  }
  if (messages.length) {
    warning.hidden = false;
    warning.innerHTML = errors([...new Set(messages)]);
  }
}

function foodFields(index) {
  return `<fieldset data-item><legend>食物 ${index}</legend>
    ${data.catalog.length ? `<label>从食品库选<select name="catalog"><option value="">手动填写</option>
      ${data.catalog.map((item) => `<option value="${escape(item.id)}">${escape(item.name)}${item.brand ? ` · ${escape(item.brand)}` : ''}</option>`).join('')}</select></label>` : ''}
    <div class="form-row"><label>食物名称<input name="name" maxlength="100" required placeholder="例如 蒸鸡蛋"></label>
      <button class="button subtle" type="button" data-action="remove-item">移除</button></div>
    <div class="form-grid">
      <label>份量<input name="portion" type="number" inputmode="decimal" min="0" max="999999" step="any"></label>
      <label>单位<input name="unit" maxlength="16" placeholder="如 个"></label>
      <label>重量（g）<input name="weight" type="number" inputmode="decimal" min="0" max="999999" step="any"></label>
    </div><div class="form-grid two">
      <label>热量（kcal）<input name="energy" type="number" inputmode="decimal" min="0" max="999999" step="any"></label>
      <label>碳水（g）<input name="carbs" type="number" inputmode="decimal" min="0" max="999999" step="any"></label>
    </div><div class="form-grid two">
      <label>本次成本（元，可选）<input name="cost" type="number" inputmode="decimal" min="0" max="999999" step=".01"></label>
      <label>食物备注<input name="note" maxlength="400"></label>
    </div><p class="small" data-cost-preview hidden></p>
  </fieldset>`;
}

function mealFoodValues(row) {
  const get = (name) => row.querySelector(`[name="${name}"]`)?.value.trim() ?? '';
  const numeric = (name) => get(name) === '' ? null : Number(get(name));
  return { name: get('name'), catalogId: get('catalog'), portion: numeric('portion'), unit: get('unit'), weight: numeric('weight'),
    energy: numeric('energy'), carbs: numeric('carbs'), cost: numeric('cost'), note: get('note') };
}

function openForm(existing = undefined) {
  refreshAfterMidnight();
  const formDate = date === data.today ? shanghaiDay.format(Date.now()) : date;
  const time = clock(Date.now());
  const guessed = Number(time.slice(0, 2));
  const selected = guessed < 11 ? '早餐' : guessed < 15 ? '午餐' : '晚餐';
  formDialog.innerHTML = `<div class="dialog-head"><div><p class="small">保存到飞书健康日记</p><h2 id="form-title">${existing ? '补记食物' : '记录一餐'}</h2></div>
    <button class="button square" data-action="close-form" aria-label="关闭录入">${icon('close')}</button></div>
    <form class="dialog-body" id="meal-form">
    ${existing ? `<p class="small">${dateLabel(existing.date)} · ${escape(existing.type)}${existing.ate != null ? ` · ${clock(existing.ate)}` : ''}</p>` : `<div class="form-grid">
      <label>日期<input name="date" type="date" value="${formDate}" required></label>
      <label>进食时间<input name="time" type="time" value="${time}" required></label>
      <label>餐次<select name="type">${kinds.map((kind) => `<option ${kind === selected ? 'selected' : ''}>${kind}</option>`).join('')}</select></label>
    </div>`}
    <div class="form-items" id="form-items">${foodFields(1)}</div>
    ${existing ? '' : '<label>餐次备注<textarea name="meal-note" rows="2" maxlength="1000"></textarea></label>'}
    <p class="error" id="form-error" role="alert" hidden></p>
    <div class="form-end"><button class="button" type="button" data-action="add-item">＋ 添加食物</button>
      <button class="button primary" type="submit">保存到飞书</button></div></form>`;
  formDialog.showModal();
  formDialog.scrollTop = 0;
  const form = $('#meal-form', formDialog);
  form.addEventListener('input', (event) => {
    const row = event.target.closest('[data-item]');
    if (!row) return;
    const entry = data.catalog.find((item) => item.id === mealFoodValues(row).catalogId);
    if (event.target.name === 'catalog') {
      const name = $('[name="name"]', row);
      name.readOnly = Boolean(entry);
      if (entry) {
        name.value = entry.name;
        $('[name="unit"]', row).value = entry.unit;
      }
    }
    const preview = $('[data-cost-preview]', row);
    preview.hidden = !entry;
    if (!entry) return;
    const cost = portionCost(entry, mealFoodValues(row));
    preview.textContent = cost == null ? '份量或价格不足时，成本会留空。'
      : `本次预计 ¥${yuan(cost)}。留空时用保存时的库内价格。`;
  });
  const requestId = crypto.randomUUID();
  let retryPayload;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (form.dataset.sending) return;
    const values = new FormData(form);
    const foodRows = [...form.querySelectorAll('[data-item]')].map(mealFoodValues);
    const payload = retryPayload ?? { requestId, mealId: existing?.id, date: existing?.date ?? values.get('date'),
      time: values.get('time'), type: values.get('type'), note: values.get('meal-note'), foods: foodRows };
    const submit = $('[type="submit"]', form);
    const error = $('#form-error', form);
    if (foodRows.some((row) => !row.name)) {
      error.hidden = false;
      error.textContent = '请填写食物名称。';
      return;
    }
    form.dataset.sending = 'true';
    for (const control of form.elements) control.disabled = true;
    submit.textContent = '正在保存…';
    error.hidden = true;
    try {
      const saved = await request('/api/meals', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      formDialog.close();
      if (saved.diary) {
        applyDiary(saved.diary);
        navigate('day', saved.date);
        openMeal(saved.id);
        flash(saved.diary.sync.storageError || '已保存到飞书健康日记。');
      } else {
        flash(`已保存到飞书。缓存暂未更新，请点「刷新数据」。 ${saved.cacheError || ''}`);
      }
    } catch (failure) {
      retryPayload = failure.status === 400 || failure.status === 403 ? undefined : payload;
      error.hidden = false;
      error.textContent = retryPayload ? `${failure.message} 可用当前内容重试，已确认的项目会自动跳过。` : failure.message;
    } finally {
      delete form.dataset.sending;
      for (const control of form.elements) control.disabled = Boolean(retryPayload);
      submit.disabled = false;
      submit.textContent = retryPayload ? '重新保存' : '保存到飞书';
      if (!retryPayload) renumber();
    }
  });
  renumber();
}

function renumber() {
  const items = [...formDialog.querySelectorAll('[data-item]')];
  for (const [index, item] of items.entries()) {
    $('legend', item).textContent = `食物 ${index + 1}`;
    $('[data-action="remove-item"]', item).hidden = items.length < 2;
  }
  const add = $('[data-action="add-item"]', formDialog);
  if (add) add.disabled = items.length >= 40;
}

function showCatalog() {
  const catalog = [...data.catalog].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  page.innerHTML = `<div class="page-heading">
    <div><h1>食品库</h1></div>
    <button class="button primary" type="button" data-action="add-food">＋ 新增食品</button>
  </div>
  <section class="panel"><header class="panel-head"><h2>常吃食物</h2><span class="small">${catalog.length} 项</span></header>
  ${catalog.length ? `<div class="table-wrap"><table class="catalog-table"><thead><tr><th>食品</th><th>每份</th><th>购入总价（元）</th><th>每份成本（元）</th><th></th></tr></thead>
    <tbody>${catalog.map((item) => {
      const cost = servingCost(item);
      return `<tr><td><strong>${escape(item.name)}</strong>${item.brand ? `<small>${escape(item.brand)}</small>` : ''}</td>
      <td>1 ${escape(item.unit)}${item.servingWeight == null || (item.unit === 'g' && item.servingWeight === 1) ? '' : `<small>${number(item.servingWeight)} g</small>`}</td>
      <td>${yuan(item.price)}</td><td>${cost == null ? '—' : unitYuan.format(cost)}</td>
      <td>
        <button class="button subtle" type="button" data-food-nutrition="${escape(item.id)}" aria-label="查看${escape(item.name)}的营养与配料">营养与配料</button>
        <button class="button subtle" type="button" data-food="${escape(item.id)}" aria-label="编辑${escape(item.name)}">编辑</button>
      </td></tr>`;
    }).join('')}</tbody></table></div>` : '<p class="empty">食品库还是空的。添加食品后，记餐时可从库里选择。</p>'}
  </section>`;
}

function openCatalogNutrition(entry) {
  const nutrition = entry.nutrition;
  const metrics = [
    ['能量', 'energy', 'kcal'], ['蛋白质', 'protein', 'g'], ['脂肪', 'fat', 'g'],
    ['碳水', 'carbs', 'g'], ['膳食纤维', 'fiber', 'g'], ['钠', 'sodium', 'mg'],
  ];
  const servingWeight = entry.servingWeight;
  formDialog.innerHTML = `<div class="dialog-head"><div>
    <p class="small">营养与配料</p><h2 id="form-title">${escape(entry.name)}</h2>
    ${entry.brand ? `<p class="small">${escape(entry.brand)}</p>` : ''}</div>
    <button class="button square" type="button" data-action="close-form" aria-label="关闭营养与配料">${icon('close')}</button>
  </div><div class="dialog-body">
    <section class="panel"><header class="panel-head"><h3>营养成分</h3></header>
      <div class="table-wrap"><table class="catalog-table"><thead><tr>
        <th>项目</th><th>每 100 g</th>${servingWeight == null ? '' : `<th>每份（${number(servingWeight)} g）</th>`}
      </tr></thead><tbody>${metrics.map(([label, key, unit]) => {
        const value = nutrition?.per100?.[key];
        const portion = value == null ? null : value * servingWeight / 100;
        return `<tr><td>${label}</td><td>${present(value, unit)}</td>${servingWeight == null ? '' : `<td>${present(portion, unit)}</td>`}</tr>`;
      }).join('')}</tbody></table></div>
    </section>
    <section class="panel"><header class="panel-head"><h3>配料表</h3></header>
      <p class="details-note">${escape(nutrition?.ingredients || '暂无配料记录。')}</p>
    </section>
    ${nutrition?.source ? `<section class="panel"><header class="panel-head"><h3>资料来源</h3></header>
      <p class="details-note">${escape(nutrition.source)}</p></section>` : ''}
  </div>`;
  formDialog.showModal();
  formDialog.scrollTop = 0;
}

function openCatalogForm(entry) {
  refreshAfterMidnight();
  const numeric = (label, name, step = 'any') => `<label>${label}<input name="${name}" type="number"
    inputmode="decimal" min="0" max="999999" step="${step}" value="${escape(entry?.[name])}"></label>`;
  formDialog.innerHTML = `<div class="dialog-head"><div><p class="small">保存到飞书食品库</p><h2 id="form-title">${entry ? '编辑食品' : '新增食品'}</h2></div>
    <button class="button square" type="button" data-action="close-form" aria-label="关闭录入">${icon('close')}</button></div>
    <form class="dialog-body" id="catalog-form">
    <div class="form-grid two">
      <label>食品名称<input name="name" maxlength="100" required value="${escape(entry?.name)}"></label>
      <label>品牌或规格<input name="brand" maxlength="120" value="${escape(entry?.brand)}"></label>
      <label>每份单位<input name="unit" maxlength="16" placeholder="份、片、个" value="${escape(entry?.unit)}"></label>
      ${numeric('每份重量（g）', 'servingWeight')}
    </div>
    <fieldset><legend>购买价格</legend><div class="form-grid">
      ${numeric('购入总价（元）', 'price', '.01')}${numeric('包装份数', 'packageCount')}${numeric('包装净重（g）', 'packageWeight')}
    </div><p class="small">填包装份数即可按份计价。按重量计价时，填包装净重和每份重量。</p>
    <output class="price-preview" aria-live="polite"></output></fieldset>
    <div class="form-grid">${numeric('每份热量（kcal）', 'energy')}${numeric('每份碳水（g）', 'carbs')}${numeric('每份纤维（g）', 'fiber')}</div>
    <label>来源和备注<textarea name="note" maxlength="1000" rows="2">${escape(entry?.note)}</textarea></label>
    <p class="error" role="alert" hidden></p>
    <div class="form-end"><button class="button" type="button" data-action="close-form">取消</button><button class="button primary" type="submit">保存食品</button></div></form>`;
  const form = $('#catalog-form', formDialog);
  const requestId = crypto.randomUUID();
  const valuesOfForm = () => {
    const values = Object.fromEntries(new FormData(form));
    for (const name of ['servingWeight', 'price', 'packageCount', 'packageWeight', 'energy', 'carbs', 'fiber']) {
      values[name] = values[name] === '' ? null : Number(values[name]);
    }
    return { ...values, requestId, id: entry?.id };
  };
  const preview = () => {
    const cost = servingCost(valuesOfForm());
    $('output', form).textContent = cost == null ? '每份成本 —' : `每份成本 ¥${unitYuan.format(cost)}`;
  };
  form.addEventListener('input', preview);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submitDialog(form, '/api/catalog', valuesOfForm, '保存食品', (saved) => {
      if (saved.diary) {
        applyDiary(saved.diary);
        showPage();
      }
      flash(saved.diary?.sync.storageError || '已保存到飞书食品库。');
    });
  });
  preview();
  formDialog.showModal();
  formDialog.scrollTop = 0;
}

// 飞书回执不明时沿用同一份请求内容重试，靠录入编号幂等避免重复写入。
async function submitDialog(form, url, payloadOf, label, onSaved) {
  if (form.dataset.sending) return;
  const payload = form.retry ?? payloadOf();
  const submit = $('[type="submit"]', form);
  const warning = $('.error', form);
  warning.hidden = true;
  form.dataset.sending = 'true';
  for (const field of form.elements) field.disabled = true;
  submit.textContent = '正在保存…';
  try {
    const saved = await request(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    formDialog.close();
    onSaved(saved, payload);
  } catch (error) {
    form.retry = error.status === 400 || error.status === 403 ? undefined : payload;
    warning.hidden = false;
    warning.textContent = error.message;
  } finally {
    delete form.dataset.sending;
    for (const field of form.elements) field.disabled = Boolean(form.retry);
    submit.disabled = false;
    submit.textContent = form.retry ? '重新保存' : label;
  }
}

function openPurchaseForm() {
  refreshAfterMidnight();
  const formDate = date === data.today ? shanghaiDay.format(Date.now()) : date;
  formDialog.innerHTML = `<div class="dialog-head"><div><p class="small">保存到飞书购物记录</p><h2 id="form-title">记一笔花费</h2></div>
    <button class="button square" data-action="close-form" aria-label="关闭录入">${icon('close')}</button></div>
    <form class="dialog-body" id="purchase-form">
    <div class="form-grid">
      <label>日期<input name="date" type="date" value="${formDate}" required></label>
      <label>物品<input name="item" maxlength="100" required placeholder="例如 周末超市采购"></label>
      <label>分类<select name="category"><option value="">不选</option>${purchaseCategories.map((kind) => `<option>${kind}</option>`).join('')}</select></label>
    </div><div class="form-grid two">
      <label>金额（元）<input name="amount" type="number" inputmode="decimal" min="0" max="999999" step=".01" required></label>
      <label>数量<input name="quantity" maxlength="32" placeholder="如 2 斤、1 袋"></label>
    </div>
    <label>备注<textarea name="note" rows="2" maxlength="400"></textarea></label>
    <p class="error" role="alert" hidden></p>
    <div class="form-end"><button class="button" type="button" data-action="close-form">取消</button><button class="button primary" type="submit">保存到飞书</button></div></form>`;
  const form = $('#purchase-form', formDialog);
  const requestId = crypto.randomUUID();
  const valuesOfForm = () => {
    const values = Object.fromEntries(new FormData(form));
    return {
      requestId, date: values.date, item: values.item, category: values.category || null,
      amount: values.amount === '' ? null : Number(values.amount), quantity: values.quantity, note: values.note,
    };
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submitDialog(form, '/api/purchases', valuesOfForm, '保存到飞书', (saved, payload) => {
      if (saved.diary) {
        applyDiary(saved.diary);
        navigate('day', payload.date);
      }
      flash(saved.diary?.sync.storageError || '已保存到飞书购物记录。');
    });
  });
  formDialog.showModal();
  formDialog.scrollTop = 0;
}

document.addEventListener('click', (event) => {
  const trigger = event.target.closest('button');
  if (!trigger) return;
  if (trigger.dataset.meal) return openMeal(trigger.dataset.meal);
  if (trigger.dataset.foodNutrition) {
    const entry = data.catalog.find((item) => item.id === trigger.dataset.foodNutrition);
    if (entry) openCatalogNutrition(entry);
    return;
  }
  if (trigger.dataset.food) return openCatalogForm(data.catalog.find((item) => item.id === trigger.dataset.food));
  if (trigger.dataset.date) return navigate('day', trigger.dataset.date);
  switch (trigger.dataset.action) {
    case 'prev': navigate(mode, shift(-1)); break;
    case 'next': navigate(mode, shift(1)); break;
    case 'today': navigate(mode, data.today); break;
    case 'retry': load(true); break;
    case 'close-detail': mealsDialog.close(); break;
    case 'append': openForm(selectedMeal); break;
    case 'add-food': openCatalogForm(); break;
    case 'close-form': if (!$('form', formDialog)?.dataset.sending) formDialog.close(); break;
    case 'add-item': {
      const items = $('#form-items', formDialog);
      items.insertAdjacentHTML('beforeend', foodFields(items.children.length + 1));
      renumber();
      $('[name="name"]', items.lastElementChild).focus();
      break;
    }
    case 'remove-item': {
      trigger.closest('[data-item]').remove();
      renumber();
      $('[data-action="add-item"]', formDialog).focus();
      break;
    }
  }
});
formDialog.addEventListener('cancel', (event) => {
  if ($('form', formDialog)?.dataset.sending) event.preventDefault();
});
mealsDialog.addEventListener('close', () => {
  const url = new URL(location.href);
  url.searchParams.delete('meal');
  history.replaceState(null, '', url);
  selectedMeal = undefined;
});
load();
