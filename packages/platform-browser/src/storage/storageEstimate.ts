export interface StorageEstimate { supported: boolean; usage: number | null; quota: number | null; persisted: boolean | null }
export async function estimateStorage(): Promise<StorageEstimate> {
  if (!navigator.storage?.estimate) return { supported: false, usage: null, quota: null, persisted: null };
  const [estimate, persisted] = await Promise.all([navigator.storage.estimate(), navigator.storage.persisted()]);
  return { supported: true, usage: estimate.usage ?? null, quota: estimate.quota ?? null, persisted };
}
export async function requestPersistentStorage(): Promise<boolean> {
  if (!navigator.storage?.persist) throw new Error('PERSISTENT_STORAGE_UNSUPPORTED');
  return navigator.storage.persist();
}
