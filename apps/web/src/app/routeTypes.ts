import { useState } from 'react';
import type { ComponentType, Dispatch, SetStateAction } from 'react';
import type { Locale, Profile, Space } from '@shanjian/core/domain/types';
import type { Repository } from '@shanjian/core/ports/repository';

export interface AppContext {
  locale: Locale;
  repository: Repository;
  space: Space | null;
  profile: Profile | null;
  path: string;
  query: URLSearchParams;
  changeTick: number;
  navigate: (path: string) => void;
  reload: () => void;
  drafts: Map<string, unknown>;
}
export interface AppRoute { path: string; component: ComponentType<{ app: AppContext }> }
export function requireSpace(app: AppContext): Space {
  if (!app.space) throw new Error('LOCAL_SPACE_REQUIRED');
  return app.space;
}
export function draftScope(app: Pick<AppContext, 'space'>): string { return `${app.space?.id ?? 'welcome'}:${app.space?.recoveryEpoch ?? 'original'}`; }
export function useDraft<T>(app: AppContext, key: string, initial: () => T): [T, Dispatch<SetStateAction<T>>] {
  const cacheKey = `${draftScope(app)}:${key}`;
  // 页面拥有自己的稳定 key；该缓存只在内存保存，既不导出，也不写入业务记录。
  const [value, setValue] = useState<T>(() => app.drafts.has(cacheKey) ? app.drafts.get(cacheKey) as T : initial());
  const update: Dispatch<SetStateAction<T>> = next => setValue(previous => {
    const result = typeof next === 'function' ? (next as (current: T) => T)(previous) : next;
    app.drafts.set(cacheKey, result);
    return result;
  });
  return [value, update];
}
