import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { StatusBanner } from '../../ui/StatusBanner';
export { AccessibleField as Field } from '../../ui/AccessibleField';
import type { AppContext } from '../../app/routeTypes';
import { canonicalJson } from '@shanjian/core/domain/types';
import { newId } from '@shanjian/core/domain/ids';
import { StorageStatusCard } from '../storage/StorageStatusCard';
import type { SaveState } from '../storage/StorageStatusCard';

export const bi = (app: Pick<AppContext, 'locale'>, zh: string, en: string): string => app.locale === 'zh-CN' ? zh : en;
export function Link({ app, to, children, className = 'text-link' }: { app: AppContext; to: string; children: ReactNode; className?: string }) {
  return <a className={className} href={to} onClick={event => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey) { event.preventDefault(); app.navigate(to); } }}>{children}</a>;
}
export function ErrorNotice({ error, retry, app }: { error: Error; retry?: () => void; app: AppContext }) {
  return <StatusBanner error><strong>{bi(app, '无法完成，请保留输入并重试', 'Unable to complete. Keep your input and retry.')}</strong><p>{error.message}</p>{retry && <button type="button" className="button secondary" onClick={retry}>{bi(app, '重试', 'Retry')}</button>}</StatusBanner>;
}
export function useData<T>(app: AppContext, read: () => Promise<T>, key = '') {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let current = true;
    setError(null);
    read().then(value => { if (current) setData(value); }, cause => { if (current) setError(cause instanceof Error ? cause : new Error(String(cause))); });
    return () => { current = false; };
  }, [app.repository, app.space?.id, app.changeTick, key, refresh]);
  return { data, error, retry: () => setRefresh(value => value + 1) };
}
export function DataState({ app, error, retry, children }: { app: AppContext; error: Error | null; retry: () => void; children?: ReactNode }) {
  return error ? <ErrorNotice app={app} error={error} retry={retry} /> : children ?? <p role="status">{bi(app, '正在读取本机记录…', 'Reading local records…')}</p>;
}
export function useAction(app: AppContext, saveOnSuccess = true) {
  const [state, setState] = useState<SaveState>('idle');
  const [error, setError] = useState<Error | null>(null);
  const busy = useRef(false);
  const pending = useRef<{ intent: string; id: string } | null>(null);
  const execute = async (intent: unknown, work: (operationId: string) => Promise<void>, options: { saved?: boolean } = {}) => {
    if (busy.current) return;
    busy.current = true; setState('saving'); setError(null);
    try {
      const serialized = canonicalJson(intent);
      if (pending.current?.intent !== serialized) pending.current = { intent: serialized, id: newId() };
      await work(pending.current.id);
      pending.current = null; setState((options.saved ?? saveOnSuccess) ? 'saved' : 'idle');
    } catch (cause) { setError(cause instanceof Error ? cause : new Error(String(cause))); setState('failed'); }
    finally { busy.current = false; }
  };
  return { execute, busy: state === 'saving', reset: () => { if (!busy.current) { setState('idle'); setError(null); } },
    status: <StorageStatusCard state={state} locale={app.locale} error={error} /> };
}
export function SpaceRequired({ app }: { app: AppContext }) {
  return <section><h1>{bi(app, '先留一页给自己', 'Make this space yours')}</h1><p className="lede">{bi(app, '创建本机档案后，就能开始整理自己的三餐。', 'Create a local profile to start planning your meals.')}</p><Link app={app} to="/profile" className="button primary">{bi(app, '创建本机空间', 'Create local space')}</Link></section>;
}
