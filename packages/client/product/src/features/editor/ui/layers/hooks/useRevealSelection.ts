import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  hasPendingSelectionInteraction,
  useSelectionStore,
} from '@/features/editor/core/stores/selection';
import { getSceneGraphAttachmentToken } from '@/features/editor/core/stores/scene';
import { useCanvasPorts } from '@/features/editor/core/hooks/useCanvasState';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import type { CanvasViewStatePorts } from '@/features/editor/core/engine/canvasStateBinding';
import { useLayersContext } from '../context/LayersContext';
import {
  type SceneGraph,
  nodeSceneTarget,
  sceneTargetKey,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';

function hierarchyAncestorKeys(
  target: SceneTarget,
  graph: SceneGraph,
): SceneTargetKey[] {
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
  readonly target: SceneTarget;
  readonly version: number;
  readonly attachment: symbol;
  readonly pending: boolean;
  readonly consume: () => boolean;
}

/** Canonical UI intent: one latest request per Layers owner. Its identifiers
 * retain no graph; consumption and attachment checks retire stale requests. */
type SelectionRevealOwner = Pick<
  CanvasViewStatePorts,
  'scene' | 'selection'
> & {
  readonly isCurrent?: () => boolean;
};

export function createSelectionRevealRequest(
  target: SceneTarget,
  version: number,
  attachment: symbol,
  owner?: SelectionRevealOwner,
): SelectionRevealRequest {
  const key = sceneTargetKey(target);
  let pending = true;
  return {
    target,
    version,
    attachment,
    get pending() {
      return pending;
    },
    consume: () => {
      if (!pending) return false;
      pending = false;
      return (
        owner?.isCurrent?.() !== false &&
        !hasPendingSelectionInteraction(owner?.selection) &&
        getSceneGraphAttachmentToken(owner?.scene) === attachment &&
        (owner?.selection ?? useSelectionStore).getState()
          .selectionCommitVersion === version &&
        (owner?.selection ?? useSelectionStore)
          .getState()
          .selection.targets.has(key)
      );
    },
  };
}

/** One terminal UI request; preview changes only row highlights. */
export function useRevealSelection(): SelectionRevealRequest | null {
  const ports = useCanvasPorts();
  const session = useOptionalCanvasSession();
  const {
    actions: { setCollapsedKeys },
  } = useLayersContext();
  const [request, setRequest] = useState<SelectionRevealRequest | null>(null);
  const reveal = (state: ReturnType<typeof ports.selection.getState>) => {
    const target = state.selection.targets.values().next().value;
    const graph = ports.scene.getState().graph;
    const attachment = getSceneGraphAttachmentToken(ports.scene);
    if (!target || !graph || !attachment) {
      setRequest(null);
      return;
    }
    const ancestors = hierarchyAncestorKeys(target, graph);
    if (ancestors.length > 0)
      setCollapsedKeys((collapsed) => {
        if (!ancestors.some((key) => collapsed.has(key))) return collapsed;
        const next = new Set(collapsed);
        for (const key of ancestors) next.delete(key);
        return next;
      });
    setRequest(
      createSelectionRevealRequest(
        target,
        state.selectionCommitVersion,
        attachment,
        { ...ports, isCurrent: session?.binding.isCurrent },
      ),
    );
  };
  useMountEffect(() => {
    // A tree opened on a selection starts at the selected row.
    reveal(ports.selection.getState());
    return ports.selection.subscribe((state, previous) => {
      if (state.selectionCommitVersion !== previous.selectionCommitVersion)
        reveal(state);
    });
  });
  return request;
}
