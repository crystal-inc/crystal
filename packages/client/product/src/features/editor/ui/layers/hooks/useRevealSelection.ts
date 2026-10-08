import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  hasPendingSelectionInteraction,
  useSelectionStore,
} from '@/features/editor/core/stores/selection';
import {
  requireGraph,
  useSceneStore,
  getSceneGraphAttachmentToken,
} from '@/features/editor/core/stores/scene';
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

export interface SelectionRevealRequest {
  readonly key: SceneTargetKey;
  readonly version: number;
  readonly attachment: symbol;
  readonly pending: boolean;
  readonly consume: () => boolean;
}

/** Canonical UI intent: one latest request per Layers owner. Its identifiers
 * retain no graph; consumption and attachment checks retire stale requests. */
export function createSelectionRevealRequest(
  key: SceneTargetKey,
  version: number,
  attachment: symbol,
): SelectionRevealRequest {
  let pending = true;
  return {
    key,
    version,
    attachment,
    get pending() {
      return pending;
    },
    consume: () => {
      if (!pending) return false;
      pending = false;
      return (
        !hasPendingSelectionInteraction() &&
        getSceneGraphAttachmentToken() === attachment &&
        useSelectionStore.getState().selectionCommitVersion === version &&
        useSelectionStore.getState().selection.targets.has(key)
      );
    },
  };
}

/** One terminal UI request; preview changes only row highlights. */
export function useRevealSelection(): SelectionRevealRequest | null {
  const {
    actions: { setCollapsedKeys },
  } = useLayersContext();
  const [request, setRequest] = useState<SelectionRevealRequest | null>(null);
  useMountEffect(() =>
    useSelectionStore.subscribe((state, previous) => {
      if (state.selectionCommitVersion === previous.selectionCommitVersion)
        return;
      const target = state.selection.targets.values().next().value;
      if (!target) {
        setRequest(null);
        return;
      }
      const graph = useSceneStore.getState().graph;
      const attachment = getSceneGraphAttachmentToken();
      if (!graph || !attachment) {
        setRequest(null);
        return;
      }
      const ancestors = hierarchyAncestorKeys(target);
      if (ancestors.length > 0)
        setCollapsedKeys((collapsed) => {
          if (!ancestors.some((key) => collapsed.has(key))) return collapsed;
          const next = new Set(collapsed);
          for (const key of ancestors) next.delete(key);
          return next;
        });
      setRequest(
        createSelectionRevealRequest(
          sceneTargetKey(target),
          state.selectionCommitVersion,
          attachment,
        ),
      );
    }),
  );
  return request;
}
