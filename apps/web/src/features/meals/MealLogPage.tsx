import { useState } from 'react';
import type { AppContext } from '../../app/routeTypes';
import { draftScope, useDraft } from '../../app/routeTypes';
import type { MealInput, MealItem, MealRecord } from '@shanjian/core/domain/meal';
import { isValidMeal } from '@shanjian/core/domain/meal';
import type { PlanEntry } from '@shanjian/core/domain/planning';
import { mealSlots } from '@shanjian/core/domain/planning';
import type { CookingBatch } from '@shanjian/core/domain/cooking';
import { newId } from '@shanjian/core/domain/ids';
import { isIsoDate, localDate } from '@shanjian/core/domain/derive';
import { knownQuantity } from '@shanjian/core/domain/quantity';
import { metricUnits, nutritionLabelFactor } from '@shanjian/core/domain/nutrition';
import type { RecipeCatalog } from '@shanjian/core/application/recipes/recipeService';
import { MealService } from '@shanjian/core/application/meals/mealService';
import type { MealFormDraft } from '@shanjian/core/application/meals/mealService';
import { slotText } from '../planning/labels';
import { QuantityInput } from '../shared/QuantityInput';
import { QuantityStateText } from '../../ui/QuantityStateText';
import { bi, Field, Link, useAction } from '../shared/ui';
import { AttachmentPicker } from '../shared/AttachmentPicker';
import { AttachmentList } from '../shared/AttachmentList';
export function emptyMealItem(): MealItem { return { id: newId(), itemKind: 'simple', name: '', versionRef: null, batchId: null, planEntryId: null, servings: knownQuantity(1, 'serving'), nutritionMode: 'unknown', nutrition: {}, nutritionBasis: 'total', nutritionSource: '' }; }
export function mealFromContext(app: AppContext, catalog: RecipeCatalog, plans: PlanEntry[], batches: CookingBatch[]): MealInput {
  const selected = plans.find(entry => entry.id === app.query.get('plan')); const batch = batches.find(item => item.id === app.query.get('batch'));
  const items: MealItem[] = selected ? plans.filter(entry => entry.date === selected.date && entry.slot === selected.slot && entry.status === 'planned').map(entry => {
    const linkedBatch = batches.find(item => item.id === entry.batchId); return { ...emptyMealItem(), itemKind: entry.itemKind, name: entry.name, versionRef: entry.versionRef ?? linkedBatch?.versionRef ?? null, batchId: entry.batchId, planEntryId: entry.id, servings: knownQuantity(entry.servings, 'serving'), nutritionMode: entry.versionRef || linkedBatch ? 'recipe' : 'unknown' };
  }) : batch ? [{ ...emptyMealItem(), itemKind: 'leftover', name: catalog.versions.find(version => version.id === batch.versionRef.versionId)?.name ?? '', versionRef: batch.versionRef, batchId: batch.id, servings: knownQuantity(1, 'serving'), nutritionMode: 'recipe' }] : [emptyMealItem()];
  const requestedDate = app.query.get('date');
  const date = selected?.date ?? (requestedDate && isIsoDate(requestedDate) ? requestedDate : localDate(app.profile!.timezone));
  const slot = selected?.slot ?? mealSlots.find(value => value === app.query.get('slot')) ?? 'lunch';
  return { date, eatenAt: new Date().toISOString(), timezone: app.profile!.timezone, slot, items, originalNote: '', rating: null, attachments: [], manualDateConfirmed: false, duplicateAcknowledged: false };
}
const deviceDateTime = (instant: string): string => { const date = new Date(instant); return new Date(date.valueOf() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
export function MealEditor({ app, initial, existing, savedDraft, recent, catalog, batches }: { app: AppContext; initial: MealInput; existing?: MealRecord; savedDraft?: MealFormDraft; recent: MealRecord[]; catalog: RecipeCatalog; batches: CookingBatch[] }) {
  const [draft, setDraft] = useDraft(app, `meal-form:${existing?.id ?? app.query.toString()}`, () => ({ ...structuredClone(initial), occurredLocal: deviceDateTime(initial.eatenAt), baseRevision: existing?.revision ?? null, draftId: savedDraft?.id ?? `meal-draft:${newId()}`, savedDraftRevision: savedDraft?.revision ?? 0 }));
  const action = useAction(app); const update = (patch: Partial<typeof draft>) => { setDraft(previous => ({ ...previous, ...patch })); action.reset(); };
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const updateItem = (id: string, patch: Partial<MealItem>) => update({ items: draft.items.map(item => item.id === id ? { ...item, ...patch } : item) });
  const duplicates = draft.items.flatMap(item => item.versionRef ? [item.versionRef.recipeId] : []); const hasDuplicates = new Set(duplicates).size !== duplicates.length;
  const naturalDate = Number.isFinite(Date.parse(draft.occurredLocal)) ? localDate(draft.timezone, new Date(draft.occurredLocal)) : null;
  const readInput = (): MealInput => ({ date: draft.date, eatenAt: new Date(draft.occurredLocal).toISOString(), timezone: draft.timezone, slot: draft.slot, items: draft.items, originalNote: draft.originalNote, rating: draft.rating, attachments: draft.attachments, manualDateConfirmed: draft.manualDateConfirmed, duplicateAcknowledged: draft.duplicateAcknowledged });
  const fromHealth = app.query.get('from') === 'health';
  const returnTo = fromHealth ? `/health?date=${encodeURIComponent(draft.date)}` : '/meals';
  return <section className="reading-width"><Link app={app} to={returnTo}>← {fromHealth ? bi(app, '每日健康记录', 'Daily health journal') : bi(app, '用餐记录', 'Meal log')}</Link><h1>{existing ? bi(app, '修订这一餐', 'Revise this meal') : bi(app, '记下这一餐', 'A note for this meal')}</h1><p className="lede">{bi(app, '只有确认后才计入实际。计划和制作记录各自保留；不知道的份量与营养可以保持未知。', 'Only confirmed records count as actual eating. Plans and cooking stay separate. Unknown portions and nutrition can remain unknown.')}</p>
    <form onSubmit={event => { event.preventDefault(); void action.execute(draft, async id => {
      const input = readInput();
      const service = new MealService(app.repository, app.space!.id); if (existing) await service.reviseMeal(existing.id, input, draft.baseRevision!, id); else await service.recordMeal(input, id, draft.savedDraftRevision > 0 ? { draftId: draft.draftId, expectedDraftRevision: draft.savedDraftRevision } : null); app.drafts.delete(`${draftScope(app)}:meal-form:${existing?.id ?? app.query.toString()}`); app.navigate(fromHealth ? returnTo : '/');
    }); }}><fieldset className="form-grid" disabled={action.busy || attachmentBusy}>
      {!existing && recent.some(isValidMeal) && <Field label={bi(app, '从最近一餐带入食物（替换当前食物）', 'Use foods from a recent meal (replaces current foods)')} full><select value="" onChange={event => { const meal = recent.find(value => value.id === event.target.value); if (meal) update({ items: meal.items.map(item => ({ ...structuredClone(item), id: newId(), batchId: null, planEntryId: null, itemKind: item.itemKind === 'leftover' ? item.versionRef ? 'recipe' : 'simple' : item.itemKind })), duplicateAcknowledged: false }); }}><option value="">{bi(app, '选择最近记录', 'Choose a recent record')}</option>{recent.filter(isValidMeal).sort((a, b) => b.eatenAt.localeCompare(a.eatenAt)).slice(0, 20).map(meal => <option value={meal.id} key={meal.id}>{meal.date} · {slotText(app, meal.slot)} · {meal.items.map(item => item.name).join(' / ')}</option>)}</select></Field>}
      <Field label={bi(app, '归属日期', 'Meal date')}><input type="date" value={draft.date} onChange={event => update({ date: event.target.value })} /></Field><Field label={bi(app, '餐次', 'Meal')}><select value={draft.slot} onChange={event => update({ slot: event.target.value as MealInput['slot'] })}>{mealSlots.map(slot => <option key={slot} value={slot}>{slotText(app, slot)}</option>)}</select></Field><Field label={bi(app, '发生时刻（设备时区）', 'Time eaten (device timezone)')} full><input type="datetime-local" value={draft.occurredLocal} onChange={event => update({ occurredLocal: event.target.value })} /></Field><p className="muted full">{draft.timezone} · {bi(app, '按档案时区的自然日', 'Calendar day in your profile timezone')}: {naturalDate ?? bi(app, '时间格式有误', 'Invalid time')}</p>
      {naturalDate !== draft.date && <label className="check-row full notice"><input type="checkbox" checked={draft.manualDateConfirmed} onChange={event => update({ manualDateConfirmed: event.target.checked })} />{bi(app, '已核对跨午夜或补记情况，明确归到所选日期。', 'I reviewed the midnight/backfill difference and chose this meal date explicitly.')}</label>}
      {draft.items.map((item, index) => <section key={item.id} className="meal-item-editor full"><h2>{bi(app, '这餐的第', 'Item')} {index + 1} {bi(app, '项', '')}</h2><div className="form-grid"><Field label={bi(app, '食物类型', 'Food type')}><select value={item.itemKind} onChange={event => updateItem(item.id, { itemKind: event.target.value as MealItem['itemKind'], versionRef: null, batchId: null, nutritionMode: 'unknown' })}><option value="recipe">{bi(app, '菜谱', 'Recipe')}</option><option value="simple">{bi(app, '简单食物', 'Simple food')}</option><option value="eating-out">{bi(app, '外食 / 自由记录', 'Eating out / free text')}</option><option value="leftover">{bi(app, '制作批次 / 剩余熟食', 'Cooking batch / leftovers')}</option></select></Field>
        {item.itemKind === 'recipe' && <Field label={bi(app, '实际菜谱版本', 'Actual recipe version')}><select value={item.versionRef?.versionId ?? ''} onChange={event => { const version = catalog.versions.find(value => value.id === event.target.value); if (version) updateItem(item.id, { name: version.name, versionRef: { recipeId: version.recipeId, versionId: version.id, contentHash: version.contentHash }, nutritionMode: 'recipe' }); }}><option value="">—</option>{catalog.versions.map(version => <option key={version.id} value={version.id}>{version.name} · V{version.sequence}</option>)}</select></Field>}
        {(item.itemKind === 'leftover' || item.itemKind === 'recipe') && <Field label={bi(app, '关联制作批次（可不选）', 'Linked cooking batch (optional)')} full><select value={item.batchId ?? ''} onChange={event => { const batch = batches.find(value => value.id === event.target.value); updateItem(item.id, batch ? { batchId: batch.id, versionRef: batch.versionRef, name: catalog.versions.find(version => version.id === batch.versionRef.versionId)?.name ?? item.name, nutritionMode: 'recipe' } : { batchId: null }); }}><option value="">{bi(app, '不关联批次', 'No batch')}</option>{batches.filter(batch => batch.remainingServings > 0 || batch.id === item.batchId).map(batch => <option key={batch.id} value={batch.id}>{catalog.versions.find(version => version.id === batch.versionRef.versionId)?.name} · {batch.date} · {batch.remainingServings} {bi(app, '份剩余', 'servings left')}</option>)}</select></Field>}
        <Field label={bi(app, '食物名称', 'Food name')}><input value={item.name} onChange={event => updateItem(item.id, { name: event.target.value })} /></Field><Field label={bi(app, '实际吃的数量', 'Amount actually eaten')}><QuantityInput app={app} label={`${bi(app, '实际吃的数量', 'Amount actually eaten')} ${index + 1}`} value={item.servings} onChange={servings => updateItem(item.id, { servings })} /></Field>
        {item.planEntryId && <p className="muted full">{bi(app, '关联原计划，实际份量可不同；原计划仍可追溯。', 'Linked to the original plan. Actual portions may differ; the plan remains traceable.')}</p>}
        <Field label={bi(app, '热量和营养来源', 'Calorie and nutrition source')} full>
          <select value={item.nutritionMode} onChange={event => updateItem(item.id, { nutritionMode: event.target.value as MealItem['nutritionMode'] })}>
            <option value="unknown">{bi(app, '未知，只记录吃过', 'Unknown; record the event only')}</option>
            {item.versionRef && <option value="recipe">{bi(app, '按核对菜谱与实际份数', 'Verified recipe and actual servings')}</option>}
            <option value="manual">{bi(app, '填写包装标示或其他来源', 'Enter a package label or other source')}</option>
          </select>
        </Field>
        {item.nutritionMode === 'manual' && <>
          <Field label={bi(app, '填写的是', 'Values describe')}>
            <select value={item.nutritionBasis} onChange={event => updateItem(item.id, { nutritionBasis: event.target.value as MealItem['nutritionBasis'] })}>
              <option value="total">{bi(app, '本次实际食用的总量', 'Total actually eaten')}</option>
              <option value="portion">{bi(app, '每 1 个记录单位', 'Per one recorded unit')}</option>
              <option value="per-100g">{bi(app, '每 100 克', 'Per 100 g')}</option>
              <option value="per-100ml">{bi(app, '每 100 毫升', 'Per 100 mL')}</option>
            </select>
          </Field>
          <Field label={bi(app, '估算来源', 'Estimate source')}><input value={item.nutritionSource} placeholder={bi(app, '例如包装营养表', 'For example, the package label')}
            onChange={event => updateItem(item.id, { nutritionSource: event.target.value })} /></Field>
          {(item.nutritionBasis === 'per-100g' || item.nutritionBasis === 'per-100ml') && nutritionLabelFactor(item.nutritionBasis, item.servings.unit) === null &&
            <p className="notice full">{item.nutritionBasis === 'per-100g'
              ? bi(app, '实际食用单位填 g 或 kg，即可按重量算热量。', 'Enter actual weight in g or kg to calculate calories.')
              : bi(app, '实际食用单位填 ml 或 l，即可按体积算热量。', 'Enter actual volume in mL or L to calculate calories.')}</p>}
          <Field label={bi(app, '热量（kcal）', 'Calories (kcal)')} full>
            <QuantityInput app={app} label={`${bi(app, '热量（kcal）', 'Calories (kcal)')} ${index + 1}`}
              value={item.nutrition.energy ?? { kind: 'not-recorded', unit: 'kcal' }}
              fixedUnit={!item.nutrition.energy || item.nutrition.energy.unit === 'kcal'}
              onChange={quantity => updateItem(item.id, { nutrition: { ...item.nutrition, energy: quantity } })} />
          </Field>
          <details className="full"><summary>{bi(app, '其他营养数据', 'Other nutrition data')}</summary>
            <div className="form-grid">
              {Object.entries(metricUnits).filter(([metric]) => metric !== 'energy').map(([metric, unit]) =>
                <Field label={metric} key={metric}><QuantityInput app={app} label={`${index + 1} ${metric}`}
                  value={item.nutrition[metric] ?? { kind: 'not-recorded', unit }}
                  onChange={quantity => updateItem(item.id, { nutrition: { ...item.nutrition, [metric]: quantity } })} /></Field>)}
            </div>
          </details>
        </>}
        <button type="button" className="text-button" onClick={() => update({ items: draft.items.filter(value => value.id !== item.id) })}>{bi(app, '移除这项食物', 'Remove this item')}</button></div>
      </section>)}
      <button type="button" className="button secondary" onClick={() => update({ items: [...draft.items, emptyMealItem()] })}>{bi(app, '再加一项食物', 'Add another food')}</button>{hasDuplicates && <label className="check-row full notice"><input type="checkbox" checked={draft.duplicateAcknowledged} onChange={event => update({ duplicateAcknowledged: event.target.checked })} />{bi(app, '同一菜谱出现多次，已核对这是不同份量；吃过次数按同餐去重。', 'I reviewed repeated recipes as separate portions. Eating counts are deduplicated within a meal.')}</label>}
      <AttachmentPicker app={app} value={draft.attachments} onChange={attachments => update({ attachments })} onBusyChange={setAttachmentBusy} />
      <Field label={bi(app, '原始备注', 'Original note')} full><textarea value={draft.originalNote} onChange={event => update({ originalNote: event.target.value })} /></Field><Field label={bi(app, '本餐评分（可不填）', 'Meal rating (optional)')}><select value={draft.rating ?? ''} onChange={event => update({ rating: event.target.value ? Number(event.target.value) : null })}><option value="">—</option>{[1, 2, 3, 4, 5].map(value => <option key={value}>{value}</option>)}</select></Field><div className="full">{action.status}</div>{!existing && <><p className="muted full">{bi(app, '暂存草稿会保存在本机，刷新后可从用餐记录继续；确认前不计入实际。最近食物不会沿用旧批次或旧计划的消费关联。', 'Drafts are saved locally and can be resumed from the meal log after reload. They do not count as actual eating. Recent foods do not reuse old batch or plan consumption links.')}</p><button className="button secondary" type="button" onClick={() => { void action.execute({ saveDraft: draft }, async id => { await new MealService(app.repository, app.space!.id).saveMealDraft(readInput(), draft.draftId, draft.savedDraftRevision || null, id); setDraft(previous => ({ ...previous, savedDraftRevision: previous.savedDraftRevision + 1 })); }); }}>{bi(app, '暂存这餐草稿', 'Save this meal draft')}</button></>}<button className="button primary" type="submit" data-testid={existing ? 'meal-revision' : 'meal-confirm'}>{existing ? bi(app, '确认修订并重算', 'Confirm revision and recompute') : bi(app, '确认吃过', 'Confirm actual eating')}</button>
    </fieldset></form>
  </section>;
}
function MealRow({ app, record, batches }: { app: AppContext; record: MealRecord; batches: CookingBatch[] }) {
  const [confirm, setConfirm] = useState(false); const action = useAction(app);
  return <article className="ledger-row"><div><h2>{record.items.map(item => item.name).join(' / ')}</h2><p className="record-meta">{record.date} · {slotText(app, record.slot)}</p>{record.items.map(item => <p key={item.id}>{item.name} · <QuantityStateText locale={app.locale} quantity={item.servings} />{item.batchId ? ` · ${bi(app, '来自制作批次', 'from cooking batch')}` : ''}</p>)}<p>{record.originalNote}</p><p className="muted">{isValidMeal(record) ? bi(app, '已确认吃过', 'Confirmed eating') : bi(app, '已撤销，不计入实际', 'Revoked; excluded from actuals')} · {record.timezone} · {record.revisionCount > 0 ? bi(app, '已修订', 'Revised') : ''}</p>{record.goalSnapshotId && <p className="technical">{bi(app, '使用当时目标快照', 'Uses historical goal snapshot')}: {record.goalSnapshotId}</p>}</div>
    {record.attachments.length > 0 && <AttachmentList app={app} refs={record.attachments} />}{isValidMeal(record) && <div><Link app={app} to={`/meals/edit?id=${record.id}`}>{bi(app, '修订这餐', 'Revise this meal')}</Link><button className="text-button" onClick={() => setConfirm(!confirm)}>{bi(app, '查看撤销影响', 'Review revocation impact')}</button>{confirm && <div className="notice"><p>{bi(app, '撤销会重算实际、吃过次数与批次剩余，原始记录进入追溯历史。', 'Revocation recomputes actuals, eating counts and batch remainders. The original stays in audit history.')}</p>{batches.filter(batch => record.items.some(item => item.batchId === batch.id)).map(batch => <p key={batch.id}>{batch.date} · {bi(app, '当前剩余', 'Current remaining')} {batch.remainingServings}</p>)}<button type="button" className="button secondary" disabled={action.busy} onClick={() => { void action.execute({ revoke: record.id, revision: record.revision }, async id => { await new MealService(app.repository, app.space!.id).revokeMeal(record.id, record.revision, id); setConfirm(false); }); }}>{bi(app, '确认撤销并重算', 'Confirm revocation and recompute')}</button></div>}{action.status}</div>}
  </article>;
}
export function MealLogPage({ app, records, batches, drafts }: { app: AppContext; records: MealRecord[]; batches: CookingBatch[]; drafts: MealFormDraft[] }) {
  const [limit, setLimit] = useState(20); const [date, setDate] = useState(''); const selected = app.query.get('record'); const filtered = records.filter(record => (!date || record.date === date) && (!selected || record.id === selected)).sort((a, b) => b.eatenAt.localeCompare(a.eatenAt));
  return <section><div className="page-heading"><div><h1>{bi(app, '用餐记录', 'Your meal journal')}</h1></div><Link app={app} to="/meals/new" className="button primary">{bi(app, '补记一餐', 'Record a meal')}</Link></div>{drafts.some(item => item.status === 'awaitingReview') && <section><h2>{bi(app, '待确认的草稿', 'Drafts awaiting confirmation')}</h2>{drafts.filter(item => item.status === 'awaitingReview').map(item => <p key={item.id}><Link app={app} to={`/meals/new?draft=${item.id}`}>{item.input.date} · {item.input.items.map(food => food.name || bi(app, '未命名食物', 'Unnamed food')).join(' / ')} · {bi(app, '继续核对', 'Continue review')}</Link></p>)}</section>}<div className="toolbar"><Field label={bi(app, '按日期查看', 'Filter by date')}><input type="date" value={date} onChange={event => setDate(event.target.value)} /></Field><Link app={app} to="/stats">{bi(app, '看做过与吃过的统计', 'View cooking and eating statistics')}</Link></div><div className="list-stack">{filtered.slice(0, limit).map(record => <MealRow key={record.id} app={app} record={record} batches={batches} />)}</div>{filtered.length === 0 && <p className="empty-state">{bi(app, '这一天尚未记录。没有记录不表示吃了零。', 'No record for this day. Unrecorded does not mean zero.')}</p>}{filtered.length > limit && <button className="button secondary" onClick={() => setLimit(value => value + 20)}>{bi(app, '再看 20 条', 'Show 20 more')}</button>}</section>;
}
