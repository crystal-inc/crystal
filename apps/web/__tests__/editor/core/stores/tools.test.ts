import { describe, it, expect, beforeEach } from 'vitest'
import { useToolStore } from '@/features/editor/core/stores/tools'
import { useSelectionStore } from '@/features/editor/core/stores/selection'

describe('useToolStore tool change clears hover', () => {
  beforeEach(() => {
    useSelectionStore.setState({
      selectedIds: new Set(),
      hoveredId: null,
      dropTargetFrameId: null,
      editingPathId: null,
    })
    useToolStore.setState({ activeTool: 'move' })
  })

  it('clears hoveredId when changing tool away from move', () => {
    useSelectionStore.getState().setHovered('node-a')
    useToolStore.getState().setTool('frame')
    expect(useSelectionStore.getState().hoveredId).toBeNull()
    expect(useToolStore.getState().activeTool).toBe('frame')
  })

  it('does not clear hoveredId when staying on move', () => {
    useSelectionStore.getState().setHovered('node-a')
    useToolStore.getState().setTool('move')
    // No-op for activeTool — still 'move' — and hover preserved.
    expect(useSelectionStore.getState().hoveredId).toBe('node-a')
  })

  it('clears hoveredId via setSubTool when parent tool is not move', () => {
    useSelectionStore.getState().setHovered('node-a')
    useToolStore.getState().setSubTool('shapes', 'ellipse')
    expect(useSelectionStore.getState().hoveredId).toBeNull()
    expect(useToolStore.getState().activeTool).toBe('shapes')
    expect(useToolStore.getState().activeSubTools.shapes).toBe('ellipse')
  })
})
