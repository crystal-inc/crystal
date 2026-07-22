/**
 * Lightweight helper around the active `WorkspaceDoc`.
 *
 * The persisted list of workspaces lives in `WorkspaceIndex` (see
 * `@repo/workspace`). Creating a new workspace just means registering a
 * fresh id in the index and navigating to its editor URL — the actual
 * `WorkspaceDoc` is constructed by `useBootstrapWorkspace` when the editor
 * mounts for that id.
 */

import { useCallback, useSyncExternalStore } from 'react';
import {
  createWorkspaceIndex,
  type WorkspaceIndex,
  type WorkspaceIndexEntry,
} from '@repo/workspace';

// ---------------------------------------------------------------------------
// Module-level lazy singleton
// ---------------------------------------------------------------------------
//
// `WorkspaceIndex` is a process-wide singleton (the underlying y-indexeddb
// doc only opens once). We load it on the first `useWorkspaceIndex` mount
// and cache the resolved instance. `useSyncExternalStore` then subscribes
// directly to the index — React handles per-mount lifecycle, no manual
// cancellation flag or `useEffect` needed.

let indexInstance: WorkspaceIndex | null = null;
let indexPromise: Promise<WorkspaceIndex> | null = null;
let cachedSnapshot: readonly WorkspaceIndexEntry[] | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  cachedSnapshot = null;
  for (const cb of listeners) cb();
}

function ensureLoaded(): void {
  if (indexInstance || indexPromise) return;
  indexPromise = createWorkspaceIndex()
    .then((idx) => {
      indexInstance = idx;
      idx.subscribe(notify);
      notify();
      return idx;
    })
    .catch((err) => {
      console.error('[useWorkspaceIndex] failed to load index', err);
      notify();
      throw err;
    });
}

const subscribe = (cb: () => void): (() => void) => {
  ensureLoaded();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

const getSnapshot = (): readonly WorkspaceIndexEntry[] | null => {
  if (cachedSnapshot !== null) return cachedSnapshot;
  if (!indexInstance) return null;
  cachedSnapshot = indexInstance.listWorkspaces();
  return cachedSnapshot;
};

/**
 * Returns workspace-index helpers. Re-renders on add/remove/rename.
 *
 * `entries === null` while the index is loading — consumers branch on it
 * to render a loading state.
 */
export function useWorkspaceIndex() {
  const entries = useSyncExternalStore(subscribe, getSnapshot);

  const createWorkspace = useCallback(async (name: string): Promise<string> => {
    const index = await createWorkspaceIndex();
    const id = crypto.randomUUID();
    index.addWorkspace({ id, name });
    return id;
  }, []);

  const removeWorkspace = useCallback(async (id: string): Promise<void> => {
    const index = await createWorkspaceIndex();
    index.removeWorkspace(id);
  }, []);

  const renameWorkspace = useCallback(async (id: string, name: string): Promise<void> => {
    const index = await createWorkspaceIndex();
    index.updateWorkspace(id, { name });
  }, []);

  return { entries, createWorkspace, removeWorkspace, renameWorkspace };
}

/**
 * The current workspace's display name + a bound rename, resolved from the
 * cross-workspace index. Shared by the panel header and the collapsed
 * `WorkspacePill` so the two render arms of the shell never drift. `name` falls
 * back to `'Untitled'` while the index loads or the id is unknown; `rename` is a
 * no-op when there's no id.
 */
export function useWorkspaceName(workspaceId: string | null): {
  name: string;
  rename: (next: string) => void;
} {
  const { entries, renameWorkspace } = useWorkspaceIndex();
  const name =
    (workspaceId && entries?.find((e) => e.id === workspaceId)?.name) || 'Untitled';
  const rename = useCallback(
    (next: string) => {
      if (workspaceId) void renameWorkspace(workspaceId, next);
    },
    [workspaceId, renameWorkspace],
  );
  return { name, rename };
}
