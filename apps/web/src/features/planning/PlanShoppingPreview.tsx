import type { AppContext } from '../../app/routeTypes';
import type { PlanItemInput } from '@shanjian/core/domain/planning';
import type { ShoppingDiff } from '@shanjian/core/domain/shopping';
import { PlanService } from '@shanjian/core/application/planning/planService';
import { ShoppingDiffView } from '../shopping/ShoppingPage';
import { bi, DataState, useAction, useData } from '../shared/ui';
export type PlanReview = { kind: 'entry'; input: PlanItemInput; entryId: string; baseRevision: number | null } | { kind: 'cancel'; entryId: string; baseRevision: number } | { kind: 'draft'; draftId: string; baseRevision: number };
export function PlanShoppingPreview({ app, review, label, onConfirm }: { app: AppContext; review: PlanReview; label: string; onConfirm: (approval: ShoppingDiff[], operationId: string) => Promise<void> }) {
  const service = new PlanService(app.repository, app.space!.id); const action = useAction(app);
  const state = useData(app, () => review.kind === 'entry' ? service.previewChange(review.input, review.entryId) : review.kind === 'cancel' ? service.previewCancellation(review.entryId) : service.previewDraft(review.draftId), JSON.stringify(review));
  if (!state.data || state.error) return <DataState app={app} {...state} />;
  return <div className="plan-shopping-review">{state.data.length ? state.data.map(diff => <ShoppingDiffView app={app} key={diff.cycleId} diff={diff} />) : <p className="muted">{bi(app, '本次没有关联采购需求变化。', 'No linked shopping demand changes.')}</p>}<button type="button" className="button primary" disabled={action.busy} onClick={() => { void action.execute({ review, approval: state.data }, id => onConfirm(state.data!, id)); }}>{label}</button>{action.status}</div>;
}
