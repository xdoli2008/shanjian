import { addDays } from '../../domain/derive';
import type { GlucoseReading } from '../../domain/health';
import { summarizeHealthDay } from './healthService';

export type HealthPeriod = 'day' | 'week' | 'month';
export interface ValueRange { lower: number; upper: number }

export interface HealthTrendDay {
  date: string;
  glucose: GlucoseReading[];
  weightKg: number | null;
  intake: { range: ValueRange | null; complete: boolean } | null;
  net: ValueRange | null;
  exerciseMinutes: number | null;
}

export function healthPeriodBounds(anchor: string, period: HealthPeriod) {
  if (period === 'day') return { start: anchor, end: anchor };
  const date = new Date(`${anchor}T12:00:00Z`);
  if (period === 'week') {
    const start = addDays(anchor, -((date.getUTCDay() + 6) % 7));
    return { start, end: addDays(start, 6) };
  }
  const start = `${anchor.slice(0, 7)}-01`;
  date.setUTCMonth(date.getUTCMonth() + 1, 1);
  return { start, end: addDays(date.toISOString().slice(0, 10), -1) };
}

export function glucoseMmol(reading: GlucoseReading): number {
  // NIDDK Diabetes in America, Appendix 1: Conversions.
  return reading.unit === 'mg/dL' ? reading.value * 0.0555 : reading.value;
}

export function summarizeHealthTrend(facts: Parameters<typeof summarizeHealthDay>[0], start: string, end: string): HealthTrendDay[] {
  const mealsByDate = new Map<string, typeof facts.meals>();
  for (const meal of facts.meals) {
    const group = mealsByDate.get(meal.date);
    if (group) group.push(meal);
    else mealsByDate.set(meal.date, [meal]);
  }
  const rows: HealthTrendDay[] = [];
  for (let date = start; date <= end; date = addDays(date, 1)) {
    const { day, intake, net } = summarizeHealthDay({ ...facts, meals: mealsByDate.get(date) ?? [] }, date);
    const amount = intake.knownPart;
    const range = amount?.kind === 'interval' ? { lower: amount.lower, upper: amount.upper }
      : amount?.kind === 'known' || amount?.kind === 'known-zero' ? { lower: amount.value, upper: amount.value } : null;
    rows.push({
      date, weightKg: day.weightKg, glucose: [...day.glucose].sort((a, b) => a.time.localeCompare(b.time)),
      intake: intake.status === 'not-recorded' ? null : {
        range, complete: range !== null && intake.status === 'complete' && (day.intakeComplete || day.dailyIntakeKcal !== null)
      },
      net, exerciseMinutes: day.exercise.length ? day.exercise.reduce((total, entry) => total + entry.minutes, 0) : null
    });
  }
  return rows;
}
