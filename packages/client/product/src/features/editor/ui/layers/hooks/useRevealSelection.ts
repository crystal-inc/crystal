import { useMountEffect } from '@repo/shared/react';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useLayersContext } from '../context/LayersContext';
import {
  nodeSceneTarget,
  sceneTargetKey,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';

function hierarchyAncestorKeys(target: SceneTarget): SceneTargetKey[] {
  const graph = requireGraph();
  const rootId = target.kind === 'node' ? target.nodeId : target.instanceId;
  const keys = graph
    .getAncestors(rootId)
    .map((node) => sceneTargetKey(nodeSceneTarget(node.id)));

  if (target.kind === 'instance-layer') {
    keys.push(sceneTargetKey(nodeSceneTarget(target.instanceId)));
    for (let depth = 1; depth < target.layerPath.length; depth++) {
      keys.push(
        sceneTargetKey({
          kind: 'instance-layer',
          instanceId: target.instanceId,
          layerPath: target.layerPath.slice(0, depth),
        }),
      );
    }
  }

  return keys;
}

/**
 * On every selection change, disclose the primary target's row: expand its
 * physical and logical ancestors so the row is present in the tree.
 *
 * It does NOT scroll. Selecting on the canvas is a statement about the canvas,
 * and moving the panel underneath the reader's own scroll position answers a
 * question nobody asked — a marquee sweeping a page would drag the list along
 * with it. A row that is off-screen stays off-screen and simply reads as
 * selected when the reader scrolls to it.
 *
 * Uses `useMountEffect` (project's documented escape hatch for subscribing
 * to a pub/sub on mount and unsubscribing on unmount) — `useEffect` is
 * forbidden outside this hook.
 */
export function useRevealSelection(): void {
  const {
    actions: { setCollapsedKeys },
  } = useLayersContext();

  useMountEffect(() => {
    return useSelectionStore.subscribe((state, prev) => {
      if (state.selection === prev.selection) return;
      const target =
        state.selection.primaryKey === null
          ? undefined
          : state.selection.targets.get(state.selection.primaryKey);
      if (!target) return;

      const ancestors = hierarchyAncestorKeys(target);
      if (ancestors.length === 0) return;

      setCollapsedKeys((prev) => {
        const next = new Set(prev);
        let changed = false;
        for (const key of ancestors) if (next.delete(key)) changed = true;
        return changed ? next : prev;
      });
    });
  });
}
