import { isIsoDate } from './derive';
import type { Estimate } from './nutrition';
import type { RevisionedRecord } from './types';
import { isObject, isRevisionedRecord } from './types';

export const glucoseContexts = ['fasting', 'before-meal', 'after-meal', 'bedtime', 'other'] as const;
export const activityFactors = [1.4, 1.6, 1.8] as const;
export const healthProfileId = 'health-profile';
export const healthDayId = (date: string) => `health-day:${date}`;

export interface GlucoseReading {
  id: string;
  time: string;
  value: number;
  unit: 'mmol/L' | 'mg/dL';
  context: typeof glucoseContexts[number];
}

export interface ExerciseEntry {
  id: string;
  name: string;
  minutes: number;
  activeKcal: number | null;
}

export interface HealthProfileInput {
  heightCm: number;
  birthDate: string;
  equationSex: 'female' | 'male';
  activityFactor: typeof activityFactors[number];
}

export interface HealthDayInput {
  date: string;
  weightKg: number | null;
  glucose: GlucoseReading[];
  exercise: ExerciseEntry[];
  dailyIntakeKcal: number | null;
  intakeComplete: boolean;
}

export interface HealthProfile extends RevisionedRecord, HealthProfileInput {
  kind: 'moduleState';
  moduleType: 'health-profile';
}

export interface HealthDay extends RevisionedRecord, HealthDayInput {
  kind: 'moduleState';
  moduleType: 'health-day';
}

export const emptyHealthDay = (date: string): HealthDayInput => ({
  date, weightKg: null, glucose: [], exercise: [], dailyIntakeKcal: null, intakeComplete: false
});

function boundedNumber(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum;
}

export function isCalorieAmount(value: unknown): value is number {
  return boundedNumber(value, 0, 100_000);
}

function hasUniqueIds<T extends { id: string }>(value: unknown, check: (item: unknown) => item is T): value is T[] {
  return Array.isArray(value) && value.every(check) && new Set(value.map(item => item.id)).size === value.length;
}

function isGlucoseReading(value: unknown): value is GlucoseReading {
  return isObject(value) && typeof value.id === 'string' && value.id.length > 0
    && typeof value.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.time)
    && boundedNumber(value.value, 0.01, 10_000) && (value.unit === 'mmol/L' || value.unit === 'mg/dL')
    && glucoseContexts.some(context => context === value.context);
}

function isExerciseEntry(value: unknown): value is ExerciseEntry {
  return isObject(value) && typeof value.id === 'string' && value.id.length > 0
    && typeof value.name === 'string' && value.name.trim().length > 0 && value.name.length <= 120
    && boundedNumber(value.minutes, 1, 1440) && Number.isInteger(value.minutes)
    && (value.activeKcal === null || isCalorieAmount(value.activeKcal));
}

export function isHealthDay(value: unknown): value is HealthDay {
  return isRevisionedRecord(value) && value.kind === 'moduleState' && isObject(value) && value.moduleType === 'health-day'
    && typeof value.date === 'string' && isIsoDate(value.date) && value.id === healthDayId(value.date)
    && (value.weightKg === null || boundedNumber(value.weightKg, 1, 1000))
    && hasUniqueIds(value.glucose, isGlucoseReading) && hasUniqueIds(value.exercise, isExerciseEntry)
    && (value.dailyIntakeKcal === null || isCalorieAmount(value.dailyIntakeKcal)) && typeof value.intakeComplete === 'boolean';
}

export function isHealthProfile(value: unknown): value is HealthProfile {
  return isRevisionedRecord(value) && value.kind === 'moduleState' && isObject(value) && value.moduleType === 'health-profile'
    && value.id === healthProfileId && boundedNumber(value.heightCm, 50, 300)
    && typeof value.birthDate === 'string' && isIsoDate(value.birthDate)
    && (value.equationSex === 'male' || value.equationSex === 'female')
    && activityFactors.some(factor => factor === value.activityFactor);
}

export function estimateDailyExpenditure(date: string, profile: HealthProfileInput | null, weightKg: number | null, exercise: ExerciseEntry[]) {
  const loggedActiveKcal = exercise.reduce((total, entry) => total + (entry.activeKcal ?? 0), 0);
  const missingExerciseKcal = exercise.filter(entry => entry.activeKcal === null).length;
  const age = profile ? Number(date.slice(0, 4)) - Number(profile.birthDate.slice(0, 4))
    - Number(date.slice(5) < profile.birthDate.slice(5)) : null;
  // Mifflin–St Jeor 的研究样本为 19–78 岁。日常活动系数不包含单独记账的运动。
  const restingKcal = profile && weightKg !== null && age !== null && age >= 19 && age <= 78
    ? 9.99 * weightKg + 6.25 * profile.heightCm - 4.92 * age + (profile.equationSex === 'male' ? 5 : -161)
    : null;
  const baselineKcal = restingKcal !== null && restingKcal > 0 && profile ? restingKcal * profile.activityFactor : null;
  return { age, missingExerciseKcal,
    totalKcal: baselineKcal === null ? null : Math.round(baselineKcal + loggedActiveKcal) };
}

export function netEnergy(expenditureKcal: number | null, intake: Estimate, complete: boolean) {
  if (expenditureKcal === null || !complete || intake.status !== 'complete') return null;
  const value = intake.value;
  if (value.kind === 'interval') return { lower: expenditureKcal - value.upper, upper: expenditureKcal - value.lower };
  if (value.kind === 'known' || value.kind === 'known-zero') {
    const net = expenditureKcal - value.value;
    return { lower: net, upper: net };
  }
  return null;
}
