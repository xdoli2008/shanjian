import { useState } from 'react';
import type { AppContext } from '../../app/routeTypes';
import type { RecipeVersion } from '@shanjian/core/domain/recipe';
import { RuleService } from '@shanjian/core/application/rules/ruleEngine';
import { RecipeService } from '@shanjian/core/application/recipes/recipeService';
import { bi, DataState, Field, Link, useAction, useData } from '../shared/ui';
import { QuantityStateText } from '../../ui/QuantityStateText';
import { canonicalJson } from '@shanjian/core/domain/types';
export function AdaptRecipePage({ app, version }: { app: AppContext; version: RecipeVersion }) {
  const state = useData(app, () => new RuleService(app.repository, app.space!.id).preview(version.id, { dates: [], entryIds: [], includeLocked: false, includeExecuted: false })); const action = useAction(app); const [label, setLabel] = useState(''); const [reason, setReason] = useState('');
  if (!state.data || state.error) return <DataState app={app} {...state} />;
  const diff = state.data;
  const confirm = async (operationId: string) => {
    if (!reason.trim()) throw new Error('ADAPTATION_REASON_REQUIRED');
    const current = await new RuleService(app.repository, app.space!.id).preview(version.id, diff.scope);
    if (current.evaluation.status !== 'review' || canonicalJson(current) !== canonicalJson(diff)) throw new Error('ADAPTATION_CHANGED_REVIEW_AGAIN: reload and review the current rules and permissions.');
    const result = await new RecipeService(app.repository, app.space!.id).createRecipeVersion(version.recipeId, version.id, { ...current.after, label, changeReason: reason, makeDefault: false }, operationId, { checks: current.checks });
    app.navigate(`/recipes/version?id=${result.versionId}`);
  };
  return <section className="reading-width"><Link app={app} to={`/recipes/version?id=${version.id}`}>← {version.name}</Link><h1>{bi(app, '先看差异，再留做法', 'Review the changes first')}</h1><p className="lede">{bi(app, '规则不是营养达标证明。这里只另存个人版本；历史、锁定和已执行计划保持原有引用。', 'Rules do not prove nutritional adequacy. This creates a personal version; history, locked items and executed plans keep their original references.')}</p>
    {diff.evaluation.status === 'conflict' ? <div className="error-block" role="alert"><h2>{bi(app, '规则冲突，尚未应用', 'Conflicting rules; nothing applied')}</h2><pre>{JSON.stringify(diff.evaluation.conflicts, null, 2)}</pre><Link app={app} to="/extensions">{bi(app, '查看并停用冲突规则', 'Review and disable conflicting rules')}</Link></div> : <div className="review-layout"><div><h2>{bi(app, '之前', 'Before')}</h2>{diff.before.ingredients.map(item => <p key={item.id}>{item.name} · <QuantityStateText locale={app.locale} quantity={item.quantity} /></p>)}</div><div><h2>{bi(app, '之后', 'After')}</h2>{diff.after.ingredients.map(item => <p key={item.id}>{item.name} · <QuantityStateText locale={app.locale} quantity={item.quantity} /></p>)}</div></div>}
    <h2>{bi(app, '每项变化的依据', 'Reasons for each change')}</h2>{diff.evaluation.actions.map((item, i) => <p key={i}>{item.ruleId} · {item.action.operator} · {item.sourceRef}</p>)}{diff.evaluation.reasons.map(item => <p key={item} className="notice">{item}</p>)}
    {diff.evaluation.status === 'permission_denied' && <div role="alert" className="error-block"><h2>{bi(app, '规则权限不足，尚未应用', 'Rule permissions missing; nothing applied')}</h2>{diff.evaluation.permissionDenials.map(denial => <p key={denial.stableId}>{denial.stableId} · {bi(app, '缺少权限', 'Missing permissions')}: {denial.missingPermissions.join(', ')}</p>)}<p>{bi(app, '可停用此规则，或核对权限后添加新的规则版本；不会自动提升已有权限。', 'Disable the rule or review and add a new version with the intended permissions. Existing permissions are never elevated automatically.')}</p></div>}
    <div className="form-grid"><Field label={bi(app, '个人版本名称', 'Personal version label')}><input value={label} onChange={event => setLabel(event.target.value)} /></Field><Field label={bi(app, '采用原因', 'Reason for adopting')}><input value={reason} onChange={event => setReason(event.target.value)} /></Field></div><div className="form-actions"><button className="button primary" disabled={action.busy || diff.evaluation.status !== 'review'} onClick={() => { void action.execute({ version: version.id, label, reason, diff: diff.after }, confirm); }}>{bi(app, '确认差异并另存个人版', 'Confirm changes and save personal version')}</button><Link app={app} to="/extensions">{bi(app, '管理规则', 'Manage rules')}</Link></div>{action.status}
  </section>;
}
