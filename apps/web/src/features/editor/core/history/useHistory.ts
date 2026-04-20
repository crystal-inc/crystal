import { useEffect, useMemo } from 'react';
import { useSceneStore } from '../stores/scene';
import { useWorkspaceStore } from '../stores/workspace';
import { HistoryManager } from './HistoryManager';
import type { WorkspaceSnapshot } from './types';

let singleton: HistoryManager | undefined;

/**
 * Lazily-initialised singleton. The bridge reads stores via getState()
 * (imperative) so it never triggers React re-renders on capture/restore.
 */
export function getHistoryManager(): HistoryManager {
  if (singleton) return singleton;

  singleton = new HistoryManager({
    capture: (): WorkspaceSnapshot => {
      const graph = useSceneStore.getState().graph;
      const variableStore = useWorkspaceStore.getState().workspace?.variableStore;
      if (!variableStore) {
        // Workspace not mounted yet — return an inert snapshot. No mutations
        // should be captured before workspace init; callers shouldn't hit this.
        return {
          scene: graph.snapshot(),
          variables: {
            sets: new Map(),
            modes: new Map(),
            collections: new Map(),
            activeModes: new Map(),
          },
          timestamp: Date.now(),
          label: '',
        };
      }
      return {
        scene: graph.snapshot(),
        variables: variableStore.snapshot(),
        timestamp: Date.now(),
        label: '',
      };
    },
    restore: (snap) => {
      const graph = useSceneStore.getState().graph;
      graph.restore(snap.scene);
      // Route variable restore through the store action so workspace version bumps
      // and subscribers re-render.
      useWorkspaceStore.getState().replaceVariableStore(snap.variables);
    },
  });
  return singleton;
}

export function useHistory(): HistoryManager {
  return useMemo(() => getHistoryManager(), []);
}

/** Installs Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z global listeners. Call once at editor root. */
export function useHistoryKeyboard(): void {
  const history = useHistory();
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      // Cmd/Ctrl + Shift + Z -> redo
      if (e.code === 'KeyZ' && e.shiftKey) {
        e.preventDefault();
        history.redo();
        return;
      }
      // Cmd/Ctrl + Z -> undo
      if (e.code === 'KeyZ' && !e.shiftKey) {
        e.preventDefault();
        history.undo();
        return;
      }
      // Cmd/Ctrl + Y -> redo (Windows alternate)
      if (e.code === 'KeyY') {
        e.preventDefault();
        history.redo();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [history]);
}
