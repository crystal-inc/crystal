import { useCallback, useSyncExternalStore } from 'react';
import {
  getCurrentDoc,
  subscribeCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import { useSelectedIds } from '@/features/editor/core/hooks/useSelection';
import { useSceneGraph } from '@/features/editor/core/hooks/useSelectedScene';
import { useSceneRootIds } from '@/features/editor/core/hooks/useSceneRootIds';
import { selectionPageRootIds } from '@/features/editor/core/selection/selectionPageRoots';
import type { DesignRunViewStateV2 } from '../runtime/designRunReducer';
import { countRunUndoEntries, undoRun } from '../runtime/undoRun';

export interface CrystalRunAuthoringV2 {
  /** Page roots under the current selection the run does not own yet. */
  readonly candidateRootIds: readonly string[];
  /** Some of the run's steps are still on this document's undo stack. */
  readonly undoAvailable: boolean;
  /** Undo the run's steps on top of the stack; resolves with how many stayed below. */
  undoRun(): Promise<{ undone: number; remaining: number }>;
}

const noSubscription = () => () => undefined;

/**
 * What a crystal run's panel reads from the OPEN document: the frames the
 * selection could hand the run, and the run's entries on the undo stack.
 *
 * The panel is also hosted outside the editor tree (the devtools shell), so
 * the document is the current one — and only when it is the run's own.
 */
export function useCrystalRunAuthoring(
  view: Pick<DesignRunViewStateV2, 'runId' | 'documentId' | 'ownedRootIds'>,
): CrystalRunAuthoringV2 {
  const current = useSyncExternalStore(
    subscribeCurrentDoc,
    getCurrentDoc,
    getCurrentDoc,
  );
  const doc = current?.id === view.documentId ? current : null;
  const subscribeHistory = useCallback(
    (listener: () => void) => {
      if (doc === null) return noSubscription();
      const offAdded = doc.undo.on('stack-item-added', listener);
      const offPopped = doc.undo.on('stack-item-popped', listener);
      return () => {
        offAdded();
        offPopped();
      };
    },
    [doc],
  );
  const readUndoAvailable = () =>
    doc !== null && countRunUndoEntries(doc, view.runId) > 0;
  const undoAvailable = useSyncExternalStore(
    subscribeHistory,
    readUndoAvailable,
    readUndoAvailable,
  );

  const graph = useSceneGraph();
  // Re-derive when the page's roots change, not only the selection.
  useSceneRootIds();
  const selectedIds = useSelectedIds();
  const owned = new Set(view.ownedRootIds);
  const candidateRootIds =
    graph === null
      ? []
      : selectionPageRootIds(graph, selectedIds).filter(
          (rootId) => !owned.has(rootId),
        );

  return {
    candidateRootIds,
    undoAvailable,
    undoRun: () =>
      doc === null
        ? Promise.resolve({ undone: 0, remaining: 0 })
        : undoRun(doc, view.runId),
  };
}
