import { useState } from 'react';
import type { AppContext } from '../../app/routeTypes';
import type { GoalVersion } from '@shanjian/core/domain/goal';
import { goalForDate } from '@shanjian/core/domain/goal';
import { localDate } from '@shanjian/core/domain/derive';
import { GoalHistoryPage } from './GoalHistoryPage';
import { bi, Field, Link } from '../shared/ui';
export function GoalPage({ app, versions }: { app: AppContext; versions: GoalVersion[] }) {
  const [date, setDate] = useState(localDate(app.profile!.timezone)); const current = goalForDate(versions, date);
  return <section><div className="page-heading"><div><h1>{bi(app, '目标，留有余地', 'Goals with room to live')}</h1></div><Link app={app} to="/goals/new" className="button primary">{bi(app, '设定新目标', 'Set a new goal')}</Link></div><Field label={bi(app, '查看日期', 'View date')}><input className="date-input" type="date" value={date} onChange={event => setDate(event.target.value)} /></Field>
    <div className="lime-note"><h2>{current ? bi(app, '这一天采用的目标', 'Goal for this day') : bi(app, '这一天尚无目标', 'No goal for this day')}</h2>{current ? <><p>{current.effectiveDate} · {current.source}</p>{current.nutritionEnabled === false ? <p>{bi(app, '营养参考已关闭，做过与吃过仍可记录和统计。', 'Nutrition references disabled. Cooking and eating records remain available.')}</p> : current.metrics.filter(metric => metric.enabled !== false).map(metric => <p key={metric.id}>{metric.label}: {metric.lower}–{metric.upper} {metric.unit} / {metric.basis}</p>)}</> : <p>{bi(app, '资料不足，不能判断是否达标；这与已记录为零不同。', 'Insufficient data to assess a goal. This is different from a recorded zero.')}</p>}</div><p className="muted">{bi(app, '历史记餐使用当时保存的目标快照，不跟随当前选择变化。', 'Historical meals use their saved goal snapshots, independently of this selection.')}</p><h2>{bi(app, '版本历史', 'Version history')}</h2><GoalHistoryPage app={app} versions={versions} /></section>;
}
