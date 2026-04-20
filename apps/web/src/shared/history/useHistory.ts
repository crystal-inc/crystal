import { useCallback, useMemo } from 'react';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import { useKeyDown } from '@/shared/hooks/useKeyDown';
import { matchesShortcut, type KeyCombo } from '@/shared/utils/keyboard';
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
        throw new Error('HistoryManager.capture called before workspace mount');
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
      // Route variable restore through the store action so workspace version
      // bumps and subscribers re-render.
      useWorkspaceStore.getState().replaceVariableStore(snap.variables);
    },
  });
  return singleton;
}

export function useHistory(): HistoryManager {
  return useMemo(() => getHistoryManager(), []);
}

const UNDO: KeyCombo = { key: 'z', modifiers: ['ctrl'] };
const REDO_SHIFT: KeyCombo = { key: 'z', modifiers: ['ctrl', 'shift'] };
const REDO_Y: KeyCombo = { key: 'y', modifiers: ['ctrl'] };

/** Installs Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z global listeners. Call once at editor root. */
export function useHistoryKeyboard(): void {
  const history = useHistory();
  useKeyDown(
    useCallback(
      (e: KeyboardEvent) => {
        if (matchesShortcut(e, REDO_SHIFT) || matchesShortcut(e, REDO_Y)) {
          e.preventDefault();
          history.redo();
          return;
        }
        if (matchesShortcut(e, UNDO)) {
          e.preventDefault();
          history.undo();
        }
      },
      [history],
    ),
  );
}
