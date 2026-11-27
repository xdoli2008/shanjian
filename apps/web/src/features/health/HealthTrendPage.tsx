import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, isIsoDate, localDate } from '@shanjian/core/domain/derive';
import { HealthService } from '@shanjian/core/application/health/healthService';
import { glucoseMmol, healthPeriodBounds, summarizeHealthTrend } from '@shanjian/core/application/health/healthTrends';
import type { HealthPeriod, HealthTrendDay, ValueRange } from '@shanjian/core/application/health/healthTrends';
import type { AppContext } from '../../app/routeTypes';
import { formatNumber } from '../../i18n/index';
import { bi, DataState, Link, SpaceRequired, useData } from '../shared/ui';
import { formatHealthDate } from './HealthDateField';
import './health-trend.css';

const periods = [
  { id: 'day', zh: '按日', en: 'Day', todayZh: '回到今天', todayEn: 'Today' },
  { id: 'week', zh: '按周', en: 'Week', todayZh: '回到本周', todayEn: 'This week' },
  { id: 'month', zh: '按月', en: 'Month', todayZh: '回到本月', todayEn: 'This month' }
] as const satisfies readonly { id: HealthPeriod; zh: string; en: string; todayZh: string; todayEn: string }[];

const metrics = [
  { id: 'glucose', zh: '血糖', en: 'Glucose', unit: 'mmol/L' },
  { id: 'weight', zh: '体重', en: 'Weight', unit: 'kg' },
  { id: 'intake', zh: '热量摄入', en: 'Intake', unit: 'kcal' },
  { id: 'net', zh: '净消耗', en: 'Net expenditure', unit: 'kcal' },
  { id: 'exercise', zh: '运动时长', en: 'Exercise', unit: 'min' }
] as const;
type Metric = typeof metrics[number];
type Mark = ValueRange & { partial?: boolean; time?: string };

function dailyMarks(day: HealthTrendDay, metric: Metric['id']): Mark[] {
  if (metric === 'glucose') return day.glucose.map(reading => {
    const value = glucoseMmol(reading);
    return { lower: value, upper: value, time: reading.time };
  });
  if (metric === 'intake') return day.intake?.range ? [{ ...day.intake.range, partial: !day.intake.complete }] : [];
  if (metric === 'net') return day.net ? [day.net] : [];
  const value = metric === 'weight' ? day.weightKg : day.exerciseMinutes;
  return value === null ? [] : [{ lower: value, upper: value }];
}

function dayText(app: AppContext, date: string): string {
  return new Intl.DateTimeFormat(app.locale, { month: 'numeric', day: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00Z`));
}

function rangeText(app: AppContext, range: ValueRange, signed: boolean): string {
  const number = (value: number) => signed && value > 0 ? `+${formatNumber(app.locale, value)}` : formatNumber(app.locale, value);
  return range.lower === range.upper ? number(range.lower) : `${number(range.lower)} – ${number(range.upper)}`;
}

function Chart({ app, days, marks, metric, byTime }: { app: AppContext; days: HealthTrendDay[]; marks: Mark[][]; metric: Metric; byTime: boolean }) {
  const values = marks.flatMap(group => group.flatMap(mark => [mark.lower, mark.upper]));
  const baseline = metric.id === 'intake' || metric.id === 'net' || metric.id === 'exercise';
  const minimum = Math.min(...values, ...(baseline ? [0] : []));
  const maximum = Math.max(...values, ...(baseline ? [0] : []));
  const padding = (maximum - minimum || Math.max(Math.abs(maximum) * .1, 1)) * .12;
  const bottom = baseline && minimum === 0 ? 0 : minimum - padding;
  const top = maximum + padding;
  const y = (value: number) => (top - value) / (top - bottom) * 100;
  const x = (index: number) => ((index + .5) / days.length) * 100;
  const markX = (index: number, time?: string) => {
    if (!byTime || !time) return x(index);
    const [hours, minutes] = time.split(':').map(Number);
    return (hours * 60 + minutes) / (24 * 60) * 100;
  };
  const grid = [top, (top + bottom) / 2, bottom];
  const midpoints = [...new Set([0, Math.floor(days.length / 2), days.length - 1])];
  const xLabels = byTime ? [0, 6, 12, 18, 24].map(hour => ({
    label: `${String(hour).padStart(2, '0')}:00`, position: hour / 24 * 100
  })) : midpoints.map(index => ({ label: dayText(app, days[index].date), position: x(index) }));
  const tick = new Intl.NumberFormat(app.locale, { maximumFractionDigits: 2 });
  return <div className="trend-chart" aria-hidden="true">
    <div className="trend-unit">{metric.unit}</div>
    <div className="trend-axis">
      {grid.map(value => <span key={value} style={{ top: `${y(value)}%` }}>{tick.format(value)}</span>)}
    </div>
    <div className="trend-plot">
      {grid.map(value => <span key={value} className="trend-gridline" style={{ top: `${y(value)}%` }} />)}
      {metric.id === 'net' && bottom < 0 && <span className="trend-gridline trend-zero" style={{ top: `${y(0)}%` }} />}
      {marks.map((group, index) => group.map((mark, item) => <span className={`trend-mark${mark.partial ? ' partial' : ''}${mark.lower !== mark.upper ? ' interval' : ''}`}
        key={`${days[index].date}:${item}`} style={{ left: `${markX(index, mark.time)}%`, top: `${y(mark.upper)}%`,
          height: mark.lower === mark.upper ? undefined : `${y(mark.lower) - y(mark.upper)}%` }} />))}
    </div>
    <div className="trend-dates">
      {xLabels.map(({ label, position }, index) => <span key={label} style={index > 0 && index < xLabels.length - 1 ? { left: `${position}%` } : undefined}>
        {label}
      </span>)}
    </div>
  </div>;
}

function TrendValue({ app, day, items, metric }: { app: AppContext; day: HealthTrendDay; items: Mark[]; metric: Metric }) {
  if (!items.length) {
    const missing = day.intake && metric.id === 'intake' ? bi(app, '热量未知', 'Calories unknown')
      : day.intake && metric.id === 'net' ? bi(app, '资料未齐', 'Data incomplete') : bi(app, '未记录', 'Unrecorded');
    return <span className="muted">{missing}</span>;
  }
  if (metric.id === 'glucose') {
    const contexts = {
      fasting: bi(app, '空腹', 'Fasting'), 'before-meal': bi(app, '餐前', 'Before meal'), 'after-meal': bi(app, '餐后', 'After meal'),
      bedtime: bi(app, '睡前', 'Before bed'), other: bi(app, '其他', 'Other')
    };
    return <ul className="trend-readings">{day.glucose.map(reading => <li key={reading.id}>
      <span>{reading.time} · {contexts[reading.context]}</span> <strong>{formatNumber(app.locale, reading.value)} {reading.unit}</strong>
    </li>)}</ul>;
  }
  return <>{rangeText(app, items[0], metric.id === 'net')} {metric.unit}{items[0].partial && <span className="health-amount-note">
    {bi(app, '仅已记录部分', 'Recorded intake only')}
  </span>}</>;
}

export function HealthTrendRoute({ app }: { app: AppContext }) {
  return app.space && app.profile ? <HealthTrendContent app={app} /> : <SpaceRequired app={app} />;
}

function HealthTrendContent({ app }: { app: AppContext }) {
  const today = localDate(app.profile!.timezone);
  const initial = app.query.get('date');
  const [anchor, setAnchor] = useState(initial && isIsoDate(initial) && initial <= today ? initial : today);
  const [period, setPeriod] = useState(() => periods.find(option => option.id === app.query.get('period')) ?? periods[1]);
  const [metric, setMetric] = useState<Metric>(metrics[0]);
  const state = useData(app, () => new HealthService(app.repository, app.space!.id).read());
  const { start, end } = healthPeriodBounds(anchor, period.id);
  const daily = period.id === 'day';
  const current = end >= today;
  const endOfData = current ? today : end;
  const days = state.data && !state.error ? summarizeHealthTrend(state.data, start, endOfData) : [];
  const marks = days.map(day => dailyMarks(day, metric.id));
  const recordedDays = marks.filter(group => group.length > 0).length;
  const metricName = bi(app, metric.zh, metric.en);
  const trendName = bi(app, '健康趋势', 'Health trends');
  const periodLabel = start === endOfData ? formatHealthDate(app.locale, start)
    : `${formatHealthDate(app.locale, start)} – ${formatHealthDate(app.locale, endOfData)}`;
  return <section className="health-trends">
    <Link app={app} to={`/health?date=${anchor}`}>{bi(app, '返回健康记录', 'Back to health journal')}</Link>
    <h1>{trendName}</h1>
    <div className="trend-controls">
      <div className="trend-period" role="group" aria-label={bi(app, '查看周期', 'View period')}>
        {periods.map(option => <button key={option.id} type="button" aria-pressed={period.id === option.id}
          onClick={() => setPeriod(option)}>{bi(app, option.zh, option.en)}</button>)}
      </div>
      <div className="trend-period-nav">
        <button type="button" aria-label={daily ? bi(app, '前一天', 'Previous day') : bi(app, '上一期', 'Previous period')}
          onClick={() => setAnchor(addDays(start, -1))}><ChevronLeft size={18} aria-hidden="true" /></button>
        <span aria-live="polite">{periodLabel}</span>
        <button type="button" aria-label={daily ? bi(app, '后一天', 'Next day') : bi(app, '下一期', 'Next period')}
          onClick={() => setAnchor(addDays(end, 1))} disabled={current}><ChevronRight size={18} aria-hidden="true" /></button>
      </div>
      {!current && <button className="text-button trend-current" type="button" onClick={() => setAnchor(today)}>
        {bi(app, period.todayZh, period.todayEn)}
      </button>}
    </div>
    <div className="trend-metrics" role="group" aria-label={bi(app, '趋势指标', 'Trend metric')}>
      {metrics.map(option => <button key={option.id} type="button" aria-pressed={metric.id === option.id}
        onClick={() => setMetric(option)}>{bi(app, option.zh, option.en)}</button>)}
    </div>
    {state.data && !state.error ? <section className="trend-results" aria-label={metricName}>
      <div className="trend-result-heading"><h2>{metricName}</h2>{!daily && <p className="muted">
        {bi(app, `${recordedDays} / ${days.length} 天有记录`, `${recordedDays} of ${days.length} days recorded`)}
      </p>}</div>
      {recordedDays ? <>
        {(!daily || metric.id === 'glucose') && <Chart app={app} days={days} marks={marks} metric={metric} byTime={daily} />}
        {metric.id === 'glucose' && <p className="muted">{bi(app, '每个点是一条测量。图中统一用 mmol/L，明细保留原单位和测量情境。',
          'Each dot is a reading. The chart uses mmol/L. The table shows original units and measurement context.')}</p>}
        {!daily && metric.id === 'intake' && marks.some(group => group.some(mark => mark.partial)) && <p className="muted">
          {bi(app, '空心点表示当天仅有部分摄入记录。', 'Hollow marks show daily intake that may be incomplete.')}
        </p>}
        {metric.id === 'net' && <p className="muted">{bi(app, '净消耗 = 估算总消耗 − 全天摄入。资料未齐的日期留空。',
          'Net expenditure is estimated expenditure minus daily intake. Days with missing data are left blank.')}</p>}
      </> : <p className="empty-state">{daily ? bi(app, '当天暂无可显示的数据。', 'There are no values for this day.')
        : bi(app, '这段时间暂无可显示的数据。', 'There are no values to plot for this period.')}</p>}
      <table className="trend-table">
        <caption className="sr-only">{bi(app, '逐日明细', 'Daily values')}</caption>
        <thead><tr><th scope="col">{bi(app, '日期', 'Date')}</th><th scope="col">{metricName}</th></tr></thead>
        <tbody>{days.map((day, index) => <tr key={day.date}>
          <th scope="row"><Link app={app} to={`/health?date=${day.date}`}><time dateTime={day.date}>{dayText(app, day.date)}</time></Link></th>
          <td><TrendValue app={app} day={day} items={marks[index]} metric={metric} /></td>
        </tr>)}</tbody>
      </table>
    </section> : <DataState app={app} {...state} />}
  </section>;
}
