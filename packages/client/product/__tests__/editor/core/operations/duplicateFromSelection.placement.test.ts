import { afterEach, describe, expect, it } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { nodeSceneTargets, type SceneGraph } from '@repo/engine/scene';
import { PLACE_RIGHT_GAP } from '@repo/engine/geometry';
import type { WorkspaceDoc } from '@repo/workspace';
import { openEditorDoc } from '../../../_editorDoc';
import { duplicateFromSelection } from '@/features/editor/core/operations/interactive/duplicateFromSelection';
import { rememberDuplicate } from '@/features/editor/core/operations/duplicateRepeat';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) fn();
  useSelectionStore.getState().setSelection([]);
});

function node(
  type: 'frame' | 'rect',
  id: string,
  x: number,
  y: number,
  width = 100,
  height = 80,
): BaseNode {
  return {
    ...createNode(type, { transform: { x, y, width, height, rotation: 0 } }),
    id,
  };
}

async function editor(seed: (graph: SceneGraph) => void) {
  const opened = await openEditorDoc('dup-place');
  cleanups.push(opened.cleanup);
  await opened.doc.atomic('seed', () => seed(opened.graph));
  opened.doc.undo.stopCapturing();
  return opened;
}

function select(...ids: string[]) {
  useSelectionStore.getState().setSelection(nodeSceneTargets(ids));
}

function selected(): string[] {
  return [...sceneSelectionNodeIds(useSelectionStore.getState().selection)];
}

/** Cmd+D, answering the one copy it made and selected. */
async function duplicate(doc: WorkspaceDoc): Promise<string[]> {
  const before = doc.undo.undoStackLength;
  await duplicateFromSelection();
  expect(doc.undo.undoStackLength).toBe(before + 1);
  doc.undo.stopCapturing();
  return selected();
}

const at = (graph: SceneGraph, id: string) => {
  const { x, y } = graph.getNode(id)!.components.transform;
  return { x, y };
};

async function move(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  id: string,
  dx: number,
  dy: number,
) {
  await doc.atomic('Move', () => {
    const { x, y } = graph.getNode(id)!.components.transform;
    graph.updateComponent(id, 'transform', { x: x + dx, y: y + dy });
  });
  doc.undo.stopCapturing();
}

describe('Cmd+D placement', () => {
  it('puts a top-level frame copy to its right, a gap away', async () => {
    const { doc, graph } = await editor((g) =>
      g.addNode(node('frame', 'screen', 0, 40)),
    );
    select('screen');

    const [copy] = await duplicate(doc);

    expect(copy).not.toBe('screen');
    expect(at(graph, copy!)).toEqual({ x: 100 + PLACE_RIGHT_GAP, y: 40 });
    expect(at(graph, 'screen')).toEqual({ x: 0, y: 40 });
  });

  it('moves several top-level frames as one block, past whatever already sits there', async () => {
    const { doc, graph } = await editor((g) => {
      g.addNode(node('frame', 'a', 0, 0));
      g.addNode(node('frame', 'b', 150, 0));
      // Occupies the first free spot right of the pair.
      g.addNode(node('frame', 'busy', 300, 20, 100, 40));
    });
    select('a', 'b');

    const copies = await duplicate(doc);

    const shift = 400 + PLACE_RIGHT_GAP;
    expect(copies.map((id) => at(graph, id))).toEqual([
      { x: shift, y: 0 },
      { x: 150 + shift, y: 0 },
    ]);
  });

  it('keeps a layer inside a frame where it is, one step above its original', async () => {
    const { doc, graph } = await editor((g) => {
      g.addNode(node('frame', 'screen', 0, 0, 400, 400));
      g.addNode(node('rect', 'card', 20, 30), 'screen');
    });
    select('card');

    const [copy] = await duplicate(doc);

    expect(at(graph, copy!)).toEqual({ x: 20, y: 30 });
    expect(graph.getChildIds('screen')).toEqual(['card', copy]);
  });
});

describe('Cmd+D repeats the last duplicate-and-move', () => {
  it('repeats the offset the copy was moved by, and keeps repeating it', async () => {
    const { doc, graph } = await editor((g) => {
      g.addNode(node('frame', 'screen', 0, 0, 800, 400));
      g.addNode(node('rect', 'card', 20, 30), 'screen');
    });
    select('card');

    const [first] = await duplicate(doc);
    await move(doc, graph, first!, 120, 10);
    const [second] = await duplicate(doc);
    expect(at(graph, second!)).toEqual({ x: 260, y: 50 });
    const [third] = await duplicate(doc);
    expect(at(graph, third!)).toEqual({ x: 380, y: 60 });
  });

  it('repeats the offset of an Alt-drag duplicate', async () => {
    const { doc, graph } = await editor((g) => {
      g.addNode(node('frame', 'screen', 0, 0, 800, 400));
      g.addNode(node('rect', 'card', 20, 30), 'screen');
      g.addNode(node('rect', 'dragged', 20, 130), 'screen');
    });
    // What the canvas reports once an Alt-drag lands its copy.
    rememberDuplicate(graph, [{ sourceId: 'card', copyId: 'dragged' }]);
    select('dragged');

    const [next] = await duplicate(doc);

    expect(at(graph, next!)).toEqual({ x: 20, y: 230 });
  });

  it('forgets the offset once something unrelated is duplicated', async () => {
    const { doc, graph } = await editor((g) => {
      g.addNode(node('frame', 'screen', 0, 0, 800, 400));
      g.addNode(node('rect', 'card', 20, 30), 'screen');
      g.addNode(node('rect', 'other', 300, 30), 'screen');
    });
    select('card');
    const [first] = await duplicate(doc);
    await move(doc, graph, first!, 120, 0);

    select('other');
    const [copy] = await duplicate(doc);
    expect(at(graph, copy!)).toEqual({ x: 300, y: 30 });

    select(first!);
    const [again] = await duplicate(doc);
    expect(at(graph, again!)).toEqual(at(graph, first!));
  });
});
