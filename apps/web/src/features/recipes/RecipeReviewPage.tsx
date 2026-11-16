import { useState } from 'react';
import type { AppContext } from '../../app/routeTypes';
import { useDraft } from '../../app/routeTypes';
import type { RecipeCatalog } from '@shanjian/core/application/recipes/recipeService';
import type { RecipeDraft } from '@shanjian/core/application/recipes/sourceMaterial';
import { RecipeService } from '@shanjian/core/application/recipes/recipeService';
import { RecipeForm } from './RecipeEditorPage';
import { bi, Field, Link } from '../shared/ui';
export function RecipeReviewPage({ app, draft, catalog }: { app: AppContext; draft: RecipeDraft; catalog: RecipeCatalog }) {
  const [target, setTarget] = useState(''); const [makeDefault, setMakeDefault] = useState(false);
  const [baseRevision, setBaseRevision] = useDraft(app, `recipe-review-revision:${draft.id}`, () => draft.revision);
  const service = new RecipeService(app.repository, app.space!.id);
  const source = catalog.sources.find(item => item.id === draft.sourceId);
  if (draft.status === 'confirmed') return <section><h1>{bi(app, '已经核对入库', 'Already confirmed')}</h1><Link app={app} to={`/recipes/version?id=${draft.confirmedVersionId}`}>{bi(app, '查看已保存版本', 'View saved version')}</Link></section>;
  return <div className="review-layout"><section><Link app={app} to="/recipes">← {bi(app, '菜谱', 'Recipes')}</Link><h1>{bi(app, '核对这道菜', 'Review this recipe')}</h1><p className="lede">{bi(app, '草稿不进入计划或统计。未知用量保持原文；确认后才成为可用的菜谱版本。', 'Drafts are excluded from plans and statistics. Preserve unknown quantities. Confirm to create a usable version.')}</p>
    <Field label={bi(app, '保存为', 'Save as')}><select value={target} onChange={event => setTarget(event.target.value)}><option value="">{bi(app, '一道新菜', 'A new recipe')}</option>{catalog.recipes.map(recipe => <option key={recipe.id} value={recipe.id}>{recipe.name} · {bi(app, '个人新版本', 'new personal version')}</option>)}</select></Field>
    {target && <label className="check-row"><input type="checkbox" checked={makeDefault} onChange={event => setMakeDefault(event.target.checked)} />{bi(app, '作为今后默认版本', 'Use as the future default')}</label>}
    <RecipeForm app={app} cacheKey={`recipe-review:${draft.id}`} initial={draft.content} confirmText={bi(app, '确认入库', 'Confirm recipe')}
      onSave={async (content, id) => { await service.saveDraft(draft.id, content, baseRevision, id); setBaseRevision(baseRevision + 1); }}
      onConfirm={async (content, id) => { const result = await service.confirmRecipeDraft(draft.id, id, undefined, { content, expectedRevision: baseRevision, ...(target ? { targetRecipeId: target, makeDefault } : {}) }); app.navigate(`/recipes/version?id=${result.versionId}`); }} />
  </section><aside className="source-panel"><h2>{bi(app, '原文对照', 'Source material')}</h2><p className="muted">{source?.author}</p>{source?.url && <a href={source.url} target="_blank" rel="noreferrer">{source.url}</a>}<pre>{source?.rawText}</pre>{draft.diagnostics.length > 0 && <div className="notice"><h3>{bi(app, '待核对', 'Needs review')}</h3><ul>{draft.diagnostics.map(item => <li key={item}>{item}</li>)}</ul></div>}{source && source.draftIds.length > 1 && <nav aria-label={bi(app, '拆分的菜谱草稿', 'Split recipe drafts')}>{source.draftIds.map((id, index) => <Link app={app} key={id} to={`/recipes/review?id=${id}`}>{index + 1}. {catalog.drafts.find(item => item.id === id)?.content.name || bi(app, '未命名', 'Untitled')}</Link>)}</nav>}</aside></div>;
}
