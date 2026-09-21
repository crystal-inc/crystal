import { useSelectionStore } from '@/features/editor/core/stores/selection'
import { useShallow } from 'zustand/react/shallow'
import { useMemo } from 'react'
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection'

export function useSceneSelection() {
  return useSelectionStore((s) => s.selection)
}

/** Concrete-node projection for algorithms that cannot address virtual layers. */
export function useSelectedIds() {
  const selection = useSceneSelection()
  return useMemo(() => sceneSelectionNodeIds(selection), [selection])
}

/**
 * Whether any concrete node is selected, as a boolean.
 *
 * For consumers that only need "is there a selection". A boolean compares
 * equal, so re-asserting a selection does not re-render them — which matters
 * anywhere above a list, where projecting the selected ids instead would
 * rebuild a set of every selected id on every write.
 */
export function useHasSelectedNodes() {
  return useSelectionStore((s) => {
    for (const target of s.selection.targets.values()) {
      if (target.kind === 'node') return true
    }
    return false
  })
}

export function useHoveredTarget() {
  return useSelectionStore((s) => s.hoveredTarget)
}

/** Concrete-node projection for hover consumers that draw real nodes. */
export function useHoveredId() {
  const target = useHoveredTarget()
  return target?.kind === 'node' ? target.nodeId : null
}

/** Only editing path ID. */
export function useEditingPathId() {
  return useSelectionStore((s) => s.editingPathId)
}

/** Only drop target frame ID. */
export function useDropTargetFrameId() {
  return useSelectionStore((s) => s.dropTargetFrameId)
}

/** Only selection action functions — NEVER re-renders (stable refs, stable object). */
export function useSelectionActions() {
  return useSelectionStore(
    useShallow((s) => ({
      select: s.select,
      setSelection: s.setSelection,
      deselect: s.deselect,
      clearSelection: s.clearSelection,
      toggleSelect: s.toggleSelect,
      setHovered: s.setHovered,
      setDropTargetFrame: s.setDropTargetFrame,
      setEditingPathId: s.setEditingPathId,
    })),
  )
}
