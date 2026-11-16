import { expect, it } from 'vitest';
import { testRecipe, testRepository } from './helpers';
import { adaptRecipeDraft, evaluateRulePacks, parseRulePack, RuleService } from '@shanjian/core/application/rules/ruleEngine';
import { RecipeService } from '@shanjian/core/application/recipes/recipeService';
import { plainTextSourceAdapter } from '@shanjian/core/application/sources/textSource';
import { newId } from '@shanjian/core/domain/ids';
const pack = { stableId: 'user-no-sugar', version: '1.0.0', source: 'Self', license: 'User-provided', compatibility: 'shanjian-rules@1', permissions: ['read-recipe', 'create-review-draft'], status: 'enabled', rules: [{ id: 'omit', condition: { field: 'ingredient.name', operator: 'contains', operand: '糖', sourceRef: 'Personal preference' }, action: { operator: 'omit-ingredient', ingredientRef: '', operand: '' } }] };
it.each([{ permissions: ['read-recipe'] }, { permissions: [] }])('stores inspectable permissions $permissions but refuses an unauthorized adaptation', async ({ permissions }) => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const version = await testRecipe(repository, spaceId); const service = new RuleService(repository, spaceId); const input = { ...pack, permissions }; await service.add(input, newId());
    expect((await service.list())[0].permissions).toEqual(permissions); const before = await new RecipeService(repository, spaceId).catalog();
    const diff = await service.preview(version.id, { dates: [], entryIds: [], includeExecuted: false, includeLocked: false });
    expect(diff.evaluation.status).toBe('permission_denied'); expect(diff.evaluation.permissionDenials[0]).toMatchObject({ stableId: pack.stableId, missingPermissions: expect.arrayContaining(['create-review-draft']) }); expect(diff.after).toEqual(diff.before); expect(diff.evaluation.actions).toEqual([]);
    expect((await new RecipeService(repository, spaceId).catalog()).versions).toEqual(before.versions);
  } finally { await close(); }
});
it('binds an adaptation to both rule and module revisions in the owner transaction', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const version = await testRecipe(repository, spaceId); const rules = new RuleService(repository, spaceId); const recipes = new RecipeService(repository, spaceId); await rules.add(pack, newId());
    const scope = { dates: [], entryIds: [], includeExecuted: false as const, includeLocked: false as const }; const diff = await rules.preview(version.id, scope); expect(diff.evaluation.status).toBe('review');
    await rules.setEnabled(pack.stableId, false, newId());
    await expect(recipes.createRecipeVersion(version.recipeId, version.id, diff.after, newId(), { checks: diff.checks })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' }); expect((await recipes.catalog()).versions).toHaveLength(1);
    await rules.setEnabled(pack.stableId, true, newId()); const current = await rules.preview(version.id, scope); const record = (await rules.list())[0];
    await repository.putRecord({ ...record, permissions: ['read-recipe'] }, { expectedRevision: record.revision, operationId: newId() });
    await expect(recipes.createRecipeVersion(version.recipeId, version.id, current.after, newId(), { checks: current.checks })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' }); expect((await recipes.catalog()).versions).toHaveLength(1);
  } finally { await close(); }
});
it('rejects unknown schema fields and operators, including nested script payloads', () => {
  expect(parseRulePack(pack).rules).toHaveLength(1);
  for (const value of [{ ...pack, script: 'arbitrary' }, { ...pack, rules: [{ ...pack.rules[0], code: 'arbitrary' }] }, { ...pack, rules: [{ ...pack.rules[0], action: { ...pack.rules[0].action, operator: 'run-code' } }] }, { ...pack, rules: [{ ...pack.rules[0], condition: { ...pack.rules[0].condition, script: 'arbitrary' } }] }]) expect(() => parseRulePack(value)).toThrow('RULE_SCHEMA_REJECTED');
});
it('reports opposing actions instead of overwriting by order and preserves unknown original quantities', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const version = await testRecipe(repository, spaceId); const first = parseRulePack(pack); const second = parseRulePack({ ...pack, stableId: 'replace', rules: [{ ...pack.rules[0], action: { ...pack.rules[0].action, operator: 'replace-ingredient', operand: '蜂蜜' } }] });
    expect(evaluateRulePacks(version, [first, second]).status).toBe('conflict'); const conflict = adaptRecipeDraft(version, [first, second], { dates: [], entryIds: [], includeExecuted: false, includeLocked: false }); expect(conflict.after).toEqual(conflict.before);
    const adapted = adaptRecipeDraft(version, [first], { dates: [], entryIds: [], includeExecuted: false, includeLocked: false }); expect(adapted.after.ingredients.some(item => item.name === '糖')).toBe(false); expect(adapted.after.ingredients.find(item => item.name === '盐')?.quantity).toMatchObject({ kind: 'unknown-original', original: '适量' });
  } finally { await close(); }
});
it('disables new source jobs while preserving existing source material and recipe versions', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const version = await testRecipe(repository, spaceId); const sources = new RecipeService(repository, spaceId); const rules = new RuleService(repository, spaceId);
    await rules.setEnabled(plainTextSourceAdapter.manifest.stableId, false, newId()); await expect(sources.saveSourceMaterial({ kind: 'text', rawText: '新材料' }, newId())).rejects.toThrow('SOURCE_MODULE_DISABLED');
    expect((await sources.getVersion(version.id)).contentHash).toBe(version.contentHash); expect((await sources.catalog()).sources[0].rawText).toContain('适量');
  } finally { await close(); }
});
