import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { AppContext } from '../../app/routeTypes';
import { useDraft } from '../../app/routeTypes';
import type { ActiveSpace, Profile, Space } from '@shanjian/core/domain/types';
import { newId, newRecord, recordKey } from '@shanjian/core/domain/ids';
import { profileText as t } from './messages';
import { mutationRevisionKey } from '@shanjian/core/ports/mutation';
import type { MutationCommand, MutationWrite } from '@shanjian/core/ports/mutation';
import { StorageStatusCard } from '../storage/StorageStatusCard';
import type { SaveState } from '../storage/StorageStatusCard';

interface ProfileDraft {
  spaceName: string; name: string; timezone: string; currency: string; servings: string;
  massUnit: 'g' | 'kg'; volumeUnit: 'ml' | 'l'; preferences: string; exclusions: string; equipment: string;
  profileRevision: number | null; spaceRevision: number | null;
  dirty: boolean;
}
function fromProfile(app: AppContext): ProfileDraft {
  return { spaceName: app.space?.name ?? t(app.locale, 'defaultSpace'), name: app.profile?.name ?? '',
    timezone: app.profile?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    currency: app.profile?.currency ?? 'CNY', servings: String(app.profile?.householdServings ?? 1),
    massUnit: app.profile?.defaultMassUnit ?? 'g', volumeUnit: app.profile?.defaultVolumeUnit ?? 'ml',
    preferences: app.profile?.preferences.join('，') ?? '', exclusions: app.profile?.exclusions.join('，') ?? '',
    equipment: app.profile?.equipment.join('，') ?? '', profileRevision: app.profile?.revision ?? null,
    spaceRevision: app.space?.revision ?? null, dirty: false };
}
const splitList = (value: string): string[] => value.split(/[,，\n]/).map(item => item.trim()).filter(Boolean);

export function ProfilePage({ app }: { app: AppContext }) {
  const [draft, setDraft] = useDraft(app, 'profile', () => fromProfile(app));
  const [state, setState] = useState<SaveState>('idle');
  const [error, setError] = useState<Error | null>(null);
  const pending = useRef<MutationCommand | null>(null);
  const busy = useRef(false);
  const update = <K extends keyof ProfileDraft>(key: K, value: ProfileDraft[K]) => {
    setDraft(previous => ({ ...previous, [key]: value, dirty: true })); pending.current = null; setState('idle');
  };
  const save = async () => {
    if (busy.current) return;
    busy.current = true; setError(null); setState('saving');
    try {
      if (!draft.spaceName.trim()) throw new Error(t(app.locale, 'spaceRequired'));
      const servings = Number(draft.servings);
      if (!draft.servings.trim() || !Number.isFinite(servings) || servings <= 0) throw new Error(t(app.locale, 'servingsInvalid'));
      try { new Intl.DateTimeFormat('en', { timeZone: draft.timezone }).format(); }
      catch (cause) { throw new Error(t(app.locale, 'timezoneInvalid'), { cause }); }
      if (!/^[A-Z]{3}$/.test(draft.currency)) throw new Error(t(app.locale, 'currencyInvalid'));
      if (!pending.current) {
        const spaceId = app.space?.id ?? newId();
        const space: Space = { ...(app.space ?? newRecord('space', spaceId, spaceId)), name: draft.spaceName, example: false };
        const profile: Profile = { ...(app.profile ?? newRecord('profile', spaceId, 'profile')), name: draft.name,
          timezone: draft.timezone, currency: draft.currency, householdServings: servings,
          defaultMassUnit: draft.massUnit, defaultVolumeUnit: draft.volumeUnit,
          preferences: splitList(draft.preferences), exclusions: splitList(draft.exclusions), equipment: splitList(draft.equipment) };
        const profileKey = recordKey(spaceId, 'profile', 'profile');
        const writes: MutationWrite[] = [{ store: 'spaces', key: spaceId, record: space }, { store: 'records', key: profileKey, record: profile }];
        const expectedRevisions: Record<string, number | null> = {
          [mutationRevisionKey('spaces', spaceId)]: draft.spaceRevision,
          [mutationRevisionKey('records', profileKey)]: draft.profileRevision
        };
        if (!app.space) {
          const { activeSpace: activeBefore } = await app.repository.readContext(spaceId, []);
          const active: ActiveSpace = newRecord('activeSpace', spaceId, 'activeSpace');
          writes.push({ store: 'meta', key: 'activeSpace', record: active });
          expectedRevisions[mutationRevisionKey('meta', 'activeSpace')] = activeBefore?.revision ?? null;
        }
        pending.current = { spaceId, operationId: newId(), writes, expectedRevisions };
      }
      const receipt = await app.repository.executeMutation(pending.current);
      const profileChange = receipt.changes.find(change => change.store === 'records');
      const spaceChange = receipt.changes.find(change => change.store === 'spaces');
      if (!profileChange || !spaceChange) throw new Error('PROFILE_RECEIPT_INCOMPLETE');
      setDraft(previous => ({ ...previous, profileRevision: profileChange.revision, spaceRevision: spaceChange.revision, dirty: false }));
      pending.current = null; setState('saved');
    } catch (cause) { setError(cause instanceof Error ? cause : new Error(String(cause))); setState('failed'); }
    finally { busy.current = false; }
  };
  const displayState: SaveState = state === 'idle' && app.profile && !draft.dirty && app.profile.revision === draft.profileRevision ? 'saved' : state;
  const field = (id: keyof ProfileDraft, label: string, input: ReactNode) => <div className="field" key={id}><label htmlFor={id}>{label}</label>{input}</div>;
  return <div className="profile-layout">
    <section>
      <h1>{t(app.locale, app.profile ? 'editProfile' : 'createProfile')}</h1>
      <p className="lede">{t(app.locale, 'profileIntro')}</p>
      <form className="form-grid" noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
        <fieldset className="form-grid full" disabled={state === 'saving'}>
        <legend className="sr-only">{t(app.locale, 'profile')}</legend>
        {field('spaceName', t(app.locale, 'spaceName'), <input id="spaceName" value={draft.spaceName} onChange={event => update('spaceName', event.target.value)} required autoComplete="off" />)}
        {field('name', t(app.locale, 'name'), <input id="name" value={draft.name} onChange={event => update('name', event.target.value)} autoComplete="nickname" />)}
        {field('servings', t(app.locale, 'servings'), <input id="servings" type="number" min="0.25" step="0.25" value={draft.servings} onChange={event => update('servings', event.target.value)} required />)}
        {field('timezone', t(app.locale, 'timezone'), <input id="timezone" value={draft.timezone} onChange={event => update('timezone', event.target.value)} required />)}
        {field('massUnit', t(app.locale, 'massUnit'), <select id="massUnit" value={draft.massUnit} onChange={event => update('massUnit', event.target.value === 'kg' ? 'kg' : 'g')}><option value="g">g</option><option value="kg">kg</option></select>)}
        {field('volumeUnit', t(app.locale, 'volumeUnit'), <select id="volumeUnit" value={draft.volumeUnit} onChange={event => update('volumeUnit', event.target.value === 'l' ? 'l' : 'ml')}><option value="ml">ml</option><option value="l">l</option></select>)}
        {field('currency', t(app.locale, 'currency'), <input id="currency" value={draft.currency} maxLength={3} onChange={event => update('currency', event.target.value.toUpperCase())} />)}
        <div className="field full"><label htmlFor="preferences">{t(app.locale, 'preferences')}</label><textarea id="preferences" value={draft.preferences} onChange={event => update('preferences', event.target.value)} aria-describedby="list-hint" /></div>
        <div className="field full"><label htmlFor="exclusions">{t(app.locale, 'exclusions')}</label><textarea id="exclusions" value={draft.exclusions} onChange={event => update('exclusions', event.target.value)} aria-describedby="list-hint" /></div>
        <div className="field full"><label htmlFor="equipment">{t(app.locale, 'equipment')}</label><textarea id="equipment" value={draft.equipment} onChange={event => update('equipment', event.target.value)} aria-describedby="list-hint" /></div>
        <p id="list-hint" className="muted full">{t(app.locale, 'listHint')}</p>
        {app.profile && app.profile.revision !== draft.profileRevision && <div className="notice full">
          <p>{t(app.locale, 'storageConflict')}</p><button className="text-button" type="button" onClick={() => { setDraft(fromProfile(app)); pending.current = null; setState('idle'); }}>{t(app.locale, 'reloadProfile')}</button>
        </div>}
        <div className="full"><StorageStatusCard state={displayState} locale={app.locale} error={error} objectLabel={t(app.locale, 'profile')} onRetry={() => { void save(); }} /></div>
        <div className="form-actions full"><button className="button primary" disabled={state === 'saving'} type="submit">{t(app.locale, state === 'saving' ? 'profileSaving' : app.profile ? 'save' : 'createSpace')}<ArrowUpRight size={20} aria-hidden="true" /></button>
          {app.profile && <a href="/recipes" className="button secondary" onClick={event => { event.preventDefault(); app.navigate('/recipes'); }}>{t(app.locale, 'recipes')}</a>}
        </div>
        </fieldset>
      </form>
    </section>
    <aside className="margin-note"><div className="lime-note"><h2>{t(app.locale, 'localExplainer')}</h2><p>{t(app.locale, 'localExplainerBody')}</p></div><p className="muted">{t(app.locale, 'notBackup')}</p></aside>
  </div>;
}
