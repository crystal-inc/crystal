import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkspaceTesting } from '@repo/workspace/testing'
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc'
import { useSceneStore } from '@/features/editor/core/stores/scene'
import { updateNode } from '@/features/editor/core/operations/updateNode'
import { replaceCollectionItems } from '@/features/editor/core/operations/replaceCollectionItems'

describe('canonical plugin write operations', () => {
  const graph = {
    getNode: vi.fn(),
    updateNode: vi.fn(),
    replaceCollectionItems: vi.fn(),
  }

  beforeEach(async () => {
    vi.clearAllMocks()
    graph.getNode.mockReturnValue({ id: 'node', type: 'rect' })
    const doc = await WorkspaceTesting.open({ workspaceId: `test-${crypto.randomUUID()}` })
    setCurrentDoc(doc)
    useSceneStore.setState({ graph } as never)
  })

  it('renames one node through SceneGraph.updateNode', async () => {
    const result = await updateNode({ nodeId: 'node', patch: { name: 'Renamed' } })

    expect(result.ok).toBe(true)
    expect(graph.updateNode).toHaveBeenCalledWith('node', { name: 'Renamed' })
  })

  it('replaces a complete typed collection through SceneGraph.replaceCollectionItems', async () => {
    const fills = [{
      paint: { type: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } },
      opacity: 1,
      visible: true,
    }]
    const result = await replaceCollectionItems({ nodeId: 'node', collection: 'fills', items: fills })

    expect(result.ok).toBe(true)
    expect(graph.replaceCollectionItems).toHaveBeenCalledWith('node', 'fills', fills)
  })
})
