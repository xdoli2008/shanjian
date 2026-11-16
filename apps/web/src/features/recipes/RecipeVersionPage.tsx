import { useState } from 'react';
import type { AppContext } from '../../app/routeTypes';
import type { RecipeVersion } from '@shanjian/core/domain/recipe';
import { scaleRecipeVersion } from '@shanjian/core/domain/recipe';
import { isKnown } from '@shanjian/core/domain/quantity';
import { canonicalJson } from '@shanjian/core/domain/types';
import type { RecipeCatalog } from '@shanjian/core/application/recipes/recipeService';
import { recipeContentKeys, RecipeService } from '@shanjian/core/application/recipes/recipeService';
import { QuantityStateText } from '../../ui/QuantityStateText';
import { bi, Field, Link, useAction } from '../shared/ui';
import { AttachmentList } from '../shared/AttachmentList';
import { RepositoryError } from '@shanjian/core/ports/errors';
export function RecipeVersionPage({ app, version, catalog }: { app: AppContext; version: RecipeVersion; catalog: RecipeCatalog }) {
  const [servings, setServings] = useState(''); const [compare, setCompare] = useState('');
  const action = useAction(app); const recipe = catalog.recipes.find(item => item.id === version.recipeId);
  if (!recipe) throw new RepositoryError('CORRUPT_DATA', `CORRUPT_DATA: RecipeVersion ${version.id} is missing owner ${version.recipeId}. Export data and review recovery references.`, version.id);
  const target = Number(servings); const scalable = isKnown(version.servings) && version.servings.value > 0;
  const scaled = servings && Number.isFinite(target) && target > 0 && scalable ? scaleRecipeVersion(version, target) : null;
  const other = catalog.versions.find(item => item.id === compare);
  const service = new RecipeService(app.repository, app.space!.id);
  const update = (patch: { favorite?: boolean; archived?: boolean; currentVersionId?: string }) => action.execute(patch, async id => { await service.updateRecipeFlags(recipe.id, patch, recipe.revision, id); });
  return <section><Link app={app} to="/recipes">← {bi(app, '菜谱', 'Recipes')}</Link><div className="page-heading"><div><span className="record-meta">V{version.sequence} · {version.versionKind === 'original' ? bi(app, '原版', 'Original') : bi(app, '个人版', 'Personal')}</span><h1>{version.name}</h1></div><div className="form-actions"><Link app={app} to={`/plan/new?version=${version.id}`} className="button primary">{bi(app, '加入计划', 'Add to plan')}</Link><Link app={app} to={`/cook?version=${version.id}`} className="button secondary">{bi(app, '开始做饭', 'Start cooking')}</Link></div></div>
    <div className="review-layout"><div><p>{version.label} {version.changeReason}</p><div className="toolbar"><p>{bi(app, '基础份数', 'Base servings')}: <QuantityStateText quantity={version.servings} locale={app.locale} /></p><Field label={bi(app, '本次份数（只预览）', 'Servings this time (preview only)')}><input type="number" min="0.25" step="0.25" value={servings} onChange={event => setServings(event.target.value)} disabled={!scalable} /></Field></div>{!scalable && <p className="notice">{bi(app, '基础份数未核实，暂不自动换算。请创建个人版本补齐。', 'Base servings are unverified. Create a personal version before scaling.')}</p>}
      <Link app={app} to={`/recipes/adapt?id=${version.id}`}>{bi(app, '按我的规则适配，并查看差异', 'Adapt with my rules and review changes')} →</Link><h2>{bi(app, '准备这些', 'What you need')}</h2><ul className="ingredient-list">{(scaled?.ingredients ?? version.ingredients).map(item => <li key={item.id}><span>{item.name} <small className="muted">{item.state}</small></span><QuantityStateText quantity={item.quantity} locale={app.locale} /></li>)}</ul>
      <h2>{bi(app, '照自己的节奏做', 'Cook at your own pace')}</h2><ol className="step-list">{version.steps.map((step, index) => <li key={index}>{step}</li>)}</ol><p className="source-note">{version.note}</p>
      {version.attachments.length > 0 && <AttachmentList app={app} refs={version.attachments} />}
      <div className="form-actions"><Link app={app} to={`/recipes/edit?id=${version.id}`} className="button secondary">{bi(app, '另存个人做法', 'Create a personal version')}</Link><button type="button" className="button secondary" disabled={action.busy} onClick={() => { void update({ favorite: !recipe.favorite }); }}>{recipe.favorite ? bi(app, '取消喜欢', 'Unfavorite') : bi(app, '最喜欢', 'Favorite')}</button><button type="button" className="text-button" disabled={action.busy} onClick={() => { void update({ archived: !recipe.archived }); }}>{recipe.archived ? bi(app, '取消归档', 'Unarchive') : bi(app, '归档', 'Archive')}</button></div>{action.status}
    </div><aside className="source-panel"><h2>{bi(app, '版本留痕', 'Version history')}</h2>{catalog.versions.filter(item => item.recipeId === recipe.id).sort((a, b) => b.sequence - a.sequence).map(item => <div key={item.id}><Link app={app} to={`/recipes/version?id=${item.id}`}>V{item.sequence} {item.label || item.name}</Link>{item.id === recipe.currentVersionId && <span className="badge">{bi(app, '今后默认', 'Future default')}</span>}</div>)}<Field label={bi(app, '比较版本', 'Compare version')}><select value={compare} onChange={event => setCompare(event.target.value)}><option value="">—</option>{catalog.versions.filter(item => item.recipeId === recipe.id && item.id !== version.id).map(item => <option key={item.id} value={item.id}>V{item.sequence} {item.label}</option>)}</select></Field>
      {other && <ul>{recipeContentKeys.filter(key => canonicalJson(other[key]) !== canonicalJson(version[key])).map(key => <li key={key}><strong>{key}</strong><pre>{canonicalJson(other[key])}</pre>→<pre>{canonicalJson(version[key])}</pre></li>)}</ul>}
      {recipe.currentVersionId !== version.id && <button type="button" disabled={action.busy} className="button secondary" onClick={() => { void update({ currentVersionId: version.id }); }}>{bi(app, '设为今后默认', 'Set as future default')}</button>}
      <p className="muted">{bi(app, '仅影响今后新增计划；历史与已有计划保留当时版本。', 'Applies to new plans only. History and existing plans keep their original versions.')}</p><h3>{bi(app, '来源', 'Sources')}</h3>{catalog.sources.filter(item => version.sourceIds.includes(item.id)).map(source => <div key={source.id}><p>{source.author || bi(app, '手动录入 / 未注明作者', 'Manual entry / author unspecified')}</p>{source.url && <a href={source.url} rel="noreferrer" target="_blank">{source.url}</a>}<p className="muted">{new Date(source.createdAt).toLocaleString(app.locale)}</p><details><summary>{bi(app, '查看原文', 'View original text')}</summary><pre>{source.rawText}</pre></details></div>)}<p className="technical">SHA-256 {version.contentHash}</p>
    </aside></div>
  </section>;
}
