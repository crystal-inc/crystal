import { useSceneStore } from '@/features/editor/scene/stores/scene'

/** Scene read/write actions. Stable function references — does NOT trigger re-renders on scene changes. */
export function useSceneActions() {
  const getNode = useSceneStore((s) => s.getNode)
  const getChildren = useSceneStore((s) => s.getChildren)
  const getParent = useSceneStore((s) => s.getParent)
  const getAncestors = useSceneStore((s) => s.getAncestors)
  const getDescendants = useSceneStore((s) => s.getDescendants)
  const getRootIds = useSceneStore((s) => s.getRootIds)
  const getAllNodes = useSceneStore((s) => s.getAllNodes)
  const updateNode = useSceneStore((s) => s.updateNode)
  const updateComponent = useSceneStore((s) => s.updateComponent)
  const addNode = useSceneStore((s) => s.addNode)
  const removeNode = useSceneStore((s) => s.removeNode)
  const moveNode = useSceneStore((s) => s.moveNode)
  const reorderChildren = useSceneStore((s) => s.reorderChildren)
  const addColorStyle = useSceneStore((s) => s.addColorStyle)
  const updateColorStyle = useSceneStore((s) => s.updateColorStyle)
  const removeColorStyle = useSceneStore((s) => s.removeColorStyle)
  return {
    getNode, getChildren, getParent, getAncestors, getDescendants, getRootIds, getAllNodes,
    updateNode, updateComponent, addNode, removeNode, moveNode, reorderChildren,
    addColorStyle, updateColorStyle, removeColorStyle,
  }
}

/** Scene actions + re-renders on structural changes (add/remove/reparent nodes). */
export function useSceneWithStructure() {
  const actions = useSceneActions()
  const structuralVersion = useSceneStore((s) => s.structuralVersion)
  return { ...actions, structuralVersion }
}

/** Scene actions + re-renders on every scene change (property edits, transforms, colors). Use sparingly. */
export function useSceneWithVersion() {
  const actions = useSceneActions()
  const version = useSceneStore((s) => s.version)
  return { ...actions, version }
}
