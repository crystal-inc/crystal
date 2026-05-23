import { describe, it, expect, beforeEach } from 'vitest'
import { WorkspaceTesting } from '@repo/workspace/testing'
import { createNode } from '@repo/engine/nodes'
import { createStandaloneSceneGraph } from '@repo/engine/testing'
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc'
import { useSceneStore } from '@/features/editor/core/stores/scene'

import {
  insertCollectionItem,
  updateCollectionItem,
  removeCollectionItem,
} from '@/features/editor/core/operations/collectionItems'

const SOLID_FILL = {
  paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
  opacity: 1,
  visible: true,
}

describe('collectionItems (canonical)', () => {
  let graph: ReturnType<typeof createStandaloneSceneGraph>

  beforeEach(async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: `test-${crypto.randomUUID()}` })
    setCurrentDoc(doc)
    graph = createStandaloneSceneGraph()
    useSceneStore.setState({ graph } as never)
  })

  it('inserts a fill into an existing node and returns ok', async () => {
    const rect = createNode('rect')
    graph.addNode(rect)
    const before = graph.getNode(rect.id)!.components.fills?.fills.length ?? 0

    const result = await insertCollectionItem({ nodeId: rect.id, collection: 'fills', item: SOLID_FILL })

    expect(result.ok).toBe(true)
    const after = graph.getNode(rect.id)!.components.fills?.fills.length ?? 0
    expect(after).toBe(before + 1)
  })

  it('updates a fill at an index and returns ok', async () => {
    const rect = createNode('rect')
    graph.addNode(rect)
    await insertCollectionItem({ nodeId: rect.id, collection: 'fills', item: SOLID_FILL })
    // The freshly-inserted fill lands at the end of the collection.
    const insertedIndex = graph.getNode(rect.id)!.components.fills!.fills.length - 1

    const result = await updateCollectionItem({
      nodeId: rect.id,
      collection: 'fills',
      index: insertedIndex,
      patch: { opacity: 0.5 },
    })

    expect(result.ok).toBe(true)
    expect(graph.getNode(rect.id)!.components.fills!.fills[insertedIndex]!.opacity).toBe(0.5)
  })

  it('removes a fill at an index and returns ok', async () => {
    const rect = createNode('rect')
    graph.addNode(rect)
    await insertCollectionItem({ nodeId: rect.id, collection: 'fills', item: SOLID_FILL })
    const before = graph.getNode(rect.id)!.components.fills!.fills.length

    const result = await removeCollectionItem({ nodeId: rect.id, collection: 'fills', index: 0 })

    expect(result.ok).toBe(true)
    const after = graph.getNode(rect.id)!.components.fills?.fills.length ?? 0
    expect(after).toBe(before - 1)
  })

  it('returns an error for a non-existent node id (insert)', async () => {
    const result = await insertCollectionItem({ nodeId: 'nonexistent', collection: 'fills', item: SOLID_FILL })
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('insert-collection-item-failed')
  })

  it('returns an error for a non-existent node id (update)', async () => {
    const result = await updateCollectionItem({ nodeId: 'nonexistent', collection: 'fills', index: 0, patch: { opacity: 0.5 } })
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('update-collection-item-failed')
  })

  it('returns an error for a non-existent node id (remove)', async () => {
    const result = await removeCollectionItem({ nodeId: 'nonexistent', collection: 'fills', index: 0 })
    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('remove-collection-item-failed')
  })
})
