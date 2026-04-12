import { useSelectionStore } from '@/features/editor/core/stores/selection'

/** Only selected IDs — re-renders only on selection change. */
export function useSelectedIds() {
  return useSelectionStore((s) => s.selectedIds)
}

/** Only hovered ID — re-renders only on hover change. */
export function useHoveredId() {
  return useSelectionStore((s) => s.hoveredId)
}

/** Only editing path ID. */
export function useEditingPathId() {
  return useSelectionStore((s) => s.editingPathId)
}

/** Only drop target frame ID. */
export function useDropTargetFrameId() {
  return useSelectionStore((s) => s.dropTargetFrameId)
}

/** Only selection action functions — NEVER re-renders (stable refs). */
export function useSelectionActions() {
  const select = useSelectionStore((s) => s.select)
  const setSelection = useSelectionStore((s) => s.setSelection)
  const deselect = useSelectionStore((s) => s.deselect)
  const clearSelection = useSelectionStore((s) => s.clearSelection)
  const toggleSelect = useSelectionStore((s) => s.toggleSelect)
  const setHovered = useSelectionStore((s) => s.setHovered)
  const setDropTargetFrame = useSelectionStore((s) => s.setDropTargetFrame)
  const setEditingPathId = useSelectionStore((s) => s.setEditingPathId)
  return { select, setSelection, deselect, clearSelection, toggleSelect, setHovered, setDropTargetFrame, setEditingPathId }
}

/**
 * @deprecated Use useSelectedIds(), useHoveredId(), useSelectionActions() etc.
 */
export function useSelection() {
  const selectedIds = useSelectionStore((s) => s.selectedIds)
  const hoveredId = useSelectionStore((s) => s.hoveredId)
  const dropTargetFrameId = useSelectionStore((s) => s.dropTargetFrameId)
  const editingPathId = useSelectionStore((s) => s.editingPathId)
  const select = useSelectionStore((s) => s.select)
  const setSelection = useSelectionStore((s) => s.setSelection)
  const deselect = useSelectionStore((s) => s.deselect)
  const clearSelection = useSelectionStore((s) => s.clearSelection)
  const toggleSelect = useSelectionStore((s) => s.toggleSelect)
  const setHovered = useSelectionStore((s) => s.setHovered)
  const setDropTargetFrame = useSelectionStore((s) => s.setDropTargetFrame)
  const setEditingPathId = useSelectionStore((s) => s.setEditingPathId)
  return {
    selectedIds, hoveredId, dropTargetFrameId, editingPathId,
    select, setSelection, deselect, clearSelection, toggleSelect,
    setHovered, setDropTargetFrame, setEditingPathId,
  }
}
