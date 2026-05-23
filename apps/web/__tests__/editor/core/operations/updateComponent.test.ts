import { describe, it, expect, beforeEach } from 'vitest'
import { WorkspaceTesting } from '@repo/workspace/testing'
import { createNode } from '@repo/engine/nodes'
import { createStandaloneSceneGraph } from '@repo/engine/testing'
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc'
import { useSceneStore } from '@/features/editor/core/stores/scene'

import { updateComponent } from '@/features/editor/core/operations/updateComponent'

describe('updateComponent (canonical)', () => {
  let graph: ReturnType<typeof createStandaloneSceneGraph>

  beforeEach(async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: `test-${crypto.randomUUID()}` })
    setCurrentDoc(doc)
    graph = createStandaloneSceneGraph()
    useSceneStore.setState({ graph } as never)
  })

  it('merges a transform patch onto an existing node and returns ok', async () => {
    const rect = createNode('rect', { transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 } })
    graph.addNode(rect)

    const result = await updateComponent({ nodeId: rect.id, key: 'transform', patch: { x: 200 } })

    expect(result.ok).toBe(true)
    const updated = graph.getNode(rect.id)!
    expect(updated.components.transform.x).toBe(200)
    // other fields are preserved (merge, not replace)
    expect(updated.components.transform.y).toBe(50)
    expect(updated.components.transform.width).toBe(100)
  })

  it('returns an error for a non-existent node id', async () => {
    const result = await updateComponent({ nodeId: 'nonexistent', key: 'transform', patch: { x: 10 } })

    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('update-failed')
  })
})
