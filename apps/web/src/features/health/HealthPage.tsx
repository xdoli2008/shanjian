import { isIsoDate, localDate } from '@shanjian/core/domain/derive';
import { HealthService, summarizeHealthDay } from '@shanjian/core/application/health/healthService';
import type { Estimate } from '@shanjian/core/domain/nutrition';
import { mealSlots } from '@shanjian/core/domain/planning';
import type { AppContext } from '../../app/routeTypes';
import { formatNumber } from '../../i18n/index';
import { QuantityStateText } from '../../ui/QuantityStateText';
import { slotText } from '../planning/labels';
import { bi, DataState, Link, SpaceRequired, useData } from '../shared/ui';
import { HealthDayForm, HealthProfileForm } from './HealthForms';
import { formatHealthDate, HealthDateField } from './HealthDateField';
import './health.css';

function Calories({ app, estimate }: { app: AppContext; estimate: Estimate }) {
  if (!estimate.knownPart) return <span className="muted">{estimate.status === 'not-recorded'
    ? bi(app, '未记录', 'Unrecorded') : bi(app, '热量未知', 'Calories unknown')}</span>;
  return <span><QuantityStateText locale={app.locale} quantity={estimate.knownPart} />
    {estimate.status === 'partial' && <span className="health-amount-note">{bi(app, '仅已知部分', 'Known portion only')}</span>}</span>;
}

type DailyHealth = ReturnType<typeof summarizeHealthDay>;

function EnergyOverview({ app, summary }: { app: AppContext; summary: DailyHealth }) {
  const { day, intake, net, weight, expenditure } = summary;
  const signed = (number: number) => new Intl.NumberFormat(app.locale, { signDisplay: 'exceptZero', maximumFractionDigits: 1 }).format(number);
  const ageOutsideRange = expenditure.age !== null && (expenditure.age < 19 || expenditure.age > 78);
  return <section className="health-energy">
    <h2>{bi(app, '全天热量', 'Daily calories')}</h2>
    <dl className="health-energy-values">
      <div><dt>{bi(app, '摄入', 'Intake')}</dt><dd><Calories app={app} estimate={intake} /></dd>
        <dd className="health-amount-note">{day.dailyIntakeKcal !== null ? bi(app, '手填全天总量', 'Manually entered daily total')
          : day.intakeComplete && intake.status === 'complete' ? bi(app, '已确认记录完整', 'Logged as complete') : bi(app, '来自已记录的餐食', 'From logged meals')}</dd>
      </div>
      <div><dt>{bi(app, '总消耗估算', 'Estimated expenditure')}</dt><dd>{expenditure.totalKcal === null
        ? <span className="muted">{bi(app, '暂无法估算', 'Unavailable')}</span> : `${formatNumber(app.locale, expenditure.totalKcal)} kcal`}</dd>
        {expenditure.missingExerciseKcal > 0 && <dd className="health-amount-note">{bi(app, '部分运动未填写热量', 'Some exercise calories are missing')}</dd>}
        {weight && weight.weightKg !== null && <dd className="health-amount-note">{bi(app, '采用体重', 'Weight used')} {formatNumber(app.locale, weight.weightKg)} kg · <time dateTime={weight.date}>{formatHealthDate(app.locale, weight.date)}</time></dd>}
        {!weight && <dd className="health-amount-note">{bi(app, '需要体重记录', 'A weight entry is needed')}</dd>}
      </div>
      <div><dt>{bi(app, '净消耗估算', 'Estimated net expenditure')}</dt><dd>{net
        ? `${signed(net.lower)}${net.lower === net.upper ? '' : ` – ${signed(net.upper)}`} kcal`
        : <span className="muted">{bi(app, '资料未齐', 'Data incomplete')}</span>}</dd>
        <dd className="health-amount-note">{bi(app, '总消耗 − 全天摄入', 'Expenditure minus intake')}</dd>
        {net === null && intake.status === 'complete' && day.dailyIntakeKcal === null && !day.intakeComplete && <dd className="health-amount-note">
          {bi(app, '记全后确认当天摄入', 'Confirm intake once the day is fully logged')}
        </dd>}
      </div>
    </dl>
    {ageOutsideRange && <p className="muted">{bi(app, '此消耗公式使用 19–78 岁的成人研究数据。所选日期的年龄超出该范围。',
      'The expenditure equation was developed for adults aged 19–78. Age on this date is outside that range.')}</p>}
    <details className="health-method">
      <summary>{bi(app, '计算方法', 'How this is calculated')}</summary>
      <p>{bi(app, '总消耗估算 = 静息消耗 × 日常活动系数 + 已填写的额外运动消耗。净消耗为正表示估算消耗高于摄入。',
        'Estimated expenditure = resting expenditure × activity factor + logged additional exercise energy. A positive net means estimated expenditure exceeds intake.')}</p>
      <p>{bi(app, '静息消耗公式', 'Resting expenditure equation')} <a href="https://pubmed.ncbi.nlm.nih.gov/2305711/" target="_blank" rel="noreferrer">Mifflin–St Jeor</a>
        {' · '}<a href="https://www.fao.org/4/Y5686e/y5686e07.htm" target="_blank" rel="noreferrer">{bi(app, '活动水平参考', 'Activity level reference')}</a></p>
    </details>
  </section>;
}

function MealCalories({ app, summary, date }: { app: AppContext; summary: DailyHealth; date: string }) {
  return <section className="health-section">
    <h2>{bi(app, '每餐热量', 'Calories by meal')}</h2>
    <div className="health-meals">
      {mealSlots.map(slot => {
        const entries = summary.meals.filter(entry => entry.meal.slot === slot);
        const recordLink = `/meals/new?date=${date}&slot=${slot}&from=health`;
        return <div className="health-meal" key={slot}>
          <div className="health-meal-heading"><h3>{slotText(app, slot)}</h3>
            <Link app={app} to={recordLink}>{bi(app, '记餐', 'Log meal')}<span className="sr-only"> {slotText(app, slot)}</span></Link>
          </div>
          {entries.length === 0 && <p className="muted">{bi(app, '尚无确认的用餐记录', 'No confirmed meal record')}</p>}
          {entries.map(({ meal, foods, energy }) => <details className="health-meal-fact" key={meal.id}>
            <summary><span>{meal.items.map(item => item.name).join(' / ')}</span><Calories app={app} estimate={energy} /></summary>
            <ul>{foods.map(({ item, energy }) => <li key={item.id}>
              <span>{item.name} · <QuantityStateText locale={app.locale} quantity={item.servings} /></span>
              <Calories app={app} estimate={energy} />
            </li>)}</ul>
            <Link app={app} to={`/meals/edit?id=${encodeURIComponent(meal.id)}&from=health`}>{bi(app, '编辑食物和份量', 'Edit foods and portions')}</Link>
          </details>)}
        </div>;
      })}
    </div>
  </section>;
}

export function HealthRoute({ app }: { app: AppContext }) {
  return app.space && app.profile ? <HealthContent app={app} /> : <SpaceRequired app={app} />;
}

function HealthContent({ app }: { app: AppContext }) {
  const service = new HealthService(app.repository, app.space!.id);
  const today = localDate(app.profile!.timezone);
  const dateParam = app.query.get('date');
  const date = dateParam && isIsoDate(dateParam) && dateParam <= today ? dateParam : today;
  const state = useData(app, () => service.read());
  if (!state.data || state.error) return <DataState app={app} {...state} />;
  const summary = summarizeHealthDay(state.data, date);
  return <section className="health-page">
    <Link app={app} to="/">{bi(app, '返回今天', 'Back to Today')}</Link>
    <div className="page-heading health-heading">
      <div><h1>{bi(app, '每日健康记录', 'Daily health journal')}</h1>
        <p className="lede">{bi(app, '记录血糖、体重、实际摄入和运动。', 'Track glucose, weight, actual intake and exercise.')}</p></div>
      <HealthDateField app={app} label={bi(app, '记录日期', 'Journal date')} value={date} max={today}
        onChange={event => { if (event.target.value) app.navigate(`/health?date=${event.target.value}`); }} />
    </div>
    <div className="form-actions health-quick-links">
      <Link app={app} to={`/health/trends?date=${date}`} className="button secondary">{bi(app, '查看健康趋势', 'View health trends')}</Link>
      <a className="text-link" href="#health-day-form">{bi(app, '填写当天记录', 'Enter daily records')}</a>
      <a className="text-link" href="#health-profile">{bi(app, '设置估算参数', 'Estimate settings')}</a>
    </div>
    <EnergyOverview app={app} summary={summary} />
    <div className="health-body">
      <div>
        <MealCalories app={app} summary={summary} date={date} />
        <HealthDayForm app={app} date={date} saved={summary.savedDay} service={service} key={date} />
      </div>
      <aside className="health-aside">
        <HealthProfileForm app={app} saved={state.data.profile} today={today} service={service} />
        <p className="muted">{bi(app, '记录保存在当前浏览器的本机空间，并随完整备份导出。', 'Entries stay in this browser’s local space and are included in full backups.')}</p>
      </aside>
    </div>
  </section>;
}
