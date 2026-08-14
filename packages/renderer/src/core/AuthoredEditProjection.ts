import type { GesturePresence, PresenceProvider } from './PresenceProvider';

interface ProjectionStore {
  snapshot: GesturePresence | null;
  readonly listeners: Set<() => void>;
}

const stores = new WeakMap<PresenceProvider, ProjectionStore>();

function storeFor(presence: PresenceProvider): ProjectionStore {
  let store = stores.get(presence);
  if (!store) {
    store = { snapshot: null, listeners: new Set() };
    stores.set(presence, store);
  }
  return store;
}

/** Read the active local authored-node edit without exposing a write interface. */
export function getActiveAuthoredEditProjection(
  presence: PresenceProvider,
): GesturePresence | null {
  return storeFor(presence).snapshot;
}

/** Subscribe to the active local authored-node edit projection. */
export function subscribeActiveAuthoredEditProjection(
  presence: PresenceProvider,
  listener: () => void,
): () => void {
  const store = storeFor(presence);
  store.listeners.add(listener);
  return () => store.listeners.delete(listener);
}

/** Internal producer port shared by authored live-edit sessions and adapters. */
export function setActiveAuthoredEditProjection(
  presence: PresenceProvider,
  snapshot: GesturePresence | null,
): void {
  const store = storeFor(presence);
  if (store.snapshot === snapshot) return;
  store.snapshot = snapshot;
  for (const listener of [...store.listeners]) listener();
}
