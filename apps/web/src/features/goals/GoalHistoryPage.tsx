import type { AppContext } from '../../app/routeTypes';
import type { GoalVersion } from '@shanjian/core/domain/goal';
import { bi } from '../shared/ui';
export function GoalHistoryPage({ app, versions }: { app: AppContext; versions: GoalVersion[] }) {
  return <div className="list-stack">{versions.map(version => <article className="ledger-row" key={version.id}><div><h2>{version.effectiveDate} <span className="badge">V{version.sequence}</span></h2><p>{version.reason}</p><p className="muted">{bi(app, '来源', 'Source')}: {version.source}</p>{version.metrics.map(metric => <p key={metric.id}>{metric.label} {metric.lower}–{metric.upper} {metric.unit} / {metric.basis} · {metric.scope}</p>)}</div></article>)}</div>;
}
