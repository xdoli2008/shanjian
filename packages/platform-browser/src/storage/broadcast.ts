export interface Invalidation { spaceId: string; operationId: string }
export function createBroadcast(onInvalidate: (message: Invalidation) => void): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  const channel = new BroadcastChannel('shanjian-records-v1');
  channel.onmessage = (event: MessageEvent<unknown>) => {
    const value = event.data;
    if (typeof value === 'object' && value !== null && 'spaceId' in value && 'operationId' in value
      && typeof value.spaceId === 'string' && typeof value.operationId === 'string') {
      onInvalidate({ spaceId: value.spaceId, operationId: value.operationId });
    }
  };
  return channel;
}
