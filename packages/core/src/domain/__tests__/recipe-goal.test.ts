import { expect, it } from 'vitest';
import { newRecord } from '../ids';
import { knownQuantity } from '../quantity';
import { hashRecipeContent, scaleRecipeVersion } from '../recipe';
import type { RecipeContent, RecipeVersion } from '../recipe';
import { goalForDate, validateGoal } from '../goal';
import type { GoalVersion } from '../goal';

it('scales four servings to one without changing the base version or its hash', async () => {
  const content: RecipeContent = { name: '番茄蛋', servings: knownQuantity(4, 'serving'), minutes: 15,
    ingredients: [{ id: 'eggs', name: '鸡蛋', quantity: knownQuantity(4, '个'), state: 'raw', nutrition: {} }],
    steps: ['翻炒'], tags: [], equipment: [], note: '', sourceIds: [], attachments: [] };
  const hash = await hashRecipeContent(content);
  const version: RecipeVersion = { ...newRecord('recipeVersion', 'space', 'v1'), ...content, recipeId: 'recipe', contentHash: hash, basedOnVersionId: null, sequence: 1, versionKind: 'original', label: '', changeReason: '' };
  const before = structuredClone(version);
  const scaled = scaleRecipeVersion(version, 1);
  expect(scaled.ingredients[0].quantity).toEqual(knownQuantity(1, '个'));
  expect(scaled.baseVersion.contentHash).toBe(hash);
  expect(version).toEqual(before);
});
it('selects a goal by effective date and never changes a historical snapshot', () => {
  const old: GoalVersion = { ...newRecord('goalVersion', 'space', 'goal-1'), effectiveDate: '2026-11-01', source: '本人', reason: '首次设置', metrics: [{ id: 'protein', label: '蛋白质', lower: 50, upper: 60, unit: 'g', basis: 'day', scope: 'person' }] };
  const next: GoalVersion = { ...old, id: 'goal-2', effectiveDate: '2026-11-20', metrics: [{ ...old.metrics[0], lower: 55 }] };
  const snapshot = structuredClone(old);
  expect(goalForDate([next, old], '2026-11-19')?.id).toBe('goal-1');
  expect(goalForDate([next, old], '2026-11-20')?.id).toBe('goal-2');
  expect(snapshot.metrics[0].lower).toBe(50);
  expect(() => validateGoal([{ ...old.metrics[0], lower: 61 }])).toThrow('INVALID_GOAL_RANGE');
});
