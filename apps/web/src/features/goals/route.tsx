import type { AppContext } from '../../app/routeTypes';
import { GoalService } from '@shanjian/core/application/goals/goalService';
import { GoalPage } from './GoalPage';
import { GoalEditorPage } from './GoalEditorPage';
import { DataState, SpaceRequired, useData } from '../shared/ui';

export function GoalRoute({ app }: { app: AppContext }) {
  return app.space ? <GoalContent app={app} /> : <SpaceRequired app={app} />;
}
function GoalContent({ app }: { app: AppContext }) {
  const state = useData(app, () => new GoalService(app.repository, app.space!.id).listGoalVersions());
  if (app.path === '/goals/new') return <GoalEditorPage app={app} />;
  return state.data && !state.error ? <GoalPage app={app} versions={state.data} /> : <DataState app={app} {...state} />;
}
