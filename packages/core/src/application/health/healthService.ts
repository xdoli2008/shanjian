import type { HealthDay, HealthDayInput, HealthProfile, HealthProfileInput } from '../../domain/health';
import { emptyHealthDay, estimateDailyExpenditure, healthDayId, healthProfileId, isHealthDay, isHealthProfile, netEnergy } from '../../domain/health';
import { newRecord } from '../../domain/ids';
import { isValidMeal } from '../../domain/meal';
import { combineEstimates, combineParts, mealItemMetric } from '../../domain/nutrition';
import { knownQuantity } from '../../domain/quantity';
import type { Repository } from '../../ports/repository';
import { factPlan, idResult } from '../factPlan';
import { isMealRecord } from '../meals/mealService';
import { isRecipeVersion } from '../recipes/recipeService';

type HealthFacts = Awaited<ReturnType<HealthService['read']>>;

export function summarizeHealthDay(facts: HealthFacts, date: string) {
  const savedDay = facts.days.find(day => day.date === date);
  const day = savedDay ?? emptyHealthDay(date);
  const weight = facts.days.reduce<HealthDay | null>((latest, candidate) =>
    candidate.weightKg !== null && candidate.date <= date && (!latest || candidate.date > latest.date) ? candidate : latest, null);
  const meals = facts.meals.filter(meal => meal.date === date && isValidMeal(meal))
    .sort((a, b) => a.eatenAt.localeCompare(b.eatenAt)).map(meal => {
      const foods = meal.items.map(item => ({ item, energy: mealItemMetric(item, facts.versions, 'energy', 'kcal') }));
      return { meal, foods, energy: combineParts(foods.map(food => food.energy), 'kcal') };
    });
  const intake = day.dailyIntakeKcal === null ? combineParts(meals.map(meal => meal.energy), 'kcal')
    : combineEstimates([knownQuantity(day.dailyIntakeKcal, 'kcal')], 'kcal');
  const expenditure = estimateDailyExpenditure(date, facts.profile, weight?.weightKg ?? null, day.exercise);
  const net = netEnergy(expenditure.missingExerciseKcal ? null : expenditure.totalKcal,
    intake, day.intakeComplete || day.dailyIntakeKcal !== null);
  return { savedDay, day, weight, meals, intake, expenditure, net };
}

export class HealthService {
  constructor(readonly repository: Repository, readonly spaceId: string) {}

  async read() {
    const records = await this.repository.listRecords(this.spaceId);
    const profile = records.find(record => record.kind === 'moduleState' && record.id === healthProfileId);
    if (profile && !isHealthProfile(profile)) throw new Error('HEALTH_PROFILE_INVALID');
    const days = records.filter(record => record.kind === 'moduleState' && record.id.startsWith('health-day:')).map(record => {
      if (!isHealthDay(record)) throw new Error(`HEALTH_DAY_INVALID:${record.id}`);
      return record;
    });
    const meals = records.filter(record => record.kind === 'mealRecord').map(record => {
      if (!isMealRecord(record)) throw new Error(`INVALID_MEAL_RECORD:${record.id}`);
      return record;
    });
    return { profile: profile ?? null, days, meals, versions: records.filter(isRecipeVersion) };
  }

  async saveDay(input: HealthDayInput, expectedRevision: number | null, operationId: string) {
    const id = healthDayId(input.date);
    return this.repository.performOperation({
      spaceId: this.spaceId, operationId, operationType: 'health.save-day@1', intent: { input, expectedRevision }, parseResult: idResult,
      build: async () => {
        const previous = await this.repository.getRecord(this.spaceId, 'moduleState', id);
        const record: HealthDay = { ...(previous ?? newRecord('moduleState', this.spaceId, id)),
          kind: 'moduleState', moduleType: 'health-day', date: input.date, weightKg: input.weightKg,
          glucose: input.glucose, exercise: input.exercise, dailyIntakeKcal: input.dailyIntakeKcal, intakeComplete: input.intakeComplete };
        if (!isHealthDay(record)) throw new Error(`HEALTH_DAY_INPUT_INVALID:${input.date}`);
        return factPlan(this.spaceId, [record], { id }, { [id]: expectedRevision });
      }
    });
  }

  async saveProfile(input: HealthProfileInput, expectedRevision: number | null, operationId: string) {
    const id = healthProfileId;
    return this.repository.performOperation({
      spaceId: this.spaceId, operationId, operationType: 'health.save-profile@1', intent: { input, expectedRevision }, parseResult: idResult,
      build: async () => {
        const previous = await this.repository.getRecord(this.spaceId, 'moduleState', id);
        const record: HealthProfile = { ...(previous ?? newRecord('moduleState', this.spaceId, id)),
          kind: 'moduleState', moduleType: 'health-profile', heightCm: input.heightCm, birthDate: input.birthDate,
          equationSex: input.equationSex, activityFactor: input.activityFactor };
        if (!isHealthProfile(record)) throw new Error('HEALTH_PROFILE_INPUT_INVALID');
        return factPlan(this.spaceId, [record], { id }, { [id]: expectedRevision });
      }
    });
  }
}
