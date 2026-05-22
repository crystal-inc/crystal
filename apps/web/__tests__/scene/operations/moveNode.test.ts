import { describe, it, expect, beforeEach, vi } from 'vitest'

// Track what getWorldTransform and getParentWorldOffset return
let worldTransforms: Record<string, { x: number; y: number }> = {}
let parentOffsets: Record<string | 'null', { x: number; y: number }> = {}

vi.mock('@repo/engine/geometry', () => ({
  getWorldTransform: vi.fn((_graph, nodeId: string) => {
    return worldTransforms[nodeId] ?? { x: 0, y: 0 }
  }),
  getParentWorldOffset: vi.fn((_graph, parentId: string | null) => {
    return parentOffsets[parentId ?? 'null'] ?? { x: 0, y: 0 }
  }),
}))

import { moveNodePreservingWorldPosition } from '@repo/engine/operations'

describe('moveNodePreservingWorldPosition', () => {
  let moveNodeMock: ReturnType<typeof vi.fn>
  let updateComponentMock: ReturnType<typeof vi.fn>
  let graph: { getNode: ReturnType<typeof vi.fn>; moveNode: ReturnType<typeof vi.fn>; updateComponent: ReturnType<typeof vi.fn> }

  beforeEach(() => {
    moveNodeMock = vi.fn()
    updateComponentMock = vi.fn()
    worldTransforms = {}
    parentOffsets = {}

    graph = {
      getNode: vi.fn((id: string) => {
        if (id === 'rect1') return { id: 'rect1', type: 'rect', components: { transform: { x: 50, y: 50 } } }
        if (id === 'frame1') return { id: 'frame1', type: 'frame', components: { transform: { x: 100, y: 100 } } }
        return undefined
      }),
      moveNode: moveNodeMock,
      updateComponent: updateComponentMock,
    }
  })

  it('moves node to new parent and adjusts local position to preserve world position', async () => {
    // Node is at world position (200, 150)
    worldTransforms['rect1'] = { x: 200, y: 150 }
    // New parent (frame1) is at world offset (100, 100)
    parentOffsets['frame1'] = { x: 100, y: 100 }

    moveNodePreservingWorldPosition(graph as any, { nodeId: 'rect1', newParentId: 'frame1' })

    expect(moveNodeMock).toHaveBeenCalledWith('rect1', 'frame1', undefined)
    // Local position should be world - parent offset = (100, 50)
    expect(updateComponentMock).toHaveBeenCalledWith('rect1', 'transform', {
      x: 100,
      y: 50,
    })
  })

  it('moves node to root (null parent) — offset is (0,0)', async () => {
    worldTransforms['rect1'] = { x: 200, y: 150 }
    parentOffsets['null'] = { x: 0, y: 0 }

    moveNodePreservingWorldPosition(graph as any, { nodeId: 'rect1', newParentId: null })

    expect(moveNodeMock).toHaveBeenCalledWith('rect1', null, undefined)
    expect(updateComponentMock).toHaveBeenCalledWith('rect1', 'transform', {
      x: 200,
      y: 150,
    })
  })

  it('passes index when provided', async () => {
    worldTransforms['rect1'] = { x: 0, y: 0 }
    parentOffsets['frame1'] = { x: 0, y: 0 }

    moveNodePreservingWorldPosition(graph as any, { nodeId: 'rect1', newParentId: 'frame1', index: 2 })

    expect(moveNodeMock).toHaveBeenCalledWith('rect1', 'frame1', 2)
  })

  it('does nothing for non-existent node', () => {
    moveNodePreservingWorldPosition(graph as any, { nodeId: 'nonexistent', newParentId: 'frame1' })

    expect(moveNodeMock).not.toHaveBeenCalled()
    expect(updateComponentMock).not.toHaveBeenCalled()
  })

  it('preserves world position when moving between nested frames', async () => {
    // Node at world (300, 250), moving to frame at offset (150, 100)
    worldTransforms['rect1'] = { x: 300, y: 250 }
    parentOffsets['frame1'] = { x: 150, y: 100 }

    moveNodePreservingWorldPosition(graph as any, { nodeId: 'rect1', newParentId: 'frame1' })

    expect(updateComponentMock).toHaveBeenCalledWith('rect1', 'transform', {
      x: 150,
      y: 150,
    })
  })
})
