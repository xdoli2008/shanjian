import type { AppContext } from '../../app/routeTypes';
import { ProfilePage } from './ProfilePage';
export function ProfileRoute({ app }: { app: AppContext }) { return <ProfilePage app={app} />; }
