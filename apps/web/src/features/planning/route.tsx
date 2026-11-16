import type { AppContext } from '../../app/routeTypes';
import { PlanService } from '@shanjian/core/application/planning/planService';
import { RecipeService } from '@shanjian/core/application/recipes/recipeService';
import { AiService } from '@shanjian/core/application/ai/aiService';
import { PlanningPage, PlanEntryEditor } from './PlanningPage';
import { DataState, SpaceRequired, useData } from '../shared/ui';
import { CookingService } from '@shanjian/core/application/cooking/cookingService';

export function PlanningRoute({ app }: { app: AppContext }) {
  return app.space ? <PlanContent app={app} key={app.path + app.query.toString()} /> : <SpaceRequired app={app} />;
}
function PlanContent({ app }: { app: AppContext }) {
  const service = new PlanService(app.repository, app.space!.id); const aiId = app.query.get('ai');
  const state = useData(app, async () => ({ entries: await service.list(), drafts: await service.drafts(), catalog: await new RecipeService(app.repository, app.space!.id).catalog(), batches: (await new CookingService(app.repository, app.space!.id).state()).batches, handoff: aiId ? await new AiService(app.repository, app.space!.id).handoff(aiId) : undefined }), app.query.toString());
  if (!state.data || state.error) return <DataState app={app} {...state} />;
  return app.path === '/plan/new' ? <PlanEntryEditor app={app} catalog={state.data.catalog} handoff={state.data.handoff} batches={state.data.batches} /> : <PlanningPage app={app} {...state.data} />;
}
