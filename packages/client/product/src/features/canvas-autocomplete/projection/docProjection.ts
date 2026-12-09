import { useCallback, useSyncExternalStore } from 'react';
import { CrystalProjection, type CrystalDocument } from '@repo/crystal-format';
import type { WorkspaceDoc } from '@repo/workspace';

interface Entry {
  projection: CrystalProjection;
  refs: number;
}

/** One live projection per open document, shared by every autocomplete consumer (and, later, the agent path). */
const entries = new WeakMap<WorkspaceDoc, Entry>();

/**
 * A snapshot read while NO projection is live — a component's first render runs
 * before its subscription attaches one. Owner: the document (weak key). Valid
 * until a live projection exists: `acquireProjection` drops it, so a later
 * unsubscribed read re-projects instead of serving an old document. Capacity: one
 * per document. Without it every such read would build and destroy its own
 * projection and hand `useSyncExternalStore` a new object each time.
 */
const detachedSnapshots = new WeakMap<WorkspaceDoc, CrystalDocument>();

export function acquireProjection(doc: WorkspaceDoc): {
  projection: CrystalProjection;
  release(): void;
} {
  let entry = entries.get(doc);
  if (!entry) {
    entry = { projection: CrystalProjection.attach(doc), refs: 0 };
    entries.set(doc, entry);
    detachedSnapshots.delete(doc);
  }
  entry.refs += 1;
  const held = entry;
  let released = false;
  return {
    projection: held.projection,
    release() {
      if (released) return;
      released = true;
      held.refs -= 1;
      if (held.refs === 0 && entries.get(doc) === held) {
        entries.delete(doc);
        held.projection.destroy();
      }
    },
  };
}

function readSnapshot(doc: WorkspaceDoc): CrystalDocument {
  const live = entries.get(doc);
  if (live) return live.projection.current();
  let detached = detachedSnapshots.get(doc);
  if (!detached) {
    const oneShot = CrystalProjection.attach(doc);
    detached = oneShot.current();
    oneShot.destroy();
    detachedSnapshots.set(doc, detached);
  }
  return detached;
}

/**
 * The live `CrystalDocument` of `doc`. The subscription holds the shared projection
 * for as long as the component is mounted; `current()` is cached between changes,
 * so the snapshot is reference-stable.
 */
export function useCrystalProjection(doc: WorkspaceDoc): CrystalDocument {
  const subscribe = useCallback(
    (listener: () => void) => {
      const handle = acquireProjection(doc);
      const stop = handle.projection.subscribe(() => listener());
      return () => {
        stop();
        handle.release();
      };
    },
    [doc],
  );
  const getSnapshot = useCallback(() => readSnapshot(doc), [doc]);
  return useSyncExternalStore(subscribe, getSnapshot);
}
