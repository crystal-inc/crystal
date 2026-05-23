import { describe, it, expect, beforeEach } from 'vitest'
import { WorkspaceTesting } from '@repo/workspace/testing'
import { createNode } from '@repo/engine/nodes'
import { createStandaloneSceneGraph } from '@repo/engine/testing'
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc'
import { useSceneStore } from '@/features/editor/core/stores/scene'

import { removeNode } from '@/features/editor/core/operations/removeNode'

describe('removeNode (canonical)', () => {
  let graph: ReturnType<typeof createStandaloneSceneGraph>

  beforeEach(async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: `test-${crypto.randomUUID()}` })
    setCurrentDoc(doc)
    graph = createStandaloneSceneGraph()
    useSceneStore.setState({ graph } as never)
  })

  it('removes the targeted node and leaves siblings intact', async () => {
    const a = createNode('rect')
    const b = createNode('rect')
    graph.addNode(a)
    graph.addNode(b)

    const result = await removeNode({ nodeIds: [a.id] })

    expect(result.ok).toBe(true)
    expect(graph.getNode(a.id)).toBeUndefined()
    expect(graph.getNode(b.id)).toBeDefined()
  })

  it('removes descendants recursively when removing a parent', async () => {
    const parent = createNode('frame')
    const child = createNode('rect')
    graph.addNode(parent)
    graph.addNode(child, parent.id)

    const result = await removeNode({ nodeIds: [parent.id] })

    expect(result.ok).toBe(true)
    expect(graph.getNode(parent.id)).toBeUndefined()
    expect(graph.getNode(child.id)).toBeUndefined()
  })

  it('removes nothing and returns an error when any id does not exist', async () => {
    const a = createNode('rect')
    graph.addNode(a)

    const result = await removeNode({ nodeIds: [a.id, 'nonexistent'] })

    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('remove-failed')
    expect(graph.getNode(a.id)).toBeDefined()
  })
})
