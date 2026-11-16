export type WorkerStatus = { status: 'development' | 'unsupported' | 'registering' | 'ready' | 'update-waiting' | 'failed'; detail: string };
let state: WorkerStatus = { status: import.meta.env.PROD ? 'registering' : 'development', detail: '' };
const listeners = new Set<() => void>();
export const workerStatus = () => state;
export function subscribeWorker(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
const publish = (next: WorkerStatus) => { state = next; for (const listener of listeners) listener(); };
let attempt = 0;
export async function registerServiceWorker(url = '/service-worker.js'): Promise<void> {
  const currentAttempt = ++attempt;
  const current = () => currentAttempt === attempt;
  if (!('serviceWorker' in navigator)) { publish({ status: 'unsupported', detail: 'SERVICE_WORKER_UNSUPPORTED' }); return; }
  publish({ status: 'registering', detail: '' });
  try {
    const registration = await navigator.serviceWorker.register(url, { scope: '/', updateViaCache: 'none' });
    if (!current()) return;
    let failed = false;
    const observed = new WeakSet<ServiceWorker>();
    const refresh = () => {
      if (current() && !failed) publish({ status: registration.waiting ? 'update-waiting' : registration.active?.state === 'activated' ? 'ready' : 'registering', detail: registration.waiting ? 'Close all application tabs to activate the update.' : '' });
    };
    const watchInstalling = () => {
      const worker = registration.installing ?? (registration.active?.state === 'activating' ? registration.active : null);
      if (!worker || observed.has(worker)) return;
      observed.add(worker);
      const updating = Boolean(registration.active && registration.active !== worker);
      const changed = () => {
        if (!current()) { worker.removeEventListener('statechange', changed); return; }
        if (worker.state === 'redundant') {
          failed = true;
          publish({ status: 'failed', detail: `${updating ? 'SERVICE_WORKER_UPDATE_FAILED' : 'SERVICE_WORKER_INSTALL_FAILED'}: Check network and storage space, then retry registration.` });
          worker.removeEventListener('statechange', changed);
        } else {
          // 激活成功后不再观察该 worker；它日后的正常退役不属于更新失败。
          if (worker.state === 'activated') worker.removeEventListener('statechange', changed);
          refresh();
        }
      };
      worker.addEventListener('statechange', changed);
      changed();
    };
    registration.addEventListener('updatefound', watchInstalling); watchInstalling(); refresh();
    await navigator.serviceWorker.ready; refresh();
  } catch (cause) { if (current()) publish({ status: 'failed', detail: cause instanceof Error ? cause.message : String(cause) }); }
}
