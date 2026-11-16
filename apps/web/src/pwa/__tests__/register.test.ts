import { afterEach, expect, it, vi } from 'vitest';

class WorkerFixture extends EventTarget {
  constructor(public state: ServiceWorkerState) { super(); }
  change(state: ServiceWorkerState) { this.state = state; this.dispatchEvent(new Event('statechange')); }
}
class RegistrationFixture extends EventTarget {
  active: WorkerFixture | null = new WorkerFixture('activated');
  installing: WorkerFixture | null = new WorkerFixture('installing');
  waiting: WorkerFixture | null = null;
}
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
it.each(['installing', 'activating'] as const)('preserves current %s failure with an old active shell, even after ready resolves', async state => {
  const registration = new RegistrationFixture(); registration.installing!.state = state;
  let ready!: () => void; const readyPromise = new Promise<void>(resolve => { ready = resolve; });
  vi.stubGlobal('navigator', { serviceWorker: { register: vi.fn(async () => registration), ready: readyPromise } });
  const api = await import('../register'); const changed = vi.fn(); const unsubscribe = api.subscribeWorker(changed);
  const pending = api.registerServiceWorker(); await Promise.resolve(); registration.installing!.change('redundant');
  expect(api.workerStatus()).toMatchObject({ status: 'failed', detail: expect.stringContaining('SERVICE_WORKER_UPDATE_FAILED') });
  ready(); await pending; expect(api.workerStatus().status).toBe('failed'); expect(changed).toHaveBeenCalled();
  registration.installing = null; await api.registerServiceWorker(); expect(api.workerStatus().status).toBe('ready'); unsubscribe();
});
it('stops observing a successfully activated worker before its normal retirement', async () => {
  const registration = new RegistrationFixture(); const original = registration.active!; const update = registration.installing!;
  vi.stubGlobal('navigator', { serviceWorker: { register: vi.fn(async () => registration), ready: Promise.resolve() } });
  const api = await import('../register'); await api.registerServiceWorker();
  registration.installing = null; registration.active = update; update.change('activated'); expect(api.workerStatus().status).toBe('ready');
  original.change('redundant'); update.change('redundant'); expect(api.workerStatus().status).toBe('ready');
});
it('reports initial install failure and does not let a stale registration overwrite an explicit retry', async () => {
  const registration = new RegistrationFixture(); registration.active = null;
  let ready!: () => void; const firstReady = new Promise<void>(resolve => { ready = resolve; });
  const container = { register: vi.fn(async () => registration), ready: firstReady };
  vi.stubGlobal('navigator', { serviceWorker: container }); const api = await import('../register');
  const first = api.registerServiceWorker(); await Promise.resolve(); registration.installing!.change('redundant');
  expect(api.workerStatus().detail).toContain('SERVICE_WORKER_INSTALL_FAILED');
  registration.installing = null; registration.active = new WorkerFixture('activated'); container.ready = Promise.resolve();
  await api.registerServiceWorker(); ready(); await first; expect(api.workerStatus().status).toBe('ready');
});
