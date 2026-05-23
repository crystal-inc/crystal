import { describe, it, expect, beforeEach } from 'vitest'
import { WorkspaceTesting } from '@repo/workspace/testing'
import { createNode } from '@repo/engine/nodes'
import { createStandaloneSceneGraph } from '@repo/engine/testing'
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc'
import { useSceneStore } from '@/features/editor/core/stores/scene'

import { reorderChildren } from '@/features/editor/core/operations/reorderChildren'

describe('reorderChildren (canonical)', () => {
  let graph: ReturnType<typeof createStandaloneSceneGraph>

  beforeEach(async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: `test-${crypto.randomUUID()}` })
    setCurrentDoc(doc)
    graph = createStandaloneSceneGraph()
    useSceneStore.setState({ graph } as never)
  })

  it('reorders a parent frame\'s children into the given permutation and returns ok', async () => {
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 } })
    graph.addNode(parent)
    const a = createNode('rect')
    const b = createNode('rect')
    const c = createNode('rect')
    graph.addNode(a, parent.id)
    graph.addNode(b, parent.id)
    graph.addNode(c, parent.id)

    expect(graph.getChildIds(parent.id)).toEqual([a.id, b.id, c.id])

    const result = await reorderChildren({ parentId: parent.id, orderedChildIds: [c.id, a.id, b.id] })

    expect(result.ok).toBe(true)
    expect(graph.getChildIds(parent.id)).toEqual([c.id, a.id, b.id])
  })

  it('rejects an order that is not a permutation of the current children and mutates nothing', async () => {
    const parent = createNode('frame', { transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 } })
    graph.addNode(parent)
    const a = createNode('rect')
    const b = createNode('rect')
    const c = createNode('rect')
    graph.addNode(a, parent.id)
    graph.addNode(b, parent.id)
    graph.addNode(c, parent.id)

    // Foreign membership: correct length (3) but contains an id ('foreign')
    // that isn't a child of the parent — so not a permutation of [a, b, c].
    const result = await reorderChildren({ parentId: parent.id, orderedChildIds: [c.id, a.id, 'foreign'] })

    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('reorder-failed')
    // Order unchanged.
    expect(graph.getChildIds(parent.id)).toEqual([a.id, b.id, c.id])
  })
})
