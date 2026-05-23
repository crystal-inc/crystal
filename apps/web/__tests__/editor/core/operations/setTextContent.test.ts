import { describe, it, expect, beforeEach } from 'vitest'
import { WorkspaceTesting } from '@repo/workspace/testing'
import { createNode, readPlainText } from '@repo/engine/nodes'
import { createStandaloneSceneGraph } from '@repo/engine/testing'
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc'
import { useSceneStore } from '@/features/editor/core/stores/scene'

import { setTextContent } from '@/features/editor/core/operations/text/setTextContent'

describe('setTextContent (canonical)', () => {
  let graph: ReturnType<typeof createStandaloneSceneGraph>

  beforeEach(async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: `test-${crypto.randomUUID()}` })
    setCurrentDoc(doc)
    graph = createStandaloneSceneGraph()
    useSceneStore.setState({ graph } as never)
  })

  it('replaces a text node content with the given plain text and returns ok', async () => {
    const text = createNode('text')
    graph.addNode(text)

    const result = await setTextContent({ nodeId: text.id, text: 'Hello' })

    expect(result.ok).toBe(true)
    const updated = graph.getNode(text.id)!
    expect(readPlainText(updated.components.text!.doc)).toBe('Hello')
  })

  it('returns an error for a non-existent node id', async () => {
    const result = await setTextContent({ nodeId: 'nonexistent', text: 'Hello' })

    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('set-text-failed')
  })

  it('returns an error when the node has no text component', async () => {
    const rect = createNode('rect')
    graph.addNode(rect)

    const result = await setTextContent({ nodeId: rect.id, text: 'Hello' })

    expect(result.ok).toBe(false)
    expect(result.error?.code).toBe('set-text-failed')
  })
})
