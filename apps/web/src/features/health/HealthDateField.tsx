import type { ComponentProps } from 'react';
import type { AppContext } from '../../app/routeTypes';
import { bi, Field } from '../shared/ui';

export function formatHealthDate(locale: AppContext['locale'], date: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}

type HealthDateFieldProps = Omit<ComponentProps<'input'>, 'type' | 'value'> & {
  app: AppContext;
  label: string;
  value: string;
};

export function HealthDateField({ app, label, value, ...input }: HealthDateFieldProps) {
  return <div className="health-date-field">
    <Field label={label}>
      <input {...input} type="date" value={value} />
      <span className="health-date-value" aria-hidden="true">{value ? formatHealthDate(app.locale, value) : bi(app, '选择日期', 'Choose a date')}</span>
    </Field>
  </div>;
}
