import { expect, it } from 'vitest';
import { HealthService, summarizeHealthDay } from '@shanjian/core/application/health/healthService';
import { glucoseMmol, healthPeriodBounds, summarizeHealthTrend } from '@shanjian/core/application/health/healthTrends';
import { MealService } from '@shanjian/core/application/meals/mealService';
import { inspectRecoveryTarget, restoreRecoveryPackage } from '@shanjian/core/application/recovery/restorer';
import { exportRecoveryPackage, parseRecoveryPackage } from '@shanjian/core/application/recovery/serializer';
import { emptyHealthDay, estimateDailyExpenditure, netEnergy } from '@shanjian/core/domain/health';
import type { HealthProfileInput } from '@shanjian/core/domain/health';
import { newId } from '@shanjian/core/domain/ids';
import type { MealInput, MealItem } from '@shanjian/core/domain/meal';
import { combineEstimates, mealItemMetric } from '@shanjian/core/domain/nutrition';
import { knownQuantity } from '@shanjian/core/domain/quantity';
import { testRepository } from './helpers';

const date = '2026-11-20';
const profile: HealthProfileInput = { heightCm: 175, birthDate: '1990-11-25', equationSex: 'male', activityFactor: 1.4 };
const packagedFood: MealItem = {
  id: 'food', itemKind: 'simple', name: 'Packaged food', versionRef: null, batchId: null, planEntryId: null,
  servings: knownQuantity(150, 'g'), nutritionMode: 'manual', nutrition: { energy: knownQuantity(200, 'kcal') },
  nutritionBasis: 'per-100g', nutritionSource: 'Package label'
};
const meal: MealInput = {
  date, eatenAt: `${date}T04:00:00.000Z`, timezone: 'Asia/Shanghai', slot: 'lunch', items: [packagedFood],
  originalNote: '', rating: null, attachments: [], manualDateConfirmed: false, duplicateAcknowledged: false
};

it('uses actual mass and volume for package-label nutrition and keeps unknown units unknown', () => {
  expect(mealItemMetric(packagedFood, [], 'energy', 'kcal').value).toEqual(knownQuantity(300, 'kcal'));
  expect(mealItemMetric({ ...packagedFood, servings: knownQuantity(0.15, 'kg') }, [], 'energy', 'kcal').value).toEqual(knownQuantity(300, 'kcal'));
  expect(mealItemMetric({ ...packagedFood, servings: knownQuantity(0.25, 'L'), nutritionBasis: 'per-100ml' }, [], 'energy', 'kcal').value).toEqual(knownQuantity(500, 'kcal'));
  expect(mealItemMetric({ ...packagedFood, servings: knownQuantity(1, 'serving') }, [], 'energy', 'kcal')).toMatchObject({
    status: 'unknown', missingReasons: ['nutrition-label-unit-mismatch']
  });
});

it('keeps a signed net range and uses age on the date of the record', () => {
  expect(estimateDailyExpenditure(date, profile, 70, [])).toMatchObject({ age: 35, totalKcal: 2276 });
  expect(estimateDailyExpenditure('2026-11-25', profile, 70, [])).toMatchObject({ age: 36, totalKcal: 2269 });
  expect(estimateDailyExpenditure('2005-11-25', profile, 70, []).totalKcal).toBeNull();
  const estimate = combineEstimates([{ kind: 'interval', unit: 'kcal', lower: 1000, upper: 2000 }], 'kcal');
  expect(netEnergy(1500, estimate, true)).toEqual({ lower: -500, upper: 500 });
  expect(netEnergy(1500, estimate, false)).toBeNull();
});

it('uses single days, Monday-start weeks, calendar months and a common glucose plotting unit', () => {
  expect(healthPeriodBounds('2026-01-01', 'day')).toEqual({ start: '2026-01-01', end: '2026-01-01' });
  expect(healthPeriodBounds('2026-01-01', 'week')).toEqual({ start: '2025-12-29', end: '2026-01-04' });
  expect(healthPeriodBounds('2024-02-29', 'month')).toEqual({ start: '2024-02-01', end: '2024-02-29' });
  expect(healthPeriodBounds('2026-12-31', 'month')).toEqual({ start: '2026-12-01', end: '2026-12-31' });
  expect(glucoseMmol({ id: 'a', time: '09:00', value: 108, unit: 'mg/dL', context: 'fasting' })).toBeCloseTo(5.994);
});

it('preserves health records through CAS, replay, meal revocation and recovery', async () => {
  const { repository, spaceId, close } = await testRepository();
  try {
    const health = new HealthService(repository, spaceId);
    const meals = new MealService(repository, spaceId);
    await health.saveProfile(profile, null, newId());
    await health.saveDay({ ...emptyHealthDay('2026-11-19'), weightKg: 70 }, null, newId());
    await health.saveDay({ ...emptyHealthDay('2026-11-21'), weightKg: 90 }, null, newId());
    const day = {
      ...emptyHealthDay(date), intakeComplete: true,
      glucose: [
        { id: 'a', time: '07:30', value: 5.1, unit: 'mmol/L', context: 'fasting' },
        { id: 'b', time: '13:30', value: 110, unit: 'mg/dL', context: 'after-meal' }
      ] as const,
      exercise: [{ id: 'c', name: 'Walk', minutes: 30, activeKcal: null }]
    };
    const input = { ...day, glucose: [...day.glucose] };
    const operation = newId();
    expect((await health.saveDay(input, null, operation)).status).toBe('applied');
    expect((await health.saveDay(input, null, operation)).status).toBe('replayed');
    await expect(health.saveDay({ ...input, weightKg: 75 }, null, newId())).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    await expect(health.saveDay({ ...input, weightKg: -1 }, 1, newId())).rejects.toThrow('HEALTH_DAY_INPUT_INVALID');
    const lunch = await meals.recordMeal(meal, newId());
    const dinner = await meals.recordMeal({ ...meal, slot: 'dinner', items: [{ ...packagedFood, nutritionMode: 'unknown' }] }, newId());
    const partial = summarizeHealthDay(await health.read(), date);
    expect(partial.weight?.date).toBe('2026-11-19');
    expect(partial.intake).toMatchObject({ status: 'partial', knownPart: knownQuantity(300, 'kcal') });
    expect(partial.expenditure.missingExerciseKcal).toBe(1);
    expect(partial.net).toBeNull();
    const partialTrend = summarizeHealthTrend(await health.read(), '2026-11-19', '2026-11-22');
    expect(partialTrend.map(row => row.weightKg)).toEqual([70, null, 90, null]);
    expect(partialTrend[1]).toMatchObject({
      glucose: input.glucose, exerciseMinutes: 30, intake: { range: { lower: 300, upper: 300 }, complete: false }, net: null
    });
    expect(partialTrend[3]).toMatchObject({ exerciseMinutes: null, intake: null, net: null });
    await health.saveDay({ ...input, exercise: [{ ...input.exercise[0], activeKcal: 200 }] }, 1, newId());
    await meals.revokeMeal(dinner.id, 1, newId());
    const complete = summarizeHealthDay(await health.read(), date);
    expect(complete.meals.map(entry => entry.meal.id)).toEqual([lunch.id]);
    expect(complete.net).toEqual({ lower: 2176, upper: 2176 });
    expect(summarizeHealthTrend(await health.read(), date, date)[0]).toMatchObject({
      intake: { range: { lower: 300, upper: 300 }, complete: true }, net: complete.net
    });
    const preview = await parseRecoveryPackage(await exportRecoveryPackage(repository, spaceId, { includeAttachments: true, excludeSecrets: true }));
    const target = await inspectRecoveryTarget(repository, preview, 'new-space');
    const restored = await restoreRecoveryPackage(repository, preview, 'new-space', newId(), { target, confirmed: true, conflictPolicy: 'reject' });
    const restoredDay = summarizeHealthDay(await new HealthService(repository, restored.spaceId).read(), date);
    expect(restoredDay.day.glucose).toEqual(input.glucose);
    expect(restoredDay.intake).toEqual(complete.intake);
    expect(restoredDay.net).toEqual(complete.net);
  } finally { await close(); }
});
