import { useSceneStore } from '@/features/editor/scene/stores/scene'

/** Wraps Zustand scene store. Returns node CRUD, traversal helpers, and version counters. */
export function useScene() {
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
  const version = useSceneStore((s) => s.version)
  const structuralVersion = useSceneStore((s) => s.structuralVersion)
  return {
    getNode, getChildren, getParent, getAncestors, getDescendants, getRootIds, getAllNodes,
    updateNode, updateComponent, addNode, removeNode, moveNode, reorderChildren,
    addColorStyle, updateColorStyle, removeColorStyle,
    version, structuralVersion,
  }
}
