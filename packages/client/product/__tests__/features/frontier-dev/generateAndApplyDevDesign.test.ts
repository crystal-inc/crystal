import { afterEach, describe, expect, it, vi } from 'vitest'
import { createNode } from '@repo/engine/nodes'
import { createNativeSceneResourceBundle } from '@repo/engine/serialization'
import type { GenerateDevDesignResult } from '@repo/api-contracts'
import { WorkspaceTesting } from '@repo/workspace/testing'
import { useActivePageStore } from '@/features/editor/core/stores/activePage'
import { generateAndApplyDevDesign } from '@/features/frontier-dev/generateAndApplyDevDesign'

const appearance = {
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal' as const,
}

function response(): GenerateDevDesignResult {
  return {
    schemaVersion: 1,
    candidateId: 'dev-smoke',
    rootIds: ['dev:smoke:root'],
    operations: [
      {
        kind: 'insertNode',
        node: {
          id: 'dev:smoke:root',
          type: 'frame',
          name: 'Generated design',
          parentId: null,
          components: {
            transform: { x: 10, y: 0, width: 240, height: 160, rotation: 0 },
            appearance: { ...appearance },
            children: {
              clipContent: false,
              layout: {
                mode: 'horizontal',
                primaryAxisAlign: 'min',
                crossAxisAlign: 'min',
                paddingTop: 16,
                paddingRight: 16,
                paddingBottom: 16,
                paddingLeft: 16,
                gap: 8,
                itemReverseZIndex: false,
                widthSizing: 'fixed',
                heightSizing: 'fixed',
              },
            },
          },
        },
      },
      {
        kind: 'insertNode',
        node: {
          id: 'dev:smoke:child',
          type: 'rect',
          name: 'Generated child',
          parentId: 'dev:smoke:root',
          components: {
            transform: { x: 16, y: 16, width: 80, height: 40, rotation: 0 },
            appearance: { ...appearance },
          },
        },
      },
      {
        kind: 'updateComponent',
        nodeId: 'dev:smoke:root',
        patch: {
          component: 'transform',
          value: { x: 50, y: 0, width: 240, height: 160, rotation: 0 },
        },
      },
    ],
    // The NATIVE SCENE SNAPSHOT version is 3; the resource bundle's is 1. Passing 1 here made
    // `createCandidateImmutableResourceContext` reject the snapshot, which is the same defect the
    // server's own EMPTY_SNAPSHOT carried until it was fixed.
    snapshot: { schemaVersion: 3, nodes: [], rootIds: [] },
    resources: createNativeSceneResourceBundle({
      schemaVersion: 1,
      fonts: [
        {
          id: 'frontier-dev-inter-400-normal',
          family: 'Inter',
          weight: 400,
          style: 'normal',
          bytes: [70, 48, 4, 0],
        },
      ],
      images: [],
      variableSets: [],
      variableModes: [],
      variableCollections: [],
      activeVariableModes: [],
    }),
  }
}

afterEach(() => {
  useActivePageStore.getState().setActivePageId(null)
})

describe('generateAndApplyDevDesign', () => {
  it('places one generated batch beside existing content and undoes it atomically', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `frontier-dev-${crypto.randomUUID()}`,
    })
    const page = doc.getPages()[0]!
    page.sceneGraph.addNode({
      ...createNode('frame', {
        transform: { x: 20, y: 0, width: 200, height: 100 },
      }),
      id: 'existing-root',
    })
    doc.undo.clear()
    useActivePageStore.getState().setActivePageId(page.id)
    const generate = vi.fn(async () => response())
    const select = vi.fn()
    const focus = vi.fn()

    try {
      await expect(
        generateAndApplyDevDesign(doc, 'Design a notes app landing page', {
          generate,
          select,
          focus,
        }),
      ).resolves.toEqual(['dev:smoke:root'])

      expect(generate).toHaveBeenCalledWith({
        prompt: 'Design a notes app landing page',
      })
      expect(page.sceneGraph.getNode('dev:smoke:root')?.components.transform.x)
        .toBe(300)
      expect(page.sceneGraph.getNode('dev:smoke:child')).toBeDefined()
      // `getFont` returns the whole face record, not raw bytes — the workspace font registry keeps
      // the (family, weight, italic) tuple so an isolated renderer can match cloned bytes to a run.
      expect(doc.getFont('frontier-dev-inter-400-normal')?.bytes).toEqual(
        new Uint8Array([70, 48, 4, 0]),
      )
      expect(doc.undo.undoStackLength).toBe(1)
      expect(doc.undo.peekUndoLabel()).toBe('Apply candidate')
      expect(select).toHaveBeenCalledWith(['dev:smoke:root'])
      expect(focus).toHaveBeenCalledWith(['dev:smoke:root'])

      await doc.undo.undoAsync()

      expect(page.sceneGraph.getNode('dev:smoke:root')).toBeUndefined()
      expect(page.sceneGraph.getNode('dev:smoke:child')).toBeUndefined()
      expect(page.sceneGraph.getNode('existing-root')).toBeDefined()
    } finally {
      await doc.destroy()
    }
  })
})
