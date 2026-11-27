import type { QuantityState } from '@shanjian/core/domain/types';
import type { AppContext } from '../../app/routeTypes';
import { knownQuantity } from '@shanjian/core/domain/quantity';
import { bi } from './ui';

export function QuantityInput({ value, onChange, app, label, fixedUnit = false }: { value: QuantityState; onChange: (value: QuantityState) => void; app: AppContext; label: string; fixedUnit?: boolean }) {
  const raw = value.kind === 'known' || value.kind === 'known-zero' ? String(value.value) : value.kind === 'unknown-original' ? value.original : value.kind === 'interval' ? `${value.lower}–${value.upper}` : '';
  const changeRaw = (input: string) => {
    if (!input.trim()) return onChange({ kind: 'not-recorded', unit: value.unit });
    const numeric = Number(input);
    if (Number.isFinite(numeric) && numeric >= 0 && value.unit.trim()) return onChange(knownQuantity(numeric, value.unit));
    const range = input.match(/^\s*(\d+(?:\.\d+)?)\s*[–~-]\s*(\d+(?:\.\d+)?)\s*$/);
    if (range && Number(range[1]) <= Number(range[2]) && value.unit.trim()) return onChange({ kind: 'interval', lower: Number(range[1]), upper: Number(range[2]), unit: value.unit });
    onChange({ kind: 'unknown-original', original: input, unit: value.unit });
  };
  return <div className={fixedUnit ? 'quantity-input fixed-unit' : 'quantity-input'}><input aria-label={label} value={raw} placeholder={bi(app, '未记录 / 原文', 'Unrecorded / original text')} onChange={event => changeRaw(event.target.value)} />
    {!fixedUnit && <input aria-label={`${label} ${bi(app, '单位', 'unit')}`} value={value.unit} placeholder={bi(app, '单位', 'Unit')} onChange={event => onChange({ ...value, unit: event.target.value })} />}
    <span className="muted">{value.kind === 'unknown-original' ? bi(app, '保留原文，不作数值计算', 'Original text; excluded from numeric totals') : value.kind === 'not-recorded' ? bi(app, '未记录', 'Unrecorded') : value.kind === 'insufficient-data' ? bi(app, '资料不足', 'Insufficient data') : ''}</span></div>;
}
