import type { AppContext } from '../../app/routeTypes';
import { RecoveryPage } from './RecoveryPage';
import { SpaceRequired } from '../shared/ui';

export function RecoveryRoute({ app }: { app: AppContext }) {
  return app.space ? <RecoveryPage app={app} key={app.space.id} /> : <SpaceRequired app={app} />;
}
