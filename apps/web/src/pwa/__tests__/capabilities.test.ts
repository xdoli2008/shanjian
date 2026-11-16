import { afterEach, expect, it, vi } from 'vitest';

class MediaFixture extends EventTarget { matches = false; }
const cleanup: (() => void)[] = [];
afterEach(() => { cleanup.splice(0).forEach(stop => stop()); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetModules(); });
async function fixture(standalone = false) {
  const media = new MediaFixture(); media.matches = standalone;
  vi.stubGlobal('matchMedia', vi.fn(() => media));
  const add = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => { add(type, listener, options); cleanup.push(() => window.removeEventListener(type, listener, options)); });
  const api = await import('../capabilities'); const listener = vi.fn(); cleanup.push(api.subscribeInstallCapability(listener));
  const prompt = (outcome: 'accepted' | 'dismissed') => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: vi.fn(async () => {}), userChoice: Promise.resolve({ outcome }) }); window.dispatchEvent(event); return event;
  };
  return { api, listener, media, prompt };
}
it('publishes late install events with stable snapshots and never treats accepted or dismissed prompts as installed', async () => {
  const { api, listener, prompt } = await fixture(); const initial = api.detectInstallCapability();
  expect(api.detectInstallCapability()).toBe(initial); await expect(api.installApplication()).rejects.toThrow('INSTALL_PROMPT_UNAVAILABLE');
  const dismissed = prompt('dismissed'); expect(dismissed.defaultPrevented).toBe(true); expect(api.detectInstallCapability().status).toBe('supported');
  expect(await api.installApplication()).toBe('dismissed'); expect(dismissed.prompt).toHaveBeenCalledOnce(); expect(api.detectInstallCapability().status).toBe('unsupported');
  const accepted = prompt('accepted'); expect(await api.installApplication()).toBe('accepted'); expect(accepted.prompt).toHaveBeenCalledOnce(); expect(api.detectInstallCapability().status).toBe('unsupported');
  window.dispatchEvent(new Event('appinstalled')); expect(api.detectInstallCapability().status).toBe('installed'); const installed = api.detectInstallCapability(); window.dispatchEvent(new Event('appinstalled')); expect(api.detectInstallCapability()).toBe(installed); expect(listener).toHaveBeenCalledTimes(5);
});
it('reflects an existing or newly entered standalone window without requiring a prompt', async () => {
  const { api, media, listener } = await fixture(true); expect(api.detectInstallCapability().status).toBe('installed');
  media.matches = false; media.dispatchEvent(new Event('change')); expect(api.detectInstallCapability().status).toBe('unsupported');
  media.matches = true; media.dispatchEvent(new Event('change')); expect(api.detectInstallCapability().status).toBe('installed'); expect(listener).toHaveBeenCalledTimes(2);
});
