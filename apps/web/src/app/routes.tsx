import type { AppContext, AppRoute } from './routeTypes';
import { t } from '../i18n/index';
import { ProfileRoute } from '../features/profile/route';
import { RecipeRoute } from '../features/recipes/route';
import { GoalRoute } from '../features/goals/route';
import { PlanningRoute } from '../features/planning/route';
import { ShoppingRoute } from '../features/shopping/route';
import { CookingRoute } from '../features/cooking/route';
import { MealRoute } from '../features/meals/route';
import { SummaryRoute } from '../features/summary/route';
import { AiRoute } from '../features/ai/route';
import { ExtensionsRoute } from '../features/extensions/route';
import { RecoveryRoute } from '../features/recovery/route';
import { SettingsRoute } from '../features/settings/route';
import { HealthRoute } from '../features/health/HealthPage';
import { HealthTrendRoute } from '../features/health/HealthTrendPage';

const routes: AppRoute[] = [
  { path: '/welcome', component: ProfileRoute }, { path: '/profile', component: ProfileRoute },
  { path: '/recipes', component: RecipeRoute }, { path: '/goals', component: GoalRoute },
  { path: '/plan', component: PlanningRoute }, { path: '/shopping', component: ShoppingRoute },
  { path: '/cook', component: CookingRoute }, { path: '/meals', component: MealRoute },
  { path: '/stats', component: MealRoute }, { path: '/ai', component: AiRoute },
  { path: '/extensions', component: ExtensionsRoute }, { path: '/recovery', component: RecoveryRoute },
  { path: '/settings', component: SettingsRoute }, { path: '/adjust', component: SummaryRoute },
  { path: '/health/trends', component: HealthTrendRoute }, { path: '/health', component: HealthRoute },
  { path: '/today', component: SummaryRoute }, { path: '/', component: SummaryRoute }
];
function MissingRoute({ app }: { app: AppContext }) {
  return <section><h1>404</h1><p>{app.path}</p><a href="/" onClick={event => { event.preventDefault(); app.navigate('/'); }}>{t(app.locale, 'today')}</a></section>;
}
export function createAppRouter(path: string): AppRoute {
  return routes.find(route => path === route.path || (route.path !== '/' && path.startsWith(route.path + '/')))
    ?? { path: '404', component: MissingRoute };
}
