import type { Locale } from '@shanjian/core/domain/types';
import { zhCN } from './zh-CN';
import { en } from './en';

export type { Locale } from '@shanjian/core/domain/types';
export type MessageKey = keyof typeof zhCN;
export function t(locale: Locale, key: MessageKey): string { return locale === 'zh-CN' ? zhCN[key] : en[key]; }
export function defineMessages<const T extends Record<string, string>>(zh: T, english: { [K in keyof T]: string }) {
  return { 'zh-CN': zh, en: english };
}
export function text<T extends Record<string, string>>(messages: { 'zh-CN': T; en: { [K in keyof T]: string } }, locale: Locale, key: keyof T): string {
  const result = messages[locale][key];
  if (typeof result !== 'string') throw new Error(`MISSING_TRANSLATION:${locale}:${String(key)}`);
  return result;
}
export const formatNumber = (locale: Locale, value: number): string => new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(value);
