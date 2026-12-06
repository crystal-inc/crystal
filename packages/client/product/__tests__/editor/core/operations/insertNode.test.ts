import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';

import { insertNode } from '@/features/editor/core/operations/insertNode';
import { insertNodeAtPoint } from '@/features/editor/core/operations/insertNodeAtPoint';

const COMPLETE_TRANSFORM = { x: 0, y: 0, width: 100, height: 80, rotation: 0 };
const POINT = { worldX: 20, worldY: 30 };

async function openScene() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `test-${crypto.randomUUID()}`,
  });
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  useSceneStore.setState({ graph });
  return { doc, graph };
}

describe('insertNodeAtPoint', () => {
  it('uses the world point for parent selection and writes parent-local geometry without losing authored properties', async () => {
    const { graph } = await openScene();
    const root = await insertNodeAtPoint({
      worldX: 200,
      worldY: 150,
      node: {
        type: 'rect',
        name: '',
        components: { transform: { width: 100, height: 80, rotation: 0 } },
      },
    });

    expect(root.ok).toBe(true);
    const rootId = root.data!.nodeId;
    expect(graph.getParent(rootId)).toBeNull();
    expect(graph.getNode(rootId)).toMatchObject({
      name: '',
      components: { transform: { x: 200, y: 150 } },
    });

    const frame = createNode('frame', {
      transform: { x: 950, y: 950, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(frame);
    const child = await insertNodeAtPoint({
      worldX: 999,
      worldY: 981,
      node: {
        type: 'rect',
        name: 'MyRect',
        components: {
          transform: {
            ...COMPLETE_TRANSFORM,
            width: 40,
            height: 30,
            rotation: 25,
            flipHorizontal: true,
          },
        },
      },
    });

    expect(child.ok).toBe(true);
    const childId = child.data!.nodeId;
    expect(graph.getParent(childId)?.id).toBe(frame.id);
    expect(graph.getNode(childId)).toMatchObject({
      name: 'MyRect',
      type: 'rect',
      components: {
        transform: {
          x: 49,
          y: 31,
          width: 40,
          height: 30,
          rotation: 25,
          flipHorizontal: true,
        },
      },
    });
  });

  it('rejects invalid world coordinates before mutating the document or recording undo', async () => {
    const { doc, graph } = await openScene();
    const undoBefore = doc.undo.undoStackLength;
    const validInput = {
      ...POINT,
      node: { type: 'rect', components: { transform: COMPLETE_TRANSFORM } },
    };
    const inputs = [
      { ...validInput, worldX: Number.NaN },
      { ...validInput, worldY: false },
      new Proxy(validInput, {
        getOwnPropertyDescriptor: () => {
          throw new Error('cannot inspect point');
        },
      }),
      new Proxy(validInput, {
        get: () => {
          throw new Error('cannot read point');
        },
      }),
    ];

    for (const input of inputs) {
      await expect(insertNodeAtPoint(input as never)).resolves.toEqual({
        ok: false,
        error: {
          code: 'invalid-node-geometry',
          message: expect.any(String),
        },
      });
      expect(graph.getAllNodes().size).toBe(0);
      expect(doc.undo.undoStackLength).toBe(undoBefore);
    }
  });
});

it('both insertion entry points reject invalid node geometry without partially writing the document', async () => {
  const { doc, graph } = await openScene();
  const undoBefore = doc.undo.undoStackLength;
  const makeNodes = [
    () => ({ type: 'rect', components: {} }),
    () => ({
      type: 'rect',
      components: {
        transform: { ...COMPLETE_TRANSFORM, width: Number.POSITIVE_INFINITY },
      },
    }),
    () => ({
      type: 'rect',
      components: {
        transform: {
          ...COMPLETE_TRANSFORM,
          get width(): number {
            throw new Error('cannot read width');
          },
        },
      },
    }),
    () => ({
      type: 'rect',
      components: {
        get transform(): never {
          throw new Error('cannot read components.transform');
        },
      },
    }),
  ];
  for (const makeNode of makeNodes) {
    await expect(
      insertNodeAtPoint({ ...POINT, node: makeNode() } as never),
    ).resolves.toEqual({
      ok: false,
      error: { code: 'invalid-node-geometry', message: expect.any(String) },
    });
    expect(graph.getAllNodes().size).toBe(0);
    expect(doc.undo.undoStackLength).toBe(undoBefore);
    await expect(
      insertNode({ parentId: null, node: makeNode() } as never),
    ).resolves.toEqual({
      ok: false,
      error: { code: 'invalid-node-geometry', message: expect.any(String) },
    });
    expect(graph.getAllNodes().size).toBe(0);
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  }

  const partialGeometry = {
    parentId: null,
    node: {
      type: 'rect',
      components: { transform: { width: 100, height: 80, rotation: 0 } },
    },
  };
  await expect(insertNode(partialGeometry as never)).resolves.toEqual({
    ok: false,
    error: { code: 'invalid-node-geometry', message: expect.any(String) },
  });
  expect(graph.getAllNodes().size).toBe(0);
  expect(doc.undo.undoStackLength).toBe(undoBefore);
});
