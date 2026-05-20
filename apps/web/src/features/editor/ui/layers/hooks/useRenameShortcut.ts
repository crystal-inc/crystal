/**
 * F2 → open inline rename input in the layers panel.
 *
 * Target row resolution:
 *  - `lastInteractedRowId` if it's still in the current selection,
 *  - otherwise the first node from `selectedIds` in DFS order,
 *  - otherwise no-op (nothing selected → nothing to rename).
 *
 * Ignored while focus is in any text input — typing F2 inside a rename
 * field should let the input handle it natively, not bounce open a new
 * one. Single-selection F2 opens the same UI on a single row; the commit
 * branches on `selectedIds.size` to decide between single-name update
 * and the pattern-expansion path.
 */

import { useMountEffect } from '@repo/shared/react';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { getLayerTreeOrder } from '@/features/editor/core/utils/getLayerTreeOrder';

function isTypingInInput(): boolean {
  const a = document.activeElement;
  if (!a) return false;
  if (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT') return true;
  if ((a as HTMLElement).isContentEditable) return true;
  return false;
}

export function useRenameShortcut(
  setRenamingNodeId: (id: string | null) => void,
): void {
  useMountEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'F2') return;
      if (isTypingInInput()) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;

      const { selectedIds, lastInteractedRowId } = useSelectionStore.getState();
      if (selectedIds.size === 0) return;

      const graph = useSceneStore.getState().graph;
      if (!graph) return;

      const candidate =
        lastInteractedRowId && selectedIds.has(lastInteractedRowId)
          ? lastInteractedRowId
          : (getLayerTreeOrder(graph, [...selectedIds])[0] ?? null);

      if (!candidate) return;
      e.preventDefault();
      setRenamingNodeId(candidate);
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });
}
