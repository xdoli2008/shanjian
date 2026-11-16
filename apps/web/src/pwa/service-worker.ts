export const shellCachePrefix = 'shanjian-shell-';
// 构建脚本传入实际文件列表与内容哈希；只缓存静态壳，不接触 IndexedDB 或外部请求。
export function serviceWorkerSource(urls: string[], version: string): string {
  if (!/^[a-f0-9]{64}$/.test(version) || !urls.includes('/index.html') || urls.some(url => !url.startsWith('/') || url.includes('?') || url.includes('..') || url === '/service-worker.js')) throw new Error('INVALID_SHELL_MANIFEST');
  return `const CACHE = ${JSON.stringify(shellCachePrefix + version)};
const URLS = ${JSON.stringify(urls)};
const ALLOWED = new Set(URLS);
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(URLS))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('${shellCachePrefix}') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    // 活动 worker 的 HTML 与资源保持同版，避免 HTTP 缓存返回尚未安装的新壳。
    event.respondWith(caches.match('/index.html', {cacheName: CACHE}).then(response => { if (!response) throw new Error('OFFLINE_SHELL_MISSING'); return response; }));
  } else if (!url.search && ALLOWED.has(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(url.pathname)) || fetch(request)));
  }
});
`;
}
