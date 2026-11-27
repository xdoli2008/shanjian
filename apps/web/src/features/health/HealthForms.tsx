import { useRef } from 'react';
import type { AppContext } from '../../app/routeTypes';
import { useDraft } from '../../app/routeTypes';
import { activityFactors, emptyHealthDay, glucoseContexts } from '@shanjian/core/domain/health';
import type { ExerciseEntry, GlucoseReading, HealthDay, HealthDayInput, HealthProfile, HealthProfileInput } from '@shanjian/core/domain/health';
import { newId } from '@shanjian/core/domain/ids';
import type { HealthService } from '@shanjian/core/application/health/healthService';
import { bi, Field, useAction } from '../shared/ui';
import { HealthDateField } from './HealthDateField';

type GlucoseDraft = Omit<GlucoseReading, 'value'> & { value: string };
type ExerciseDraft = Omit<ExerciseEntry, 'minutes' | 'activeKcal'> & { minutes: string; activeKcal: string };
const numberOrNull = (value: string) => value.trim() === '' ? null : Number(value);

function dayDraft(date: string, saved: HealthDay | undefined) {
  const day = saved ?? emptyHealthDay(date);
  return {
    revision: saved?.revision ?? null,
    weight: String(day.weightKg ?? ''),
    glucose: day.glucose.map<GlucoseDraft>(reading => ({ ...reading, value: String(reading.value) })),
    exercise: day.exercise.map<ExerciseDraft>(entry => ({ ...entry, minutes: String(entry.minutes), activeKcal: String(entry.activeKcal ?? '') })),
    dailyIntake: String(day.dailyIntakeKcal ?? ''),
    intakeComplete: day.intakeComplete
  };
}

function Conflict({ app, onReload }: { app: AppContext; onReload: () => void }) {
  return <div className="notice" role="alert">
    <p>{bi(app, '本机记录已有新版本。载入新版本后可重新编辑。', 'A newer local version is available. Load it before editing again.')}</p>
    <button className="text-button" type="button" onClick={onReload}>{bi(app, '放弃未保存修改并载入', 'Discard unsaved changes and load')}</button>
  </div>;
}

export function HealthDayForm({ app, date, saved, service }: { app: AppContext; date: string; saved: HealthDay | undefined; service: HealthService }) {
  const [draft, setDraft] = useDraft(app, `health-day-form:${date}`, () => dayDraft(date, saved));
  const action = useAction(app);
  const pendingFocus = useRef<string | null>(null);
  const focusAdded = (element: HTMLInputElement | null, id: string) => {
    if (element && pendingFocus.current === id) { pendingFocus.current = null; element.focus(); }
  };
  const update = (patch: Partial<typeof draft>) => { setDraft(current => ({ ...current, ...patch })); action.reset(); };
  const updateGlucose = (id: string, patch: Partial<GlucoseDraft>) => update({
    glucose: draft.glucose.map(reading => reading.id === id ? { ...reading, ...patch } : reading)
  });
  const updateExercise = (id: string, patch: Partial<ExerciseDraft>) => update({
    exercise: draft.exercise.map(entry => entry.id === id ? { ...entry, ...patch } : entry)
  });
  const contextNames = [
    bi(app, '空腹', 'Fasting'), bi(app, '餐前', 'Before a meal'), bi(app, '餐后', 'After a meal'),
    bi(app, '睡前', 'Before bed'), bi(app, '其他', 'Other')
  ];
  const conflict = (saved?.revision ?? 0) > (draft.revision ?? 0);
  return <form id="health-day-form" tabIndex={-1} className="health-record-form" onSubmit={event => {
    event.preventDefault();
    const input: HealthDayInput = {
      date, weightKg: numberOrNull(draft.weight),
      glucose: draft.glucose.map(reading => ({ ...reading, value: Number(reading.value) })),
      exercise: draft.exercise.map(entry => ({ ...entry, name: entry.name.trim(), minutes: Number(entry.minutes), activeKcal: numberOrNull(entry.activeKcal) })),
      dailyIntakeKcal: numberOrNull(draft.dailyIntake), intakeComplete: draft.intakeComplete
    };
    void action.execute({ input, revision: draft.revision }, async id => {
      await service.saveDay(input, draft.revision, id);
      setDraft(current => ({ ...current, revision: (current.revision ?? 0) + 1 }));
    });
  }}>
    <fieldset disabled={action.busy}>
      <legend className="sr-only">{bi(app, '编辑当天健康记录', 'Edit daily health entries')}</legend>
      <section className="health-section">
        <h2>{bi(app, '体重与全天摄入', 'Weight and daily intake')}</h2>
        <div className="form-grid">
          <Field label={bi(app, '当天体重（kg）', 'Weight on this date (kg)')}>
            <input type="number" min="1" max="1000" step="any" value={draft.weight} onChange={event => update({ weight: event.target.value })} />
          </Field>
          <Field label={bi(app, '手填全天总热量（kcal，可选）', 'Daily intake override (kcal, optional)')}>
            <input type="number" min="0" max="100000" step="any" value={draft.dailyIntake}
              onChange={event => update({ dailyIntake: event.target.value, intakeComplete: false })} />
          </Field>
          <p className="muted full">{bi(app, '留空时汇总已确认的餐食。填写后，全天汇总使用手填值。', 'Leave blank to sum confirmed meals. A manually entered total takes precedence for that day.')}</p>
          {!draft.dailyIntake && <label className="check-row full"><input type="checkbox" checked={draft.intakeComplete}
            onChange={event => update({ intakeComplete: event.target.checked })} />
            {bi(app, '我已记全当天的摄入，可以计算净消耗', 'I have logged all intake for this day. Calculate net expenditure.')}
          </label>}
        </div>
      </section>

      <section className="health-section">
        <h2>{bi(app, '血糖', 'Blood glucose')}</h2>
        {draft.glucose.length === 0 && <p className="muted">{bi(app, '当天还没有血糖记录。', 'No glucose readings for this day.')}</p>}
        {draft.glucose.map((reading, index) => <fieldset className="form-grid health-entry" key={reading.id}>
          <legend>{bi(app, '血糖记录', 'Glucose reading')} {index + 1}</legend>
          <Field label={bi(app, '测量时间', 'Measurement time')}><input type="time" required value={reading.time}
            onChange={event => updateGlucose(reading.id, { time: event.target.value })} /></Field>
          <Field label={bi(app, '测量情境', 'Measurement context')}><select value={reading.context}
            onChange={event => updateGlucose(reading.id, { context: event.target.value as GlucoseReading['context'] })}>
            {glucoseContexts.map((context, i) => <option value={context} key={context}>{contextNames[i]}</option>)}
          </select></Field>
          <Field label={bi(app, '血糖读数', 'Glucose value')}><input type="number" min="0.01" max="10000" step="any" required
            ref={element => focusAdded(element, reading.id)}
            value={reading.value} onChange={event => updateGlucose(reading.id, { value: event.target.value })} /></Field>
          <Field label={bi(app, '血糖单位', 'Glucose unit')}><select value={reading.unit}
            onChange={event => updateGlucose(reading.id, { unit: event.target.value === 'mg/dL' ? 'mg/dL' : 'mmol/L' })}>
            <option value="mmol/L">mmol/L</option><option value="mg/dL">mg/dL</option>
          </select></Field>
          <button className="text-button full" type="button" onClick={() => update({ glucose: draft.glucose.filter(entry => entry.id !== reading.id) })}>
            {bi(app, '移除血糖记录', 'Remove glucose reading')} {index + 1}
          </button>
        </fieldset>)}
        <button className="button secondary" type="button" onClick={() => {
          const time = new Intl.DateTimeFormat('en-GB', { timeZone: app.profile!.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format();
          const id = newId();
          pendingFocus.current = id;
          update({ glucose: [...draft.glucose, { id, time, value: '', unit: draft.glucose.at(-1)?.unit ?? 'mmol/L', context: 'other' }] });
        }}>{bi(app, '添加血糖读数', 'Add glucose reading')}</button>
      </section>

      <section className="health-section">
        <h2>{bi(app, '运动', 'Exercise')}</h2>
        {draft.exercise.length === 0 && <p className="muted">{bi(app, '当天还没有运动记录。', 'No exercise entries for this day.')}</p>}
        {draft.exercise.map((entry, index) => <fieldset className="form-grid health-entry" key={entry.id}>
          <legend>{bi(app, '运动记录', 'Exercise entry')} {index + 1}</legend>
          <Field label={bi(app, '运动项目', 'Activity')} full><input required maxLength={120} value={entry.name}
            ref={element => focusAdded(element, entry.id)}
            onChange={event => updateExercise(entry.id, { name: event.target.value })} /></Field>
          <Field label={bi(app, '时长（分钟）', 'Duration (minutes)')}><input type="number" min="1" max="1440" required value={entry.minutes}
            onChange={event => updateExercise(entry.id, { minutes: event.target.value })} /></Field>
          <Field label={bi(app, '额外消耗（kcal，可选）', 'Additional active energy (kcal, optional)')}>
            <input type="number" min="0" max="100000" step="any" value={entry.activeKcal}
              onChange={event => updateExercise(entry.id, { activeKcal: event.target.value })} />
          </Field>
          <button className="text-button full" type="button" onClick={() => update({ exercise: draft.exercise.filter(item => item.id !== entry.id) })}>
            {bi(app, '移除运动记录', 'Remove exercise entry')} {index + 1}
          </button>
        </fieldset>)}
        {draft.exercise.length > 0 && <p className="muted">{bi(app, '可填写设备显示的活动热量。只填写日常活动系数以外的额外消耗。', 'Use active calories from a device if available. Enter only energy beyond your usual activity level.')}</p>}
        <button className="button secondary" type="button" onClick={() => {
          const id = newId();
          pendingFocus.current = id;
          update({ exercise: [...draft.exercise, { id, name: '', minutes: '', activeKcal: '' }] });
        }}>{bi(app, '添加运动', 'Add exercise')}</button>
      </section>
      <div className="health-save">
        {conflict && <Conflict app={app} onReload={() => update(dayDraft(date, saved))} />}
        {action.status}
        <button className="button primary" type="submit" disabled={conflict}>{bi(app, '保存当天记录', 'Save daily entries')}</button>
      </div>
    </fieldset>
  </form>;
}

function profileDraft(saved: HealthProfile | null) {
  const equationSex: HealthProfileInput['equationSex'] | '' = saved?.equationSex ?? '';
  return {
    revision: saved?.revision ?? null, height: String(saved?.heightCm ?? ''), birthDate: saved?.birthDate ?? '',
    equationSex, activityFactor: saved?.activityFactor ?? 1.4
  };
}

export function HealthProfileForm({ app, saved, today, service }: { app: AppContext; saved: HealthProfile | null; today: string; service: HealthService }) {
  const [draft, setDraft] = useDraft(app, 'health-profile-form', () => profileDraft(saved));
  const action = useAction(app);
  const update = (patch: Partial<typeof draft>) => { setDraft(current => ({ ...current, ...patch })); action.reset(); };
  const conflict = (saved?.revision ?? 0) > (draft.revision ?? 0);
  const factorLabels = [bi(app, '久坐为主', 'Mostly sedentary'), bi(app, '轻量活动', 'Lightly active'), bi(app, '中等活动', 'Moderately active')];
  return <section id="health-profile" tabIndex={-1} className="health-profile">
    <h2>{bi(app, '消耗估算参数', 'Expenditure settings')}</h2>
    <p className="muted">{bi(app, '身高、年龄、公式参数和体重用于估算。历史日期使用当时或更早记录的最近一次体重，以及这里的当前设置。', 'The estimate uses height, age, the equation setting and weight. Past dates use the latest weight on or before that day and the current settings here.')}</p>
    <form onSubmit={event => {
      event.preventDefault();
      if (!draft.equationSex) return;
      const input: HealthProfileInput = {
        heightCm: Number(draft.height), birthDate: draft.birthDate, equationSex: draft.equationSex, activityFactor: draft.activityFactor
      };
      void action.execute({ input, revision: draft.revision }, async id => {
        await service.saveProfile(input, draft.revision, id);
        setDraft(current => ({ ...current, revision: (current.revision ?? 0) + 1 }));
      });
    }}>
      <fieldset className="health-profile-fields" disabled={action.busy}>
        <legend className="sr-only">{bi(app, '编辑消耗估算参数', 'Edit the expenditure settings')}</legend>
        <Field label={bi(app, '身高（cm）', 'Height (cm)')}><input type="number" min="50" max="300" step="any" required value={draft.height}
          onChange={event => update({ height: event.target.value })} /></Field>
        <HealthDateField app={app} label={bi(app, '出生日期', 'Date of birth')} required value={draft.birthDate} max={today}
          onChange={event => update({ birthDate: event.target.value })} />
        <Field label={bi(app, '公式的生理性别参数', 'Sex parameter for the equation')}><select required value={draft.equationSex}
          onChange={event => update({ equationSex: event.target.value === 'male' ? 'male' : event.target.value === 'female' ? 'female' : '' })}>
          <option value="">{bi(app, '选择参数', 'Choose a parameter')}</option>
          <option value="female">{bi(app, '女性', 'Female')}</option>
          <option value="male">{bi(app, '男性', 'Male')}</option>
        </select></Field>
        <Field label={bi(app, '日常活动水平', 'Usual activity level')}><select value={draft.activityFactor}
          onChange={event => update({ activityFactor: activityFactors.find(factor => String(factor) === event.target.value) ?? draft.activityFactor })}>
          {activityFactors.map((factor, index) => <option key={factor} value={factor}>{factorLabels[index]} · {factor.toFixed(1)}</option>)}
        </select></Field>
        <p className="muted">{bi(app, '日常活动水平用于估算平时的消耗。单独记录的运动额外计入。', 'This estimates routine expenditure. Separately tracked exercise is added on top.')}</p>
        {conflict && <Conflict app={app} onReload={() => update(profileDraft(saved))} />}
        {action.status}
        <button type="submit" className="button secondary" disabled={conflict}>{bi(app, '保存估算参数', 'Save settings')}</button>
      </fieldset>
    </form>
  </section>;
}
