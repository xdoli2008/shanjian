import type { MealRecord } from '../../domain/meal';
const cell = (value: string) => `"${value.replace(/"/g, '""')}"`;
export function mealsCsv(records: MealRecord[]): Blob {
  const rows = [['id', 'date', 'eatenAt', 'timezone', 'meal', 'status', 'food', 'quantityState', 'originalNote'], ...records.flatMap(record => record.items.map(item => [record.id, record.date, record.eatenAt, record.timezone, record.slot, record.status, item.name, JSON.stringify(item.servings), record.originalNote]))];
  // 表格软件可能把外部原文当公式，导出时明确加文字前缀。
  const text = rows.map(row => row.map(value => cell(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value)).join(',')).join('\r\n');
  return new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8' });
}
