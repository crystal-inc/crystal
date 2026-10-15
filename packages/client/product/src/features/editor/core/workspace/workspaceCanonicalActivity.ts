import type { WorkspaceDoc } from '@repo/workspace';
import type { RealtimeAuthor } from '@repo/api-contracts';

export interface WorkspaceCanonicalActivity {
  readonly phase: 'before' | 'applied';
  readonly generation: number;
  readonly serverSequence: number;
  readonly stateHash: string;
  readonly author?: RealtimeAuthor;
  readonly nodeIds: readonly string[];
  readonly targets?: readonly { pageId: string; nodeId: string }[];
  readonly delivery: 'live' | 'reconcile' | 'backfill';
}
type Listener = (activity: WorkspaceCanonicalActivity) => void;
// Listener registry, weakly owned by the exact document acquisition, not a cache.
const observers = new WeakMap<WorkspaceDoc, Set<Listener>>();

export function subscribeWorkspaceCanonicalActivity(
  document: WorkspaceDoc,
  listener: Listener,
): () => void {
  let listeners = observers.get(document);
  if (!listeners) {
    listeners = new Set();
    observers.set(document, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) observers.delete(document);
  };
}

/** Decorative observers must never reject or delay a canonical document operation. */
export function publishWorkspaceCanonicalActivity(
  document: WorkspaceDoc,
  activity: WorkspaceCanonicalActivity,
): void {
  for (const listener of [...(observers.get(document) ?? [])]) {
    try {
      listener(activity);
    } catch (error) {
      console.error('[agent canvas activity] observer failed', error);
    }
  }
}
