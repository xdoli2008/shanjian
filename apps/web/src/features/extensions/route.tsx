import type { AppContext } from '../../app/routeTypes';
import { RuleService } from '@shanjian/core/application/rules/ruleEngine';
import { plainTextSourceAdapter } from '@shanjian/core/application/sources/textSource';
import { isObject } from '@shanjian/core/domain/types';
import { ExtensionsPage } from './ExtensionsPage';
import { DataState, SpaceRequired, useData } from '../shared/ui';

export function ExtensionsRoute({ app }: { app: AppContext }) {
  return app.space ? <ExtensionsContent app={app} /> : <SpaceRequired app={app} />;
}
function ExtensionsContent({ app }: { app: AppContext }) {
  const state = useData(app, async () => { const module = await app.repository.getRecord(app.space!.id, 'moduleState', plainTextSourceAdapter.manifest.stableId); return { packs: await new RuleService(app.repository, app.space!.id).list(), textEnabled: !module || isObject(module) && module.enabled === true }; });
  return state.data && !state.error ? <ExtensionsPage app={app} {...state.data} /> : <DataState app={app} {...state} />;
}
