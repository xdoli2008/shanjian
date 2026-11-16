import type { AppContext } from '../../app/routeTypes';
import { ShoppingPage } from './ShoppingPage';
import { ShoppingService } from '@shanjian/core/application/shopping/shoppingService';
import { DataState, SpaceRequired, useData } from '../shared/ui';

export function ShoppingRoute({ app }: { app: AppContext }) {
  return app.space ? <ShoppingContent app={app} /> : <SpaceRequired app={app} />;
}
function ShoppingContent({ app }: { app: AppContext }) {
  const state = useData(app, () => new ShoppingService(app.repository, app.space!.id).state());
  return state.data && !state.error ? <ShoppingPage app={app} state={state.data} /> : <DataState app={app} {...state} />;
}
