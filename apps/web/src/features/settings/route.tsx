import type { AppContext } from '../../app/routeTypes';
import { StorageStatusPage } from './StorageStatusPage';

export function SettingsRoute({ app }: { app: AppContext }) {
  return <StorageStatusPage app={app} />;
}
