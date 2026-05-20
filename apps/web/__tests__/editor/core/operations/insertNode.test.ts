import { describe, it, expect, beforeEach } from 'vitest'
import { WorkspaceTesting } from '@repo/workspace/testing'
import { createNode } from '@repo/engine/nodes'
import { createStandaloneSceneGraph } from '@repo/engine/testing'
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc'
import { useSceneStore } from '@/features/editor/core/stores/scene'

import { insertNodeAtPoint } from '@/features/editor/core/operations/insertNodeAtPoint'

describe('insertNodeAtPoint', () => {
  let graph: ReturnType<typeof createStandaloneSceneGraph>

  beforeEach(async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: `test-${crypto.randomUUID()}` })
    setCurrentDoc(doc)
    graph = createStandaloneSceneGraph()
    useSceneStore.setState({ graph } as never)
  })

  it('inserts at root when no frame at point', async () => {
    const result = await insertNodeAtPoint({
      worldX: 200,
      worldY: 150,
      node: { type: 'rect', components: { transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 } } },
    })

    expect(result.ok).toBe(true)
    const id = result.data!.nodeId
    const inserted = graph.getNode(id)
    expect(inserted).toBeDefined()
    expect(graph.getParent(id)).toBeNull()
    expect(inserted!.components.transform.x).toBe(200)
    expect(inserted!.components.transform.y).toBe(150)
  })

  it('inserts into frame and adjusts position by frame offset', async () => {
    const frame = createNode('frame', { transform: { x: 100, y: 50, width: 500, height: 500 } })
    graph.addNode(frame)

    const result = await insertNodeAtPoint({
      worldX: 200,
      worldY: 150,
      node: { type: 'rect', components: { transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 } } },
    })

    expect(result.ok).toBe(true)
    const inserted = graph.getNode(result.data!.nodeId)!
    expect(graph.getParent(inserted.id)?.id).toBe(frame.id)
    // World (200, 150) inside frame at (100, 50) → local (100, 100).
    expect(inserted.components.transform.x).toBe(100)
    expect(inserted.components.transform.y).toBe(100)
  })

  it('preserves other node properties when inserting into frame', async () => {
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 500, height: 500 } })
    graph.addNode(frame)

    const result = await insertNodeAtPoint({
      worldX: 50,
      worldY: 50,
      node: { type: 'rect', name: 'MyRect', components: { transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 } } },
    })

    expect(result.ok).toBe(true)
    const inserted = graph.getNode(result.data!.nodeId)!
    expect(inserted.name).toBe('MyRect')
    expect(inserted.type).toBe('rect')
    expect(inserted.components.transform.width).toBe(100)
    expect(inserted.components.transform.height).toBe(80)
  })

  it('uses worldX/worldY to determine the parent frame (not the node position)', async () => {
    const frame = createNode('frame', { transform: { x: 950, y: 950, width: 100, height: 100 } })
    graph.addNode(frame)

    // Node's own transform sits at (0, 0); we expect insertion at (999, 999)
    // to find the frame and parent into it — proving the parent search uses
    // worldX/worldY, not the node's pre-existing transform.
    const result = await insertNodeAtPoint({
      worldX: 999,
      worldY: 999,
      node: { type: 'rect', components: { transform: { x: 0, y: 0, width: 5, height: 5, rotation: 0 } } },
    })

    expect(result.ok).toBe(true)
    expect(graph.getParent(result.data!.nodeId)?.id).toBe(frame.id)
  })
})
