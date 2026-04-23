/**
 * Lightweight helper around the active `WorkspaceDoc`.
 *
 * The persisted list of workspaces lives in `WorkspaceIndex` (see
 * `@repo/workspace`). Creating a new workspace just means registering a
 * fresh id in the index and navigating to its editor URL — the actual
 * `WorkspaceDoc` is constructed by `useBootstrapWorkspace` when the editor
 * mounts for that id.
 */

import { useCallback, useEffect, useState } from 'react';
import { createWorkspaceIndex, type WorkspaceIndexEntry } from '@repo/workspace';

/**
 * Returns workspace-index helpers. Re-renders on add/remove/rename.
 *
 * The singleton index is lazily loaded — consumers should render a
 * `loading` state while `index === null`.
 */
export function useWorkspaceIndex() {
  const [entries, setEntries] = useState<readonly WorkspaceIndexEntry[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    let unsub: (() => void) | null = null;
    (async () => {
      const index = await createWorkspaceIndex();
      if (cancelled) return;
      const refresh = () => {
        if (!cancelled) setEntries(index.listWorkspaces());
      };
      refresh();
      unsub = index.subscribe(refresh);
    })().catch((err) => {
      console.error('[useWorkspaceIndex] failed to load index', err);
      if (!cancelled) setEntries([]);
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, []);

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
