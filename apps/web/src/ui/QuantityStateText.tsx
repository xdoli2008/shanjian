import { formatNumber, t } from '../i18n/index';
import type { Locale, QuantityState } from '@shanjian/core/domain/types';

export function QuantityStateText({ quantity, locale }: { quantity: QuantityState; locale: Locale }) {
  const value = quantity.kind === 'known' ? `${formatNumber(locale, quantity.value)} ${quantity.unit}`
    : quantity.kind === 'known-zero' ? `0 ${quantity.unit} · ${t(locale, 'knownZero')}`
    : quantity.kind === 'interval' ? `${formatNumber(locale, quantity.lower)}–${formatNumber(locale, quantity.upper)} ${quantity.unit}`
    : quantity.kind === 'unknown-original' ? `${t(locale, 'unknown')}${quantity.original ? ` · ${quantity.original}` : ''}`
    : quantity.kind === 'not-recorded' ? t(locale, 'notRecorded') : `${t(locale, 'insufficient')} · ${quantity.missingReasons.join(', ')}`;
  return <span className="quantity-text" data-quantity-kind={quantity.kind}>{value}</span>;
}
