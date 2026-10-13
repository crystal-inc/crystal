import { useMemo } from 'react';
import { useCanvasSceneStore } from './useCanvasState';

/** Scene read/write actions. Stable function references — does NOT trigger re-renders on scene changes. */
export function useSceneActions() {
  const getNode = useCanvasSceneStore((s) => s.getNode);
  const getChildren = useCanvasSceneStore((s) => s.getChildren);
  const getParent = useCanvasSceneStore((s) => s.getParent);
  const getAncestors = useCanvasSceneStore((s) => s.getAncestors);
  const getDescendants = useCanvasSceneStore((s) => s.getDescendants);
  const getRootIds = useCanvasSceneStore((s) => s.getRootIds);
  const getAllNodes = useCanvasSceneStore((s) => s.getAllNodes);
  const updateNode = useCanvasSceneStore((s) => s.updateNode);
  const updateComponent = useCanvasSceneStore((s) => s.updateComponent);
  const addNode = useCanvasSceneStore((s) => s.addNode);
  const removeNode = useCanvasSceneStore((s) => s.removeNode);
  const moveNode = useCanvasSceneStore((s) => s.moveNode);
  const reorderChildren = useCanvasSceneStore((s) => s.reorderChildren);
  return {
    getNode,
    getChildren,
    getParent,
    getAncestors,
    getDescendants,
    getRootIds,
    getAllNodes,
    updateNode,
    updateComponent,
    addNode,
    removeNode,
    moveNode,
    reorderChildren,
  };
}

type SceneActions = ReturnType<typeof useSceneActions>;

/**
 * The read functions re-created for one scene revision. The store's getters are
 * stable references over a MUTABLE graph, so anything memoized on them — by hand
 * or by the React Compiler, which keys a cached read on the function it called —
 * would keep answering with the scene it first read. Giving the reads the
 * revision's identity makes every such cache invalidate exactly when the scene
 * it read has moved.
 */
function useRevisionReads(
  actions: SceneActions,
  revision: number,
): SceneActions {
  return useMemo(
    () => ({
      ...actions,
      getNode: (id) => actions.getNode(id),
      getChildren: (id) => actions.getChildren(id),
      getParent: (id) => actions.getParent(id),
      getAncestors: (id) => actions.getAncestors(id),
      getDescendants: (id) => actions.getDescendants(id),
      getRootIds: () => actions.getRootIds(),
      getAllNodes: () => actions.getAllNodes(),
    }),
    // `revision` is the point: a new revision is a new set of reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      actions.getNode,
      actions.getChildren,
      actions.getParent,
      actions.getAncestors,
      actions.getDescendants,
      actions.getRootIds,
      actions.getAllNodes,
      revision,
    ],
  );
}

/** Scene actions + re-renders on structural changes (add/remove/reparent nodes). Reads are bound to the structural revision. */
export function useSceneWithStructure() {
  const actions = useSceneActions();
  const structuralVersion = useCanvasSceneStore((s) => s.structuralVersion);
  return { ...useRevisionReads(actions, structuralVersion), structuralVersion };
}

/** Scene actions + re-renders on every scene change (property edits, transforms, colors). Reads are bound to the scene revision. Use sparingly. */
export function useSceneWithVersion() {
  const actions = useSceneActions();
  const version = useCanvasSceneStore((s) => s.version);
  return { ...useRevisionReads(actions, version), version };
}
