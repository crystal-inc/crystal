import type { GesturePresence, PresenceProvider } from './PresenceProvider';

interface ProjectionStore {
  snapshot: GesturePresence | null;
  readonly listeners: Set<() => void>;
}

export interface AuthoredEditProjectionPublisher {
  /** Keep evaluated geometry local; publish only the authored semantic source. */
  publish(snapshot: GesturePresence, authoredSnapshot?: GesturePresence): void;
  clear(): void;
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

function setActiveAuthoredEditProjection(
  presence: PresenceProvider,
  snapshot: GesturePresence | null,
  authoredSnapshot: GesturePresence | null = snapshot,
): void {
  const store = storeFor(presence);
  if (store.snapshot === snapshot) return;
  store.snapshot = snapshot;
  presence.publishLocalAuthoredEdit?.(authoredSnapshot);
  for (const listener of [...store.listeners]) listener();
}

/**
 * Create the producer capability for one authored gesture.
 *
 * Ownership lives here so an older session can never clear a newer gesture.
 */
export function createAuthoredEditProjectionPublisher(
  presence: PresenceProvider,
  gestureId: string,
): AuthoredEditProjectionPublisher {
  return {
    publish(snapshot, authoredSnapshot = snapshot) {
      if (
        snapshot.gestureId !== gestureId ||
        authoredSnapshot.gestureId !== gestureId
      ) {
        throw new Error(
          'Authored edit projection publisher received the wrong gesture',
        );
      }
      setActiveAuthoredEditProjection(presence, snapshot, authoredSnapshot);
    },
    clear() {
      if (getActiveAuthoredEditProjection(presence)?.gestureId !== gestureId) {
        return;
      }
      setActiveAuthoredEditProjection(presence, null);
    },
  };
}
