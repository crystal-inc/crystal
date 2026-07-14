import { describe, it, expect, beforeEach, vi } from 'vitest'
import { WorkspaceTesting } from '@repo/workspace/testing'
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc'
import { useSceneStore } from '@/features/editor/core/stores/scene'

vi.mock('@repo/engine/operations', () => ({
  moveNodePreservingWorldPosition: vi.fn(),
  pruneEmptyAncestors: vi.fn(() => []),
}))

import { moveNodePreservingWorldPosition } from '@repo/engine/operations'
import { moveNode } from '@/features/editor/core/operations/moveNode'

describe('moveNode (canonical)', () => {
  beforeEach(async () => {
    vi.mocked(moveNodePreservingWorldPosition).mockReset()

    const doc = await WorkspaceTesting.open({ workspaceId: `test-${crypto.randomUUID()}` })
    setCurrentDoc(doc)

    useSceneStore.setState({
      graph: {
        getNode: (id: string) => {
          if (id === 'rect1') return { id: 'rect1', type: 'rect', components: { transform: { x: 50, y: 50 } } }
          if (id === 'frame1') return { id: 'frame1', type: 'frame', components: { transform: { x: 100, y: 100 } } }
          return undefined
        },
      } as any,
    } as any)
  })

  it('delegates to engine moveNodePreservingWorldPosition and returns ok', async () => {
    const result = await moveNode({ nodeId: 'rect1', newParentId: 'frame1' })

    expect(result.ok).toBe(true)
    expect(moveNodePreservingWorldPosition).toHaveBeenCalledWith(
      expect.anything(),
      'rect1',
      'frame1',
      undefined,
    )
  })

  it('passes index when provided', async () => {
    await moveNode({ nodeId: 'rect1', newParentId: 'frame1', index: 2 })

    expect(moveNodePreservingWorldPosition).toHaveBeenCalledWith(
      expect.anything(),
      'rect1',
      'frame1',
      2,
    )
  })

  it('returns an error for non-existent node', async () => {
    const result = await moveNode({ nodeId: 'nonexistent', newParentId: 'frame1' })

    expect(result.ok).toBe(false)
    expect(moveNodePreservingWorldPosition).not.toHaveBeenCalled()
  })

  it('delegates to root (null parent)', async () => {
    const result = await moveNode({ nodeId: 'rect1', newParentId: null })

    expect(result.ok).toBe(true)
    expect(moveNodePreservingWorldPosition).toHaveBeenCalledWith(
      expect.anything(),
      'rect1',
      null,
      undefined,
    )
  })
})
