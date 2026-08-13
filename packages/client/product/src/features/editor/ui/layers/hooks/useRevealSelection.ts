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

function findLayerRow(key: SceneTargetKey): HTMLElement | null {
  for (const row of document.querySelectorAll<HTMLElement>(
    '[data-layer-key]',
  )) {
    if (row.dataset.layerKey === key) return row;
  }
  return null;
}

/**
 * On every selection change, reveal the primary exact target's row in the
 * layers panel: expand physical and logical ancestors so the row is in the tree, then
 * adjust only the Layers scroll container after one frame to place the row
 * near the middle of its visible area. Assigning that container's `scrollTop`
 * directly avoids `scrollIntoView`, which can also scroll the application
 * document while walking the target's full ancestor chain.
 *
 * Uses `useMountEffect` (project's documented escape hatch for subscribing
 * to a pub/sub on mount and unsubscribing on unmount) — `useEffect` is
 * forbidden outside this hook.
 */
export function useRevealSelection(): void {
  const {
    actions: { setCollapsedKeys },
    meta: { scrollContainerRef },
  } = useLayersContext();

  useMountEffect(() => {
    return useSelectionStore.subscribe((state, prev) => {
      if (state.selection === prev.selection) return;
      const target =
        state.selection.primaryKey === null
          ? undefined
          : state.selection.targets.get(state.selection.primaryKey);
      if (!target) return;
      const targetKey = sceneTargetKey(target);

      const ancestors = hierarchyAncestorKeys(target);
      if (ancestors.length > 0) {
        setCollapsedKeys((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const key of ancestors) if (next.delete(key)) changed = true;
          return changed ? next : prev;
        });
      }

      requestAnimationFrame(() => {
        const el = findLayerRow(targetKey);
        const scrollContainer = scrollContainerRef?.current;
        if (!el || !scrollContainer) return;

        const containerRect = scrollContainer.getBoundingClientRect();
        const elementRect = el.getBoundingClientRect();
        const elementCenterInContent =
          elementRect.top -
          containerRect.top +
          scrollContainer.scrollTop +
          elementRect.height / 2;
        scrollContainer.scrollTop = Math.max(
          0,
          elementCenterInContent - scrollContainer.clientHeight / 2,
        );
      });
    });
  });
}
