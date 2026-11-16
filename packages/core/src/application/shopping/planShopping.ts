import type { Repository } from '@shanjian/core/ports/repository';
import type { PlanEntry } from '../../domain/planning';
import type { ShoppingDiff, ShoppingList } from '../../domain/shopping';
import { canonicalJson } from '../../domain/types';
import { RecipeService } from '../recipes/recipeService';
import { collectShoppingDemand, recomputeShoppingDiff, ShoppingService } from './shoppingService';
export async function previewPlanShoppingDiffs(repository: Repository, spaceId: string, entries: PlanEntry[], ledgerRevision: number | null): Promise<ShoppingDiff[]> {
  const state = await new ShoppingService(repository, spaceId).state();
  if (state.ledgerRevision !== ledgerRevision) throw new Error('PLAN_CHANGED_RELOAD_BEFORE_PREVIEW');
  const catalog = await new RecipeService(repository, spaceId).catalog(); const diffs: ShoppingDiff[] = [];
  for (const cycle of state.cycles.filter(item => !item.closed)) {
    const list = state.lists.find(item => item.cycleId === cycle.id); if (!list) throw new Error('SHOPPING_LIST_MISSING');
    const demand = collectShoppingDemand(entries, cycle, catalog);
    if (canonicalJson({ ...demand, planRevisions: {} }) !== canonicalJson({ ...list.demand, planRevisions: {} })) diffs.push(recomputeShoppingDiff(list, demand, state.facts, state.ledgerRevision));
  }
  return diffs.sort((a, b) => a.cycleId.localeCompare(b.cycleId));
}
export async function approvedShoppingRecords(repository: Repository, spaceId: string, entries: PlanEntry[], ledgerRevision: number | null, approval?: ShoppingDiff[]): Promise<ShoppingList[]> {
  const diffs = await previewPlanShoppingDiffs(repository, spaceId, entries, ledgerRevision);
  if (canonicalJson(diffs) !== canonicalJson(approval ?? [])) throw new Error('SHOPPING_PREVIEW_REQUIRED_OR_STALE: review affected cycles before applying the plan.');
  const state = await new ShoppingService(repository, spaceId).state();
  return diffs.map(diff => {
    const list = state.lists.find(item => item.cycleId === diff.cycleId); if (!list || list.revision !== diff.expectedRevision) throw new Error('SHOPPING_CHANGED_REVIEW_AGAIN');
    return { ...list, demand: diff.demand, appliedAt: new Date().toISOString() };
  });
}
