import { useSelectionStore } from '@/features/editor/scene/stores/selection'

/** Wraps Zustand selection store. Returns selectedIds, hoveredId, and selection actions. */
export function useSelection() {
  const selectedIds = useSelectionStore((s) => s.selectedIds)
  const hoveredId = useSelectionStore((s) => s.hoveredId)
  const dropTargetFrameId = useSelectionStore((s) => s.dropTargetFrameId)
  const select = useSelectionStore((s) => s.select)
  const setSelection = useSelectionStore((s) => s.setSelection)
  const deselect = useSelectionStore((s) => s.deselect)
  const clearSelection = useSelectionStore((s) => s.clearSelection)
  const toggleSelect = useSelectionStore((s) => s.toggleSelect)
  const setHovered = useSelectionStore((s) => s.setHovered)
  const setDropTargetFrame = useSelectionStore((s) => s.setDropTargetFrame)
  const editingPathId = useSelectionStore((s) => s.editingPathId)
  const setEditingPathId = useSelectionStore((s) => s.setEditingPathId)
  return {
    selectedIds, hoveredId, dropTargetFrameId, editingPathId,
    select, setSelection, deselect, clearSelection, toggleSelect,
    setHovered, setDropTargetFrame, setEditingPathId,
  }
}
