import type { AppContext } from '../../app/routeTypes';
import { RecipeService } from '@shanjian/core/application/recipes/recipeService';
import { RecipeCollectionPage } from './RecipeCollectionPage';
import { RecipeCapturePage } from './RecipeCapturePage';
import { RecipeReviewPage } from './RecipeReviewPage';
import { RecipeEditorPage } from './RecipeEditorPage';
import { RecipeVersionPage } from './RecipeVersionPage';
import { bi, DataState, SpaceRequired, useData } from '../shared/ui';
import { AiService } from '@shanjian/core/application/ai/aiService';
import { AdaptRecipePage } from './AdaptRecipePage';
import { CookingService } from '@shanjian/core/application/cooking/cookingService';
import { MealService, summarizeRecipeStats } from '@shanjian/core/application/meals/mealService';
import type { RecipeCatalog } from '@shanjian/core/application/recipes/recipeService';

export function RecipeRoute({ app }: { app: AppContext }) {
  if (!app.space) return <SpaceRequired app={app} />;
  return <RecipeContentRoute app={app} key={app.path + app.query.toString()} />;
}
function RecipeContentRoute({ app }: { app: AppContext }) {
  const state = useData(app, () => new RecipeService(app.repository, app.space!.id).catalog());
  const aiId = app.query.get('ai');
  const ai = useData(app, async () => aiId ? new AiService(app.repository, app.space!.id).handoff(aiId) : null, aiId ?? '');
  if (app.path === '/recipes/capture') return <RecipeCapturePage app={app} />;
  if (app.path === '/recipes/new') return aiId ? ai.data && !ai.error ? <RecipeEditorPage app={app} handoff={ai.data} /> : <DataState app={app} {...ai} /> : <RecipeEditorPage app={app} />;
  if (!state.data || state.error) return <DataState app={app} {...state} />;
  const id = app.query.get('id'); const catalog = state.data;
  if (app.path === '/recipes/review') {
    const draft = catalog.drafts.find(item => item.id === id);
    return draft ? <RecipeReviewPage app={app} draft={draft} catalog={catalog} /> : <p role="alert">{bi(app, '草稿不存在，请返回菜谱集重新选择。', 'Draft missing. Return to recipes and select again.')}</p>;
  }
  if (app.path === '/recipes/version' || app.path === '/recipes/edit' || app.path === '/recipes/adapt') {
    const version = catalog.versions.find(item => item.id === id);
    return version ? app.path === '/recipes/edit' ? <RecipeEditorPage app={app} base={version} /> : app.path === '/recipes/adapt' ? <AdaptRecipePage app={app} version={version} /> : <RecipeVersionPage app={app} version={version} catalog={catalog} /> : <p role="alert">{bi(app, '版本不存在，请返回菜谱集重新选择。', 'Version missing. Return to recipes and select again.')}</p>;
  }
  return <RecipeCollectionWithStats app={app} catalog={catalog} />;
}
function RecipeCollectionWithStats({ app, catalog }: { app: AppContext; catalog: RecipeCatalog }) {
  const state = useData(app, async () => { const meals = await new MealService(app.repository, app.space!.id).list(); const { batches } = await new CookingService(app.repository, app.space!.id).state(); return { stats: summarizeRecipeStats(meals, batches, { start: '0001-01-01', end: '9999-12-31' }), recentIds: [...new Set(batches.sort((a, b) => b.completedAt.localeCompare(a.completedAt)).map(batch => batch.versionRef.recipeId))] }; });
  return state.data && !state.error ? <RecipeCollectionPage app={app} catalog={catalog} {...state.data} /> : <DataState app={app} {...state} />;
}
