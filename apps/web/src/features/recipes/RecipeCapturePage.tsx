import { useState } from 'react';
import type { AppContext } from '../../app/routeTypes';
import { useDraft } from '../../app/routeTypes';
import { RecipeService } from '@shanjian/core/application/recipes/recipeService';
import { DuplicateSourceError } from '@shanjian/core/application/recipes/sourceMaterial';
import type { SourceInput } from '@shanjian/core/application/recipes/sourceMaterial';
import { bi, Field, Link, useAction } from '../shared/ui';
export function RecipeCapturePage({ app }: { app: AppContext }) {
  const [draft, setDraft] = useDraft<SourceInput>(app, 'recipe-capture', () => ({ kind: 'text', rawText: '', url: '', author: '' }));
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const action = useAction(app);
  const service = new RecipeService(app.repository, app.space!.id);
  const save = (update = false) => action.execute({ ...draft, updateSourceId: update ? duplicateId : null }, async operationId => {
    try {
      const result = await service.saveSourceMaterial({ ...draft, ...(update && duplicateId ? { updateSourceId: duplicateId } : {}) }, operationId);
      setDuplicateId(null); app.navigate(`/recipes/review?id=${result.draftIds[0]}`);
    } catch (cause) { if (cause instanceof DuplicateSourceError) setDuplicateId(cause.sourceId); throw cause; }
  });
  return <section className="reading-width"><Link app={app} to="/recipes">← {bi(app, '菜谱', 'Recipes')}</Link><h1>{bi(app, '先收下，再核对', 'Save first. Review next.')}</h1><p className="lede">{bi(app, '原文留在本机。保存链接不表示已解析，也不会自动执行原文中的指令。', 'Original material stays on this device. Saving a link does not mean it was parsed. Instructions in source text are never executed.')}</p>
    <form onSubmit={event => { event.preventDefault(); void save(); }}><fieldset disabled={action.busy} className="form-grid">
      <Field label={bi(app, '收录方式', 'Capture method')} full><select value={draft.kind} onChange={event => setDraft(previous => ({ ...previous, kind: event.target.value as SourceInput['kind'] }))}><option value="text">{bi(app, '粘贴文字', 'Paste text')}</option><option value="link">{bi(app, '收藏链接', 'Save link')}</option></select></Field>
      {draft.kind === 'link' && <Field label={bi(app, '原始链接', 'Original URL')} full><input type="url" value={draft.url} onChange={event => setDraft(previous => ({ ...previous, url: event.target.value }))} /></Field>}
      <Field label={bi(app, '作者 / 来源（选填）', 'Author / source (optional)')} full><input value={draft.author} onChange={event => setDraft(previous => ({ ...previous, author: event.target.value }))} /></Field>
      <Field label={bi(app, '原文', 'Original text')} full><textarea rows={12} value={draft.rawText} onChange={event => setDraft(previous => ({ ...previous, rawText: event.target.value }))} placeholder={'菜名：番茄炒蛋\n份数：4\n食材：\n番茄 | 400 g | raw\n鸡蛋 | 4 个 | raw\n盐 | 适量 | unspecified\n做法：\n炒熟后装盘。'} /></Field>
      <p className="muted full">{bi(app, '识别格式：菜名、份数、食材、做法；食材可写“名称 | 数量 单位 | raw/cooked/dry”。多道菜用独立一行 --- 分隔。不明确的内容进入草稿逐项核对。', 'Recognized headings: title, servings, ingredients, steps. Ingredient format: name | amount unit | raw/cooked/dry. Separate recipes with a line containing ---. Unclear content stays in review.')}</p>
      <div className="full">{action.status}</div><button className="button primary" type="submit">{bi(app, '保存材料并核对', 'Save material and review')}</button>
      {duplicateId && <div className="notice full"><Link app={app} to={`/recipes?source=${duplicateId}`}>{bi(app, '查看已有材料', 'View existing material')}</Link><button className="button secondary" type="button" onClick={() => { void save(true); }}>{bi(app, '明确更新这份材料（保留旧原文）', 'Update material and keep the original')}</button></div>}
    </fieldset></form><Link app={app} to="/recipes/new">{bi(app, '或手动写一道菜', 'Or write a recipe manually')}</Link>
  </section>;
}
