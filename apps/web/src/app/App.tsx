import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { BookOpen, CalendarDays, HeartPulse, House, Settings, ShoppingBasket } from 'lucide-react';
import type { Locale, Profile, Space } from '@shanjian/core/domain/types';
import type { Repository } from '@shanjian/core/ports/repository';
import { RepositoryError } from '@shanjian/core/ports/errors';
import { t } from '../i18n/index';
import type { MessageKey } from '../i18n/index';
import type { AppContext } from './routeTypes';
import { createAppRouter } from './routes';
import { ProfileRoute } from '../features/profile/route';
import { clearSessionCredential } from '@shanjian/core/application/ai/aiService';

class PageBoundary extends Component<{ children: ReactNode; locale: Locale }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error) return <section className="error-block" role="alert"><h1>{t(this.props.locale, 'displayError')}</h1><p>{this.state.error.message}</p><button className="button secondary" onClick={() => window.location.reload()}>{t(this.props.locale, 'reloadPage')}</button></section>;
    return this.props.children;
  }
}
const primaryLinks = [
  { path: '/', key: 'today', icon: House }, { path: '/plan', key: 'plan', icon: CalendarDays },
  { path: '/recipes', key: 'recipes', icon: BookOpen }, { path: '/shopping', key: 'shopping', icon: ShoppingBasket },
  { path: '/health', key: 'health', icon: HeartPulse }
] as const;
const settingsLinks: { path: string; key: MessageKey }[] = [
  { path: '/profile', key: 'profile' }, { path: '/goals', key: 'goals' },
  { path: '/settings', key: 'localTag' }, { path: '/ai', key: 'ai' },
  { path: '/extensions', key: 'extensions' }, { path: '/recovery', key: 'recovery' }
];
function readLanguage(): { locale: Locale; error: Error | null } {
  try {
    const value = localStorage.getItem('shanjian-interface-language');
    if (value === null) return { locale: navigator.language.toLowerCase().startsWith('en') ? 'en' : 'zh-CN', error: null };
    if (value === 'zh-CN') return { locale: 'zh-CN', error: null };
    if (value === 'en') return { locale: 'en', error: null };
    return { locale: 'zh-CN', error: new Error(`INVALID_INTERFACE_LANGUAGE: ${value}`) };
  } catch (error) {
    return { locale: 'zh-CN', error: error instanceof Error ? error : new Error(String(error)) };
  }
}

export function App({ repository }: { repository: Repository }) {
  const initialLanguage = useMemo(readLanguage, []);
  const [locale, setLocale] = useState<Locale>(initialLanguage.locale);
  const [languageError, setLanguageError] = useState(initialLanguage.error);
  const [location, setLocation] = useState(() => window.location.pathname + window.location.search);
  const [data, setData] = useState<{ space: Space | null; profile: Profile | null }>({ space: null, profile: null });
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState<Error | null>(null);
  const [storageProblem, setStorageProblem] = useState<RepositoryError | null>(null);
  const [changeTick, setChangeTick] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  const drafts = useRef(new Map<string, unknown>());
  const focusedLocation = useRef(location);
  const readGeneration = useRef(0);
  const credentialScope = useRef<string | null | undefined>(undefined);
  const refresh = useCallback(() => {
    const generation = ++readGeneration.current;
    setChangeTick(value => value + 1);
    void (async () => {
      try {
        await repository.connect();
        const { space, profile } = await repository.activeContext();
        if (generation === readGeneration.current) {
          const nextScope = space ? JSON.stringify([space.id, space.recoveryEpoch ?? 'original']) : null;
          if (credentialScope.current !== undefined && credentialScope.current !== nextScope) clearSessionCredential();
          credentialScope.current = nextScope; setData({ space, profile }); setReadError(null);
        }
      } catch (error) {
        if (generation === readGeneration.current) setReadError(error instanceof Error ? error : new Error(String(error)));
      } finally { if (generation === readGeneration.current) setLoading(false); }
    })();
  }, [repository]);
  useEffect(() => {
    refresh();
    const stop = repository.subscribe(refresh);
    const stopProblems = repository.subscribeProblems(setStorageProblem);
    const onPop = () => setLocation(window.location.pathname + window.location.search);
    const onConnectivity = () => setOnline(navigator.onLine);
    window.addEventListener('popstate', onPop);
    window.addEventListener('online', onConnectivity);
    window.addEventListener('offline', onConnectivity);
    window.addEventListener('focus', refresh);
    return () => {
      stop(); stopProblems(); window.removeEventListener('popstate', onPop);
      window.removeEventListener('online', onConnectivity); window.removeEventListener('offline', onConnectivity);
      window.removeEventListener('focus', refresh); readGeneration.current += 1;
    };
  }, [repository, refresh]);
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  useEffect(() => { if (focusedLocation.current !== location) { focusedLocation.current = location; document.querySelector('.workspace')?.scrollTo({ top: 0 }); document.getElementById('main')?.focus({ preventScroll: true }); } }, [location]);
  const navigate = (path: string) => {
    if (!path.startsWith('/') || path.startsWith('//')) throw new Error('INTERNAL_ROUTE_REQUIRED');
    window.history.pushState(null, '', path); setLocation(path); window.scrollTo({ top: 0 });
  };
  const changeLanguage = (next: Locale) => {
    setLocale(next);
    try { localStorage.setItem('shanjian-interface-language', next); setLanguageError(null); }
    catch (error) { setLanguageError(error instanceof Error ? error : new Error(String(error))); }
  };
  const url = new URL(location, window.location.origin);
  const app: AppContext = { ...data, locale, repository, path: url.pathname, query: url.searchParams,
    navigate, reload: refresh, changeTick, drafts: drafts.current };
  const active = (path: string) => path === '/' ? ['/', '/today', '/adjust', '/meals', '/stats', '/cook'].some(value => url.pathname === value || value !== '/' && url.pathname.startsWith(value + '/')) : url.pathname === path || url.pathname.startsWith(path + '/');
  const route = createAppRouter(url.pathname);
  const Page = !data.space || !data.profile ? ProfileRoute : route.component;
  const showSettings = settingsLinks.some(link => active(link.path)) || active('/welcome');
  const navLinks = primaryLinks.map(link => <a href={link.path} key={link.path} aria-current={active(link.path) ? 'page' : undefined}
    onClick={event => { event.preventDefault(); navigate(link.path); }}><link.icon size={22} aria-hidden="true" /><span>{t(locale, link.key)}</span></a>);
  return <div className="app-shell">
    <a href="#main" className="skip-link">{t(locale, 'skip')}</a>
    <aside className="sidebar">
      <a className="wordmark" href="/" onClick={event => { event.preventDefault(); navigate('/'); }}>膳笺<span>SHANJIAN</span></a>
      <nav aria-label={t(locale, 'navigation')}>{navLinks}</nav>
      <div className="sidebar-bottom"><span className="sidebar-space">{data.space?.name ?? t(locale, 'defaultSpace')}</span><a href="/settings" aria-current={active('/settings') ? 'page' : undefined} onClick={event => { event.preventDefault(); navigate('/settings'); }}><Settings size={20} aria-hidden="true" />{t(locale, 'settings')}</a></div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <a className="mobile-wordmark" href="/" onClick={event => { event.preventDefault(); navigate('/'); }}>膳笺</a>
        <span className="topbar-space">{data.space?.name ?? t(locale, 'defaultSpace')}</span>
        <div className="topbar-controls"><label className="sr-only" htmlFor="interface-language">{t(locale, 'language')}</label><select id="interface-language" value={locale} onChange={event => changeLanguage(event.target.value === 'en' ? 'en' : 'zh-CN')}><option value="zh-CN">简体中文</option><option value="en">English</option></select><a className="settings-link" href="/settings" aria-label={t(locale, 'settings')} onClick={event => { event.preventDefault(); navigate('/settings'); }}><Settings size={21} aria-hidden="true" /></a></div>
      </header>
      <div className={`connection-strip ${online ? '' : 'offline'}`} role="status"><span>{t(locale, online ? 'localOnly' : 'offline')}</span><span>{t(locale, online ? 'online' : 'localTag')}</span></div>
      {languageError && <div className="error-block global-error" role="alert"><strong>{t(locale, 'language')} · {t(locale, 'saveFailed')}</strong><p>{languageError.message}</p><button type="button" onClick={() => changeLanguage(locale)}>{t(locale, 'retry')}</button></div>}
      {storageProblem && <div className="error-block global-error" role="alert"><strong>{t(locale, storageProblem.code === 'NOTIFICATION_FAILED' ? 'notificationError' : 'storageError')}</strong><p>{storageProblem.code}: {storageProblem.message}</p><p>{t(locale, 'unchangedData')}</p><button type="button" className="button secondary" onClick={() => {
        if (storageProblem.code === 'NOTIFICATION_FAILED') { repository.clearNotificationProblem(); refresh(); }
        else void repository.reconnect().then(refresh).catch(error => setReadError(error instanceof Error ? error : new Error(String(error))));
      }}>{t(locale, storageProblem.code === 'NOTIFICATION_FAILED' ? 'refresh' : 'reconnect')}</button></div>}
      {showSettings && <nav className="settings-nav" aria-label={t(locale, 'settings')}>{settingsLinks.map(link => <a key={link.path} href={link.path} aria-current={active(link.path) ? 'page' : undefined} onClick={event => { event.preventDefault(); navigate(link.path); }}>{t(locale, link.key)}</a>)}</nav>}
      <main id="main" tabIndex={-1}>
        {readError && <div className="error-block" role="alert"><h2>{t(locale, 'loadFailed')}</h2><p>{readError.message}</p><button className="button secondary" onClick={refresh}>{t(locale, 'refresh')}</button></div>}
        {loading ? <p className="loading" role="status">{t(locale, 'loading')}</p> : !readError && <PageBoundary locale={locale} key={`${data.space?.id ?? 'welcome'}:${data.space?.recoveryEpoch ?? 'original'}:${route.path}`}><Page app={app} /></PageBoundary>}
        {!repository.notificationsSupported && <p className="capability-note">{t(locale, 'unsupportedNotifications')}</p>}
      </main>
      <footer className="page-footer"><span>膳笺 · SHANJIAN</span><a href="/recovery" onClick={event => { event.preventDefault(); navigate('/recovery'); }}>{t(locale, 'notBackup')}</a></footer>
    </div>
    <nav className="bottom-nav" aria-label={t(locale, 'navigation')}>{navLinks}</nav>
  </div>;
}
