import { useState } from 'react';
import { Plus, ArrowUpRight, Trash2 } from 'lucide-react';
import type { AppContext } from '../../app/routeTypes';
import { useDraft } from '../../app/routeTypes';
import type { RecipeContent, RecipeVersion } from '@shanjian/core/domain/recipe';
import type { AiDraftHandoff } from '@shanjian/core/domain/types';
import { newId } from '@shanjian/core/domain/ids';
import { emptyRecipeContent } from '@shanjian/core/application/sources/textSource';
import { applyRecipeHandoff, RecipeService, recipeContent } from '@shanjian/core/application/recipes/recipeService';
import { QuantityInput } from '../shared/QuantityInput';
import { bi, Field, Link, useAction } from '../shared/ui';
import { AttachmentPicker } from '../shared/AttachmentPicker';
import { DuplicateSourceError } from '@shanjian/core/application/recipes/sourceMaterial';

export function RecipeForm({ app, initial, cacheKey, onSave, onConfirm, confirmText }: { app: AppContext; initial: RecipeContent; cacheKey: string;
  onSave?: (content: RecipeContent, operationId: string) => Promise<void>;
  onConfirm: (content: RecipeContent, operationId: string) => Promise<void>; confirmText: string }) {
  const [content, setContent] = useDraft(app, cacheKey, () => structuredClone(initial));
  const action = useAction(app);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const update = (patch: Partial<RecipeContent>) => { setContent(previous => ({ ...previous, ...patch })); action.reset(); };
  const split = (value: string) => value.split(/[,，\n]/).map(item => item.trim()).filter(Boolean);
  return <form noValidate onSubmit={event => { event.preventDefault(); void action.execute({ action: 'confirm', content }, id => onConfirm(content, id)); }}>
    <fieldset className="form-grid" disabled={action.busy || attachmentBusy}>
      <Field label={bi(app, '菜名', 'Recipe name')} full><input value={content.name} onChange={event => update({ name: event.target.value })} required /></Field>
      <Field label={bi(app, '基础份数', 'Base servings')}><QuantityInput app={app} label={bi(app, '基础份数', 'Base servings')} value={content.servings} onChange={servings => update({ servings })} /></Field>
      <Field label={bi(app, '时间（分钟，可留空）', 'Time (minutes, optional)')}><input type="number" min="0" value={content.minutes ?? ''} onChange={event => update({ minutes: event.target.value === '' ? null : Number(event.target.value) })} /></Field>
      <Field label={bi(app, '标签（逗号分隔）', 'Tags (comma separated)')}><input value={content.tags.join(', ')} onChange={event => update({ tags: split(event.target.value) })} /></Field>
      <Field label={bi(app, '需要的厨具', 'Equipment')}><input value={content.equipment.join(', ')} onChange={event => update({ equipment: split(event.target.value) })} /></Field>
      <section className="full"><h2>{bi(app, '食材，一项一项核对', 'Check each ingredient')}</h2><p className="muted">{bi(app, '数量未知时保留“适量”等原文。单位和生熟状态分开填写，空白不表示零。', 'Keep unknown amounts as original text. Record units and preparation state separately. Blank does not mean zero.')}</p>
        {content.ingredients.map((item, index) => <div className="ingredient-edit" key={item.id}>
          <Field label={`${bi(app, '食材', 'Ingredient')} ${index + 1}`}><input value={item.name} onChange={event => update({ ingredients: content.ingredients.map(row => row.id === item.id ? { ...row, name: event.target.value } : row) })} /></Field>
          <Field label={bi(app, '用量', 'Amount')}><QuantityInput app={app} label={`${item.name || index + 1} ${bi(app, '用量', 'amount')}`} value={item.quantity} onChange={quantity => update({ ingredients: content.ingredients.map(row => row.id === item.id ? { ...row, quantity } : row) })} /></Field>
          <Field label={bi(app, '处理状态', 'Preparation state')}><select value={item.state} onChange={event => update({ ingredients: content.ingredients.map(row => row.id === item.id ? { ...row, state: event.target.value as typeof item.state } : row) })}>
            <option value="unspecified">{bi(app, '未注明', 'Unspecified')}</option><option value="raw">{bi(app, '生重', 'Raw')}</option><option value="cooked">{bi(app, '熟重', 'Cooked')}</option><option value="dry">{bi(app, '干重', 'Dry')}</option></select></Field>
          <button type="button" className="icon-button" aria-label={`${bi(app, '移除', 'Remove')} ${item.name || index + 1}`} onClick={() => update({ ingredients: content.ingredients.filter(row => row.id !== item.id) })}><Trash2 size={20} /></button>
          <details className="full"><summary>{bi(app, '该用量的营养估计（选填，来源写入备注）', 'Nutrition for this amount (optional; cite the source in notes)')}</summary><div className="form-grid compact">
            {(['energy', 'protein', 'fat', 'carbohydrate', 'sodium'] as const).map(metric => <Field key={metric} label={metric}><QuantityInput app={app} label={`${item.name} ${metric}`} value={item.nutrition[metric] ?? { kind: 'not-recorded', unit: metric === 'energy' ? 'kcal' : metric === 'sodium' ? 'mg' : 'g' }} onChange={quantity => update({ ingredients: content.ingredients.map(row => row.id === item.id ? { ...row, nutrition: { ...row.nutrition, [metric]: quantity } } : row) })} /></Field>)}
          </div></details>
        </div>)}
        <button type="button" className="button secondary" onClick={() => update({ ingredients: [...content.ingredients, { id: newId(), name: '', quantity: { kind: 'not-recorded', unit: 'g' }, state: 'unspecified', nutrition: {} }] })}><Plus size={20} />{bi(app, '添加食材', 'Add ingredient')}</button>
      </section>
      <Field label={bi(app, '做法（每行一步）', 'Method (one step per line)')} full><textarea rows={6} value={content.steps.join('\n')} onChange={event => update({ steps: event.target.value.split('\n') })} /></Field>
      <Field label={bi(app, '备注与营养来源', 'Notes and nutrition sources')} full><textarea value={content.note} onChange={event => update({ note: event.target.value })} /></Field>
      <AttachmentPicker app={app} value={content.attachments} onChange={attachments => update({ attachments })} onBusyChange={setAttachmentBusy} />
      <div className="full">{action.status}</div><div className="form-actions full">{onSave && <button type="button" className="button secondary" onClick={() => { void action.execute({ action: 'draft', content }, id => onSave(content, id)); }}>{bi(app, '暂存草稿', 'Save draft')}</button>}
        <button type="submit" className="button primary">{confirmText}<ArrowUpRight size={20} aria-hidden="true" /></button></div>
    </fieldset>
  </form>;
}
export function RecipeEditorPage({ app, base, handoff }: { app: AppContext; base?: RecipeVersion; handoff?: AiDraftHandoff }) {
  const service = new RecipeService(app.repository, app.space!.id);
  const [label, setLabel] = useState(''); const [reason, setReason] = useState(''); const [makeDefault, setMakeDefault] = useState(false);
  const [duplicateSourceId, setDuplicateSourceId] = useState<string | null>(null);
  const saveDraft = async (content: RecipeContent, operationId: string) => {
    setDuplicateSourceId(null);
    try { const result = await service.createManualDraft(content, operationId); app.navigate(`/recipes/review?id=${result.id}`); }
    catch (cause) { if (cause instanceof DuplicateSourceError) setDuplicateSourceId(cause.sourceId); throw cause; }
  };
  return <section className="reading-width"><Link app={app} to="/recipes">← {bi(app, '菜谱', 'Recipes')}</Link><h1>{base ? bi(app, '留下自己的做法', 'Make it your own') : bi(app, '写一道拿手菜', 'Write your recipe')}</h1>
    {base && <div className="form-grid"><Field label={bi(app, '版本名称', 'Version label')}><input value={label} onChange={event => setLabel(event.target.value)} /></Field><Field label={bi(app, '修改原因', 'Reason for change')}><input value={reason} onChange={event => setReason(event.target.value)} /></Field><label className="check-row full"><input type="checkbox" checked={makeDefault} onChange={event => setMakeDefault(event.target.checked)} />{bi(app, '作为今后新计划的默认版本', 'Use as default for future new plans')}</label><p className="muted full">{bi(app, '原版和历史引用都会保留；已有计划不会自动改动。', 'The original and historical references remain. Existing plans will not change automatically.')}</p></div>}
    {handoff && <p className="notice">{bi(app, 'AI 草稿已填入，仍需核对。此时尚未创建菜谱事实。', 'AI draft loaded for review. No recipe fact has been created yet.')}</p>}
    {duplicateSourceId && <p className="notice"><Link app={app} to={`/recipes?source=${encodeURIComponent(duplicateSourceId)}`}>{bi(app, '打开已经收集的材料，继续核对', 'Open the existing source and continue reviewing')} →</Link></p>}
    <RecipeForm app={app} initial={handoff ? applyRecipeHandoff(base ? recipeContent(base) : emptyRecipeContent(), handoff) : base ? recipeContent(base) : emptyRecipeContent()} cacheKey={`recipe-edit:${handoff?.sourceDraftId ?? base?.id ?? 'new'}`} onSave={base ? undefined : saveDraft}
      confirmText={base ? bi(app, '保存新版本', 'Save new version') : bi(app, '继续核对', 'Review recipe')} onConfirm={base ? async (content, operationId) => { const result = await service.createRecipeVersion(base.recipeId, base.id, { ...content, label, changeReason: reason, makeDefault }, operationId); app.navigate(`/recipes/version?id=${result.versionId}`); } : saveDraft} />
  </section>;
}
