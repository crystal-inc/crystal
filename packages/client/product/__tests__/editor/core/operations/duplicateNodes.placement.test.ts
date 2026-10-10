import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { SceneGraph } from '@repo/engine/scene';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { duplicateNodes } from '@/features/editor/core/operations/duplicateNodes';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

/**
 * ⌘D places each copy DIRECTLY AFTER its original — next in an auto layout
 * flow (right of it horizontally), one step above it in z-order elsewhere —
 * never at the end of the parent. One undo entry; the copies are selected.
 */

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

async function setup(): Promise<{ doc: WorkspaceDoc; graph: SceneGraph }> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `ws-${Math.random().toString(36).slice(2)}`,
  });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const detachScene = attachSceneGraph(page.sceneGraph);
  cleanups.push(() => {
    detachScene();
    setCurrentDoc(null);
    void doc.destroy();
  });
  return { doc, graph: page.sceneGraph };
}

function rectAt(id: string, x: number, y: number): BaseNode {
  return {
    ...createNode('rect', {
      transform: { x, y, width: 10, height: 10, rotation: 0 },
    }),
    id,
  };
}

async function seedParent(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  autoLayout: boolean,
): Promise<void> {
  await doc.atomic('seed', () => {
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 50, rotation: 0 },
      }),
      id: 'parent',
    });
    if (autoLayout) {
      graph.updateComponent('parent', 'children', {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          distribution: { mode: 'packed', gap: 10 },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      });
    }
    graph.addNode(rectAt('c1', 0, 0), 'parent');
    graph.addNode(rectAt('c2', 20, 0), 'parent');
    graph.addNode(rectAt('c3', 40, 0), 'parent');
  });
  doc.undo.stopCapturing();
}

function selectedIds(): string[] {
  return [...sceneSelectionNodeIds(useSelectionStore.getState().selection)];
}

describe('duplicateNodes placement (⌘D)', () => {
  it.each([
    ['first', 'c1', ['c1', 'COPY', 'c2', 'c3']],
    ['middle', 'c2', ['c1', 'c2', 'COPY', 'c3']],
    ['last', 'c3', ['c1', 'c2', 'c3', 'COPY']],
  ])(
    'puts the copy of the %s auto layout child right after it in the flow',
    async (_label, sourceId, expected) => {
      const { doc, graph } = await setup();
      await seedParent(doc, graph, true);
      const baseline = doc.undo.undoStackLength;

      const res = await duplicateNodes({ nodeIds: [sourceId] });

      expect(res.ok).toBe(true);
      const copyId = res.data!.rootIds[0]!;
      expect(graph.getChildIds('parent')).toEqual(
        expected.map((id) => (id === 'COPY' ? copyId : id)),
      );
      expect(selectedIds()).toEqual([copyId]);
      expect(doc.undo.undoStackLength).toBe(baseline + 1);
    },
  );

  it('lays the copy out to the right of its original in a horizontal flow', async () => {
    const { doc, graph } = await setup();
    await seedParent(doc, graph, true);

    const res = await duplicateNodes({ nodeIds: ['c1'] });

    const copyId = res.data!.rootIds[0]!;
    // c1 at 0, its copy next at 0 + 10 + gap 10, then c2 and c3 shifted along.
    expect(graph.getNode(copyId)?.components.transform.x).toBe(20);
    expect(graph.getNode('c2')?.components.transform.x).toBe(40);
    expect(graph.getNode('c3')?.components.transform.x).toBe(60);
  });

  it('places each copy of a multi-selection right after its own original, whatever the selection order', async () => {
    const { doc, graph } = await setup();
    await seedParent(doc, graph, true);
    const baseline = doc.undo.undoStackLength;

    const res = await duplicateNodes({ nodeIds: ['c3', 'c1'] });

    expect(res.ok).toBe(true);
    const [copyOf3, copyOf1] = res.data!.rootIds;
    expect(graph.getChildIds('parent')).toEqual([
      'c1',
      copyOf1,
      'c2',
      'c3',
      copyOf3,
    ]);
    expect(selectedIds()).toEqual([copyOf3, copyOf1]);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    doc.undo.undo();
    expect(graph.getChildIds('parent')).toEqual(['c1', 'c2', 'c3']);
  });

  it('in an ordinary frame, places the copy directly above its original at the same position', async () => {
    const { doc, graph } = await setup();
    await seedParent(doc, graph, false);
    const baseline = doc.undo.undoStackLength;

    const res = await duplicateNodes({ nodeIds: ['c2'] });

    const copyId = res.data!.rootIds[0]!;
    expect(graph.getChildIds('parent')).toEqual(['c1', 'c2', copyId, 'c3']);
    expect(graph.getNode(copyId)?.components.transform).toMatchObject({
      x: 20,
      y: 0,
    });
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('places a root-level copy right after its original on the page', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('seed', () => {
      graph.addNode(rectAt('a', 0, 0));
      graph.addNode(rectAt('b', 50, 0));
    });

    const res = await duplicateNodes({ nodeIds: ['a'] });

    const copyId = res.data!.rootIds[0]!;
    expect(graph.getChildIds(null)).toEqual(['a', copyId, 'b']);
  });
});
