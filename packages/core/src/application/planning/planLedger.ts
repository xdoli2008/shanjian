import { newRecord, recordKey } from '../../domain/ids';
import type { Repository } from '@shanjian/core/ports/repository';
import type { MutationCheck } from '@shanjian/core/ports/mutation';
export async function nextPlanLedger(repository: Repository, spaceId: string) {
  return await repository.getRecord(spaceId, 'moduleState', 'plan-index') ?? newRecord('moduleState', spaceId, 'plan-index');
}
export function planLedgerCheck(spaceId: string, revision: number | null): MutationCheck {
  return { store: 'records', key: recordKey(spaceId, 'moduleState', 'plan-index'), revision };
}
