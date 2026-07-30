import { describe, it, expect, beforeEach } from 'vitest'
import { WorkspaceTesting } from '@repo/workspace/testing'
import { createNode } from '@repo/engine/nodes'
import { createStandaloneSceneGraph } from '@repo/engine/testing'
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc'
import { useSceneStore } from '@/features/editor/core/stores/scene'

import { _insertNode } from '@/features/editor/core/operations/insertNode'
import { insertNodeAtPoint } from '@/features/editor/core/operations/insertNodeAtPoint'

const COMPLETE_TRANSFORM = { x: 0, y: 0, width: 100, height: 80, rotation: 0 }

const throwingTransformCases = [
  ['throwing own getter', () => {
    const transform = { ...COMPLETE_TRANSFORM }
    Object.defineProperty(transform, 'width', {
      enumerable: true,
      get: () => { throw new Error('cannot read width') },
    })
    return transform
  }],
  ['throwing descriptor trap', () => new Proxy({ ...COMPLETE_TRANSFORM }, {
    getOwnPropertyDescriptor: () => { throw new Error('cannot inspect transform') },
  })],
  ['throwing get trap', () => new Proxy({ ...COMPLETE_TRANSFORM }, {
    get: () => { throw new Error('cannot read transform') },
  })],
] as const

const throwingNestedNodeCases = [
  ['throwing components.transform getter', () => {
    const components = {}
    Object.defineProperty(components, 'transform', {
      enumerable: true,
      get: () => { throw new Error('cannot read components.transform') },
    })
    return { type: 'rect', components }
  }],
  ['throwing node descriptor trap', () => new Proxy({
    type: 'rect',
    components: { transform: COMPLETE_TRANSFORM },
  }, {
    getOwnPropertyDescriptor: () => { throw new Error('cannot inspect node') },
  })],
  ['throwing node get trap', () => new Proxy({
    type: 'rect',
    components: { transform: COMPLETE_TRANSFORM },
  }, {
    get: () => { throw new Error('cannot read node') },
  })],
  ['throwing components descriptor trap', () => ({
    type: 'rect',
    components: new Proxy({ transform: COMPLETE_TRANSFORM }, {
      getOwnPropertyDescriptor: () => { throw new Error('cannot inspect components') },
    }),
  })],
  ['throwing components get trap', () => ({
    type: 'rect',
    components: new Proxy({ transform: COMPLETE_TRANSFORM }, {
      get: () => { throw new Error('cannot read components') },
    }),
  })],
] as const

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
      node: { type: 'rect', components: { transform: { width: 100, height: 80, rotation: 0 } } },
    })

    expect(result.ok).toBe(true)
    const id = result.data!.nodeId
    const inserted = graph.getNode(id)
    expect(inserted).toBeDefined()
    expect(graph.getParent(id)).toBeNull()
    expect(inserted!.components.transform.x).toBe(200)
    expect(inserted!.components.transform.y).toBe(150)
  })

  it('commits a valid world point with canonical parent-local geometry', async () => {
    const frame = createNode('frame', { transform: { x: 100, y: 50, width: 500, height: 500, rotation: 0 } })
    graph.addNode(frame)

    const result = await insertNodeAtPoint({
      worldX: 200,
      worldY: 150,
      node: { type: 'rect', components: { transform: { width: 100, height: 80, rotation: 0 } } },
    })

    expect(result.ok).toBe(true)
    const inserted = graph.getNode(result.data!.nodeId)!
    expect(graph.getParent(inserted.id)?.id).toBe(frame.id)
    // World (200, 150) inside frame at (100, 50) → local (100, 100).
    expect(inserted.components.transform.x).toBe(100)
    expect(inserted.components.transform.y).toBe(100)
  })

  it.each([
    ['worldX', Number.NaN],
    ['worldX', Number.POSITIVE_INFINITY],
    ['worldX', Number.NEGATIVE_INFINITY],
    ['worldX', '200'],
    ['worldX', null],
    ['worldY', Number.NaN],
    ['worldY', Number.POSITIVE_INFINITY],
    ['worldY', Number.NEGATIVE_INFINITY],
    ['worldY', '150'],
    ['worldY', false],
  ] as const)('rejects invalid %s (%s) before commit insertion', async (field, value) => {
    const payload: unknown = {
      worldX: 200,
      worldY: 150,
      [field]: value,
      node: {
        type: 'rect',
        components: {
          transform: { width: 100, height: 80, rotation: 0 },
        },
      },
    }

    await expect(insertNodeAtPoint(payload as never)).resolves.toEqual({
      ok: false,
      error: {
        code: 'invalid-node-geometry',
        message: expect.any(String),
      },
    })
    expect([...graph.getAllNodes().values()]).toHaveLength(0)
  })

  it('preserves other node properties when inserting into frame', async () => {
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 } })
    graph.addNode(frame)

    const result = await insertNodeAtPoint({
      worldX: 50,
      worldY: 50,
      node: {
        type: 'rect',
        name: 'MyRect',
        components: {
          transform: {
            width: 100,
            height: 80,
            rotation: 25,
            flipHorizontal: true,
          },
        },
      },
    })

    expect(result.ok).toBe(true)
    const inserted = graph.getNode(result.data!.nodeId)!
    expect(inserted.name).toBe('MyRect')
    expect(inserted.type).toBe('rect')
    expect(inserted.components.transform.width).toBe(100)
    expect(inserted.components.transform.height).toBe(80)
    expect(inserted.components.transform.rotation).toBe(25)
    expect(inserted.components.transform.flipHorizontal).toBe(true)
  })

  it('preserves an explicit empty node name', async () => {
    const result = await insertNodeAtPoint({
      worldX: 20,
      worldY: 30,
      node: {
        type: 'rect',
        name: '',
        components: {
          transform: { width: 100, height: 80, rotation: 0 },
        },
      },
    })

    expect(result.ok).toBe(true)
    expect(graph.getNode(result.data!.nodeId)!.name).toBe('')
  })

  it.each(throwingTransformCases)(
    'rejects a %s as structured invalid geometry',
    async (_label, makeTransform) => {
      const payload: unknown = {
        worldX: 20,
        worldY: 30,
        node: {
          type: 'rect',
          components: { transform: makeTransform() },
        },
      }

      await expect(insertNodeAtPoint(payload as never)).resolves.toMatchObject({
        ok: false,
        error: { code: 'invalid-node-geometry' },
      })
      expect([...graph.getAllNodes().values()]).toHaveLength(0)
    },
  )

  it.each(throwingNestedNodeCases)(
    'rejects a %s as structured invalid geometry',
    async (_label, makeNode) => {
      const payload: unknown = {
        worldX: 20,
        worldY: 30,
        node: makeNode(),
      }

      await expect(insertNodeAtPoint(payload as never)).resolves.toMatchObject({
        ok: false,
        error: { code: 'invalid-node-geometry' },
      })
      expect([...graph.getAllNodes().values()]).toHaveLength(0)
    },
  )

  it.each([
    ['throwing point descriptor trap', () => new Proxy({
      worldX: 20,
      worldY: 30,
      node: { type: 'rect', components: { transform: COMPLETE_TRANSFORM } },
    }, {
      getOwnPropertyDescriptor: () => { throw new Error('cannot inspect point') },
    })],
    ['throwing point get trap', () => new Proxy({
      worldX: 20,
      worldY: 30,
      node: { type: 'rect', components: { transform: COMPLETE_TRANSFORM } },
    }, {
      get: () => { throw new Error('cannot read point') },
    })],
  ] as const)(
    'rejects a %s as structured invalid geometry',
    async (_label, makeInput) => {
      await expect(insertNodeAtPoint(makeInput() as never)).resolves.toMatchObject({
        ok: false,
        error: { code: 'invalid-node-geometry' },
      })
    },
  )

  it('uses worldX/worldY to determine the parent frame (not the node position)', async () => {
    const frame = createNode('frame', { transform: { x: 950, y: 950, width: 100, height: 100, rotation: 0 } })
    graph.addNode(frame)

    // Node's own transform sits at (0, 0); we expect insertion at (999, 999)
    // to find the frame and parent into it — proving the parent search uses
    // worldX/worldY, not the node's pre-existing transform.
    const result = await insertNodeAtPoint({
      worldX: 999,
      worldY: 999,
      node: { type: 'rect', components: { transform: { width: 5, height: 5, rotation: 0 } } },
    })

    expect(result.ok).toBe(true)
    expect(graph.getParent(result.data!.nodeId)?.id).toBe(frame.id)
  })

  it.each([
    ['missing geometry', { type: 'rect', components: {} }],
    [
      'non-finite geometry',
      {
        type: 'rect',
        components: {
          transform: {
            width: Number.POSITIVE_INFINITY,
            height: 20,
            rotation: 0,
          },
        },
      },
    ],
  ])('rejects %s from an untyped payload', async (_label, node) => {
    const payload: unknown = { worldX: 10, worldY: 20, node }

    await expect(insertNodeAtPoint(payload as never)).resolves.toEqual({
      ok: false,
      error: {
        code: 'invalid-node-geometry',
        message: expect.any(String),
      },
    })
    expect([...graph.getAllNodes().values()]).toHaveLength(0)
  })
})

describe('insertNode', () => {
  let graph: ReturnType<typeof createStandaloneSceneGraph>

  beforeEach(async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: `test-${crypto.randomUUID()}` })
    setCurrentDoc(doc)
    graph = createStandaloneSceneGraph()
    useSceneStore.setState({ graph } as never)
  })

  it.each([
    ['missing geometry', { type: 'rect', components: {} }],
    [
      'non-finite geometry',
      {
        type: 'rect',
        components: {
          transform: {
            x: 0,
            y: 0,
            width: Number.POSITIVE_INFINITY,
            height: 20,
            rotation: 0,
          },
        },
      },
    ],
  ])('rejects %s from an untyped payload', async (_label, node) => {
    const payload: unknown = { parentId: null, node }

    await expect(_insertNode(payload as never)).resolves.toEqual({
      ok: false,
      error: {
        code: 'invalid-node-geometry',
        message: expect.any(String),
      },
    })
    expect([...graph.getAllNodes().values()]).toHaveLength(0)
  })

  it('preserves an explicit empty node name', async () => {
    const result = await _insertNode({
      parentId: null,
      node: {
        type: 'rect',
        name: '',
        components: { transform: COMPLETE_TRANSFORM },
      },
    })

    expect(result.ok).toBe(true)
    expect(graph.getNode(result.data!.nodeId)!.name).toBe('')
  })

  it.each(throwingTransformCases)(
    'rejects a %s as structured invalid geometry',
    async (_label, makeTransform) => {
      const payload: unknown = {
        parentId: null,
        node: {
          type: 'rect',
          components: { transform: makeTransform() },
        },
      }

      await expect(_insertNode(payload as never)).resolves.toMatchObject({
        ok: false,
        error: { code: 'invalid-node-geometry' },
      })
      expect([...graph.getAllNodes().values()]).toHaveLength(0)
    },
  )

  it.each(throwingNestedNodeCases)(
    'rejects a %s as structured invalid geometry',
    async (_label, makeNode) => {
      const payload: unknown = { parentId: null, node: makeNode() }

      await expect(_insertNode(payload as never)).resolves.toMatchObject({
        ok: false,
        error: { code: 'invalid-node-geometry' },
      })
      expect([...graph.getAllNodes().values()]).toHaveLength(0)
    },
  )
})
