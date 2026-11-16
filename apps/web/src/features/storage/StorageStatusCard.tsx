import { Check, LoaderCircle } from 'lucide-react';
import type { Locale } from '@shanjian/core/domain/types';
import { t } from '../../i18n/index';
import { RepositoryError } from '@shanjian/core/ports/errors';
import { StatusBanner } from '../../ui/StatusBanner';

export type SaveState = 'idle' | 'saving' | 'saved' | 'failed';
export function StorageStatusCard({ state, locale, error, objectLabel, onRetry }: {
  state: SaveState; locale: Locale; error?: Error | null; objectLabel?: string; onRetry?: () => void;
}) {
  if (state === 'idle') return null;
  if (state === 'failed') return <StatusBanner error>
    <strong>{t(locale, 'saveFailed')}{objectLabel ? ` · ${objectLabel}` : ''}</strong>
    <p>{error instanceof RepositoryError ? `${error.code}: ` : ''}{error?.message}</p>
    {error instanceof RepositoryError && error.objectId && <p className="technical">{t(locale, 'errorObject')}: {error.objectId}</p>}
    <p>{t(locale, 'draftRetained')}</p>
    {onRetry && <button type="button" className="button secondary" onClick={onRetry}>{t(locale, 'retry')}</button>}
  </StatusBanner>;
  return <p className={`save-status ${state}`} role="status" aria-live="polite">
    {state === 'saving' ? <LoaderCircle aria-hidden="true" size={18} className="spinner" /> : <Check aria-hidden="true" size={18} />}
    {t(locale, state === 'saving' ? 'saving' : 'saved')}
  </p>;
}
