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

/** Scene actions + re-renders on structural changes (add/remove/reparent nodes). */
export function useSceneWithStructure() {
  const actions = useSceneActions();
  const structuralVersion = useCanvasSceneStore((s) => s.structuralVersion);
  return { ...actions, structuralVersion };
}

/** Scene actions + re-renders on every scene change (property edits, transforms, colors). Use sparingly. */
export function useSceneWithVersion() {
  const actions = useSceneActions();
  const version = useCanvasSceneStore((s) => s.version);
  return { ...actions, version };
}
