import type { AppContext } from '../../app/routeTypes';
import { MealService, mealInputFromHandoff } from '@shanjian/core/application/meals/mealService';
import { MealEditor, MealLogPage, mealFromContext } from './MealLogPage';
import { StatsPage } from '../stats/StatsPage';
import { CookingService } from '@shanjian/core/application/cooking/cookingService';
import { PlanService } from '@shanjian/core/application/planning/planService';
import { RecipeService } from '@shanjian/core/application/recipes/recipeService';
import { AiService } from '@shanjian/core/application/ai/aiService';
import { bi, DataState, SpaceRequired, useData } from '../shared/ui';

export function MealRoute({ app }: { app: AppContext }) {
  return app.space ? <MealContent app={app} key={app.path + app.query.toString()} /> : <SpaceRequired app={app} />;
}
function MealContent({ app }: { app: AppContext }) {
  const state = useData(app, async () => ({ records: await new MealService(app.repository, app.space!.id).list(), drafts: await new MealService(app.repository, app.space!.id).drafts(), batches: (await new CookingService(app.repository, app.space!.id).state()).batches, catalog: await new RecipeService(app.repository, app.space!.id).catalog(), plans: await new PlanService(app.repository, app.space!.id).list(), handoff: app.query.get('ai') ? await new AiService(app.repository, app.space!.id).handoff(app.query.get('ai')!) : null }));
  if (!state.data || state.error) return <DataState app={app} {...state} />;
  if (app.path === '/stats') return <StatsPage app={app} {...state.data} />;
  const existing = state.data.records.find(record => record.id === app.query.get('id'));
  if (app.path === '/meals/edit' && !existing) return <p role="alert">{bi(app, '用餐记录不存在，请返回记录页重新选择。', 'Meal record missing. Return to the log and select again.')}</p>;
  if (app.path === '/meals/new' || app.path === '/meals/edit') {
    const savedDraft = state.data.drafts.find(item => item.id === app.query.get('draft') && item.status === 'awaitingReview');
    if (app.query.has('draft') && !savedDraft) return <p role="alert">{bi(app, '草稿已确认或不存在，请返回用餐记录。', 'Draft already confirmed or missing. Return to the meal log.')}</p>;
    const initial = existing ?? savedDraft?.input ?? mealFromContext(app, state.data.catalog, state.data.plans, state.data.batches);
    return <MealEditor app={app} initial={state.data.handoff ? mealInputFromHandoff(state.data.handoff, initial) : initial} existing={existing} savedDraft={savedDraft} recent={state.data.records} catalog={state.data.catalog} batches={state.data.batches} />;
  }
  return <MealLogPage app={app} records={state.data.records} batches={state.data.batches} drafts={state.data.drafts} />;
}
