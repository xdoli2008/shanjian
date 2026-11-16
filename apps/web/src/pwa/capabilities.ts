interface InstallEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
export interface InstallCapability { status: 'supported' | 'installed' | 'unsupported' }
let installEvent: InstallEvent | null = null;
const standalone = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(display-mode: standalone)') : null;
let installationConfirmed = false;
let state: InstallCapability = { status: standalone?.matches ? 'installed' : 'unsupported' };
const listeners = new Set<() => void>();
const refresh = () => {
  const status = installationConfirmed || standalone?.matches ? 'installed' : installEvent ? 'supported' : 'unsupported';
  if (state.status === status) return;
  state = { status }; for (const listener of listeners) listener();
};
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); if (!installationConfirmed && !standalone?.matches) installEvent = event as InstallEvent; refresh(); });
  window.addEventListener('appinstalled', () => { installationConfirmed = true; installEvent = null; refresh(); });
  standalone?.addEventListener('change', refresh);
}
export const detectInstallCapability = (): InstallCapability => state;
export function subscribeInstallCapability(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export async function installApplication(): Promise<'accepted' | 'dismissed'> {
  if (!installEvent) throw new Error('INSTALL_PROMPT_UNAVAILABLE: use the browser menu if offered.');
  const event = installEvent; installEvent = null; refresh(); await event.prompt(); return (await event.userChoice).outcome;
}
