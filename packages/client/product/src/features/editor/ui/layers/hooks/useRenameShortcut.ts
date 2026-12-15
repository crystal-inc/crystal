import { isSceneSelectionEditable } from '@/features/editor/core/selection/selectionEditDecision';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
/**
 * F2 → open inline rename input in the layers panel.
 *
 * Target row resolution:
 *  - `lastInteractedRowId` if it's still in the current selection,
 *  - otherwise the first node from `selectedIds` in DFS order,
 *  - otherwise no-op (nothing selected → nothing to rename).
 *
 * Ignored while focus is in any text input: typing F2 inside a rename
 * field should let the input handle it natively, not bounce open a new
 * one. Single-selection F2 opens the same UI on a single row; the commit
 * branches on `selectedIds.size` to decide between single-name update
 * and the pattern-expansion path.
 */

import { useCallback } from 'react';
import { hasMod, isInputOwnedEvent } from '@repo/shared';
import { useKeyDown } from '@repo/shared/react';
import { useCanvasPorts } from '@/features/editor/core/hooks/useCanvasState';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { getLayerTreeOrder } from '@/features/editor/core/utils/getLayerTreeOrder';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

export function useRenameShortcut(
  setRenamingNodeId: (id: string | null) => void,
  lastInteractedRowId: string | null,
): void {
  const ports = useCanvasPorts();
  const doc = useWorkspaceDoc();
  const session = useOptionalCanvasSession();
  useKeyDown(
    useCallback(
      (e: KeyboardEvent) => {
        if (e.key !== 'F2' || isInputOwnedEvent(e)) return;
        if (session && !session.state.acceptsCommands?.()) return;
        if (hasMod(e) || e.altKey || e.shiftKey) return;

        const selectedIds = eligibleSceneSelectionNodeIds(
          ports.selection.getState().selection,
        );
        if (!selectedIds || selectedIds.size === 0) return;

        const graph = ports.scene.getState().graph;
        if (!graph) return;
        const page = findScenePage(doc, graph);
        if (
          !page ||
          // A rename in the Layers panel is deliberate: a lock does not stop it.
          !isSceneSelectionEditable(
            ports.selection.getState().selection,
            { doc, graph, page },
            'admit',
          )
        )
          return;

        const candidate =
          lastInteractedRowId && selectedIds.has(lastInteractedRowId)
            ? lastInteractedRowId
            : (getLayerTreeOrder(graph, [...selectedIds])[0] ?? null);

        if (!candidate) return;
        e.preventDefault();
        setRenamingNodeId(candidate);
      },
      [setRenamingNodeId, lastInteractedRowId, ports, session, doc],
    ),
  );
}
