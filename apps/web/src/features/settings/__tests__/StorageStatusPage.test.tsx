import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { AppContext } from '../../../app/routeTypes';
import { LocalRepository } from '@shanjian/platform-browser/storage/repository';
import { StorageStatusPage } from '../StorageStatusPage';

const stores = vi.hoisted(() => ({
  install: { status: 'unsupported' as 'unsupported' | 'supported' | 'installed' },
  worker: { status: 'ready' as 'ready' | 'failed', detail: '' },
  installListeners: new Set<() => void>(), workerListeners: new Set<() => void>(), retry: vi.fn(async () => {})
}));
vi.mock('../../../pwa/capabilities', () => ({
  detectInstallCapability: () => stores.install,
  subscribeInstallCapability: (listener: () => void) => { stores.installListeners.add(listener); return () => stores.installListeners.delete(listener); },
  installApplication: async () => { stores.install = { status: 'unsupported' }; stores.installListeners.forEach(listener => listener()); return 'dismissed'; }
}));
vi.mock('../../../pwa/register', () => ({
  workerStatus: () => stores.worker,
  subscribeWorker: (listener: () => void) => { stores.workerListeners.add(listener); return () => stores.workerListeners.delete(listener); },
  registerServiceWorker: stores.retry
}));
it('updates late install and failed-update messages while leaving local recovery usable', async () => {
  const app: AppContext = { locale: 'zh-CN', repository: new LocalRepository(), space: null, profile: null, path: '/settings/storage', query: new URLSearchParams(), changeTick: 0, navigate: vi.fn(), reload: vi.fn(), drafts: new Map() };
  render(<StorageStatusPage app={app} />);
  expect(screen.getByTestId('worker-status').textContent).toContain('离线缓存已就绪');
  act(() => { stores.install = { status: 'supported' }; stores.installListeners.forEach(listener => listener()); });
  expect(screen.getByTestId('install-status').textContent).toContain('可请求安装');
  fireEvent.click(screen.getByRole('button', { name: '请求安装' }));
  await screen.findByText('安装未完成'); expect(screen.getByTestId('install-status').textContent).toContain('当前无安装提示');
  act(() => { stores.install = { status: 'installed' }; stores.installListeners.forEach(listener => listener()); });
  expect(screen.getByTestId('install-status').textContent).toContain('浏览器已确认安装');
  act(() => { stores.worker = { status: 'failed', detail: 'SERVICE_WORKER_UPDATE_FAILED: Check network and storage space, then retry registration.' }; stores.workerListeners.forEach(listener => listener()); });
  expect(screen.getByTestId('worker-status').textContent).toContain('SERVICE_WORKER_UPDATE_FAILED');
  expect(screen.getByRole('link', { name: '导出与恢复' }).getAttribute('href')).toBe('/recovery');
  fireEvent.click(screen.getByRole('button', { name: '重试注册' })); expect(stores.retry).toHaveBeenCalledOnce();
});
