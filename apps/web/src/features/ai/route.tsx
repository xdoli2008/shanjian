import type { AppContext } from '../../app/routeTypes';
import { AiService } from '@shanjian/core/application/ai/aiService';
import { AiSettingsPage } from './AiSettingsPage';
import { AiJobsPage } from './AiJobsPage';
import { DataState, SpaceRequired, useData } from '../shared/ui';

export function AiRoute({ app }: { app: AppContext }) {
  return app.space ? <AiContent app={app} /> : <SpaceRequired app={app} />;
}
function AiContent({ app }: { app: AppContext }) {
  const service = new AiService(app.repository, app.space!.id);
  const state = useData(app, async () => ({ config: await service.config(), jobs: await service.jobs() }));
  return state.data && !state.error ? <div className="feature-stack"><AiSettingsPage app={app} config={state.data.config} /><AiJobsPage app={app} jobs={state.data.jobs} /></div> : <DataState app={app} {...state} />;
}
