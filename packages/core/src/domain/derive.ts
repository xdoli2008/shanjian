export { scaleQuantity, sumQuantities } from './quantity';
export { scaleRecipeVersion } from './recipe';
export { goalForDate } from './goal';

export function localDate(timezone: string, date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
export function addDays(isoDate: string, count: number): string {
  const date = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(date.valueOf()) || !Number.isInteger(count)) throw new Error('INVALID_DATE');
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}
export function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`))
    && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
}
