import { expect, it, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { serviceWorkerSource } from '../service-worker';
it('pre-caches only the build-provided static URLs and leaves external requests and data stores alone', () => {
  const source = serviceWorkerSource(['/index.html', '/assets/app-a.js', '/manifest.webmanifest'], 'a'.repeat(64));
  expect(source).toContain('shanjian-shell-'); expect(source).toContain("url.origin !== self.location.origin"); expect(source).toContain('ALLOWED.has(url.pathname)'); expect(source).not.toContain('indexedDB');
  expect(() => serviceWorkerSource(['/index.html', '/service-worker.js'], 'a'.repeat(64))).toThrow('INVALID_SHELL_MANIFEST');
  expect(() => serviceWorkerSource(['/index.html', '/api?token=secret'], 'a'.repeat(64))).toThrow('INVALID_SHELL_MANIFEST');
});
it('serves the active worker version of HTML even when network or HTTP cache offers a newer shell', async () => {
  const listeners = new Map<string, (event: { request: { url: string; method: string; mode: string }; respondWith: (response: Promise<Response>) => void }) => void>();
  const match = vi.fn(async () => new Response('<script src="/assets/old.js"></script>')); const fetch = vi.fn(async () => new Response('<script src="/assets/not-yet-cached-new.js"></script>'));
  runInNewContext(serviceWorkerSource(['/index.html', '/assets/old.js'], 'a'.repeat(64)), { self: { location: { origin: 'https://local.test' }, addEventListener: (type: string, listener: typeof listeners extends Map<string, infer T> ? T : never) => listeners.set(type, listener) }, caches: { match }, fetch, URL });
  let response: Promise<Response> | null = null; listeners.get('fetch')!({ request: { url: 'https://local.test/plan?date=2026-11-20', method: 'GET', mode: 'navigate' }, respondWith: value => { response = value; } });
  expect(response).not.toBeNull(); expect(await (await response!).text()).toContain('/assets/old.js'); expect(fetch).not.toHaveBeenCalled(); expect(match).toHaveBeenCalledWith('/index.html', { cacheName: `shanjian-shell-${'a'.repeat(64)}` });
});
