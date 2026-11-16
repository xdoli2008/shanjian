import type { AppContext } from '../../app/routeTypes';
import { useState } from 'react';
import { localDate } from '@shanjian/core/domain/derive';
import { SummaryService } from '@shanjian/core/application/summary/summaryService';
import { TodayPage, SummaryDatePicker } from './TodayPage';
import { FutureAdjustmentPage } from './FutureAdjustmentPage';
import { DataState, SpaceRequired, useData } from '../shared/ui';

export function SummaryRoute({ app }: { app: AppContext }) {
  return app.space ? <SummaryContent app={app} key={app.path} /> : <SpaceRequired app={app} />;
}
function SummaryContent({ app }: { app: AppContext }) {
  const [date, setDate] = useState(localDate(app.profile!.timezone)); const state = useData(app, () => new SummaryService(app.repository, app.space!.id).daily(date), date);
  if (!state.data || state.error) return <DataState app={app} {...state} />;
  return <><SummaryDatePicker app={app} date={date} onChange={setDate} />{app.path === '/adjust' ? <FutureAdjustmentPage app={app} facts={state.data} /> : <TodayPage app={app} facts={state.data} />}</>;
}
