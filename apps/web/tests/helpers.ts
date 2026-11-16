import { deleteDB } from 'idb';
import { LocalRepository } from '@shanjian/platform-browser/storage/repository';
import { newId, newRecord } from '@shanjian/core/domain/ids';
import type { ActiveSpace, Profile, Space } from '@shanjian/core/domain/types';
import { mutationRevisionKey } from '@shanjian/platform-browser/storage/mutation';
import { RecipeService } from '@shanjian/core/application/recipes/recipeService';
export async function testRepository() {
  const repository = new LocalRepository(`shanjian-test-${newId()}`); const spaceId = newId();
  const space: Space = { ...newRecord('space', spaceId, spaceId), name: 'Test only', example: true };
  const profile: Profile = { ...newRecord('profile', spaceId, 'profile'), name: 'Test', timezone: 'Asia/Shanghai', currency: 'CNY', householdServings: 1, defaultMassUnit: 'g', defaultVolumeUnit: 'ml', preferences: [], exclusions: [], equipment: [] };
  const active: ActiveSpace = newRecord('activeSpace', spaceId, 'activeSpace');
  const profileKey = JSON.stringify([spaceId, 'profile', 'profile']);
  await repository.executeMutation({ spaceId, operationId: newId(), writes: [{ store: 'spaces', key: spaceId, record: space }, { store: 'records', key: profileKey, record: profile }, { store: 'meta', key: 'activeSpace', record: active }], expectedRevisions: { [mutationRevisionKey('spaces', spaceId)]: null, [mutationRevisionKey('records', profileKey)]: null, [mutationRevisionKey('meta', 'activeSpace')]: null } });
  return { repository, spaceId, close: async () => { repository.close(); await deleteDB(repository.databaseName); } };
}
export async function testRecipe(repository: LocalRepository, spaceId: string, text = '菜名：家常菜\n份数：4\n时间：20\n食材：\n番茄 | 400 g | raw\n糖 | 20 g | raw\n盐 | 适量 | unspecified\n做法：\n炒熟。') {
  const service = new RecipeService(repository, spaceId); const capture = await service.saveSourceMaterial({ kind: 'text', rawText: text }, newId());
  const result = await service.confirmRecipeDraft(capture.draftIds[0], newId()); return service.getVersion(result.versionId);
}
