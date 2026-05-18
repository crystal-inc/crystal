import { describe, it, expect, beforeEach, vi } from 'vitest'
import type * as SceneModule from '@repo/engine/scene'
import { WorkspaceTesting } from '@repo/workspace/testing'
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc'
import { useSceneStore } from '@/features/editor/core/stores/scene'

let frameAtPoint: string | null = null
let parentOffsets: Record<string, { x: number; y: number }> = {}

vi.mock('@repo/engine/scene', async (importOriginal) => {
  const actual = await importOriginal<typeof SceneModule>()
  return {
    ...actual,
    findFrameAtPoint: vi.fn(() => frameAtPoint),
  }
})

vi.mock('@repo/engine/geometry', () => ({
  getParentWorldOffset: vi.fn((_graph, parentId: string) => {
    return parentOffsets[parentId] ?? { x: 0, y: 0 }
  }),
}))

import { insertNodeAtPoint } from '@/features/editor/core/operations/insertNodeAtPoint'
import { findFrameAtPoint } from '@repo/engine/scene'
import type { BaseNode } from '@repo/engine/nodes'

function makeNode(overrides: Partial<BaseNode> = {}): BaseNode {
  return {
    id: 'new1',
    type: 'rect',
    name: 'Rectangle',
    parentId: null,
    components: {
      transform: { x: 200, y: 150, width: 100, height: 80, rotation: 0 },
      fills: [],
      strokes: [],
      effects: [],
    },
    ...overrides,
  } as BaseNode
}

describe('insertNodeAtPoint', () => {
  let addNodeMock: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    addNodeMock = vi.fn()
    frameAtPoint = null
    parentOffsets = {}

    const doc = await WorkspaceTesting.open({ workspaceId: `test-${crypto.randomUUID()}` })
    setCurrentDoc(doc)

    useSceneStore.setState({
      graph: { getNode: vi.fn(() => undefined) } as any,
      addNode: addNodeMock,
    } as any)
  })

  it('inserts at root when no frame at point', async () => {
    frameAtPoint = null
    const node = makeNode()

    await insertNodeAtPoint({ worldX: 200, worldY: 150, node })

    expect(addNodeMock).toHaveBeenCalledOnce()
    const call = addNodeMock.mock.calls[0]
    expect(call[1]).toBeUndefined()
  })

  it('inserts into frame and adjusts position by frame offset', async () => {
    frameAtPoint = 'frame1'
    parentOffsets['frame1'] = { x: 100, y: 50 }
    const node = makeNode()

    await insertNodeAtPoint({ worldX: 200, worldY: 150, node })

    // Node position should be adjusted: world - parent offset
    const insertedNode = addNodeMock.mock.calls[0][0] as BaseNode
    expect(insertedNode.components.transform.x).toBe(100) // 200 - 100
    expect(insertedNode.components.transform.y).toBe(100) // 150 - 50
    expect(addNodeMock).toHaveBeenCalledWith(insertedNode, 'frame1', undefined)
  })

  it('does not mutate the original node when adjusting for frame', async () => {
    frameAtPoint = 'frame1'
    parentOffsets['frame1'] = { x: 50, y: 50 }
    const node = makeNode()
    const originalX = node.components.transform.x

    await insertNodeAtPoint({ worldX: 200, worldY: 150, node })

    // Original node should be untouched
    expect(node.components.transform.x).toBe(originalX)
  })

  it('preserves other node properties when inserting into frame', async () => {
    frameAtPoint = 'frame1'
    parentOffsets['frame1'] = { x: 0, y: 0 }
    const node = makeNode({ name: 'MyRect' })

    await insertNodeAtPoint({ worldX: 200, worldY: 150, node })

    const insertedNode = addNodeMock.mock.calls[0][0] as BaseNode
    expect(insertedNode.name).toBe('MyRect')
    expect(insertedNode.type).toBe('rect')
    expect(insertedNode.components.transform.width).toBe(100)
    expect(insertedNode.components.transform.height).toBe(80)
  })

  it('uses worldX/worldY to find frame (not node position)', async () => {
    frameAtPoint = null
    const node = makeNode()

    await insertNodeAtPoint({ worldX: 999, worldY: 999, node })

    expect(findFrameAtPoint).toHaveBeenCalledWith(expect.anything(), 999, 999)
  })
})
