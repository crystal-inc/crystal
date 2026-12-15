import { afterEach, describe, expect, it } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { nodeSceneTargets, type SceneGraph } from '@repo/engine/scene';
import {
  flipTransform,
  getNodeRotatedVisualBounds,
  PLACE_RIGHT_GAP,
} from '@repo/engine/geometry';
import type { WorkspaceDoc } from '@repo/workspace';
import { openEditorDoc } from '../../../_editorDoc';
import { duplicateFromSelection } from '@/features/editor/core/operations/interactive/duplicateFromSelection';
import {
  rememberDuplicate,
  repeatDuplicatePlacement,
} from '@/features/editor/core/operations/duplicateRepeat';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) fn();
  useSelectionStore.getState().setSelection([]);
});

function node(
  type: 'frame' | 'rect' | 'section',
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
  it('continues the last rotation and translation on every duplicate, with one undo per copy', async () => {
    const { doc, graph } = await editor((g) =>
      g.addNode(node('rect', 'tile', 20, 30)),
    );
    select('tile');
    const [first] = await duplicate(doc);
    await doc.atomic('Rotate and move', () => {
      graph.updateComponent(first!, 'transform', { x: 45, rotation: 15 });
    });
    doc.undo.stopCapturing();
    const [second] = await duplicate(doc);
    const [third] = await duplicate(doc);
    expect(graph.getNode(second!)!.components.transform).toMatchObject({
      x: 70,
      y: 30,
      rotation: 30,
    });
    expect(graph.getNode(third!)!.components.transform).toMatchObject({
      x: 95,
      y: 30,
      rotation: 45,
    });
    doc.undo.undo();
    expect(graph.getNode(third!)).toBeUndefined();
    expect(graph.getNode(second!)!.components.transform.rotation).toBe(30);
  });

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

  it('forgets the offset once something unrelated is selected', async () => {
    const { graph } = await editor((g) => {
      g.addNode(node('frame', 'screen', 0, 0, 800, 400));
      g.addNode(node('rect', 'card', 20, 30), 'screen');
      g.addNode(node('rect', 'copy', 140, 30), 'screen');
      g.addNode(node('rect', 'other', 300, 30), 'screen');
    });
    rememberDuplicate(graph, [{ sourceId: 'card', copyId: 'copy' }]);

    expect(repeatDuplicatePlacement(graph, new Set(['other']))).toBeNull();
    // Back on the copy, the record is gone: nothing to repeat.
    expect(repeatDuplicatePlacement(graph, new Set(['copy']))).toBeNull();
  });
});

describe('Cmd+D repeats beside, clear of what is there', () => {
  it('steps a repeated top-level copy past a frame it would land on', async () => {
    const { doc, graph } = await editor((g) => {
      g.addNode(node('frame', 'a', 0, 0));
      g.addNode(node('frame', 'c', 400, 0));
    });
    select('a');

    const [first] = await duplicate(doc);
    expect(at(graph, first!)).toEqual({ x: 200, y: 0 });
    const [second] = await duplicate(doc);

    // Beside the first copy is where `c` stands: the copy goes past it.
    expect(at(graph, second!)).toEqual({ x: 600, y: 0 });
  });

  it('repeats a moved copy by its move, still clear of what is there', async () => {
    const { doc, graph } = await editor((g) => {
      g.addNode(node('frame', 'a', 0, 0));
      g.addNode(node('frame', 'c', 600, 0));
    });
    select('a');

    const [first] = await duplicate(doc);
    await move(doc, graph, first!, 100, 0);
    expect(at(graph, first!)).toEqual({ x: 300, y: 0 });
    const [second] = await duplicate(doc);

    // 300 on would be 600, where `c` stands.
    expect(at(graph, second!)).toEqual({ x: 800, y: 0 });
  });

  it('keeps the offset it was made with when someone moves the original', async () => {
    const { doc, graph } = await editor((g) => {
      g.addNode(node('frame', 'screen', 0, 0, 800, 400));
      g.addNode(node('rect', 'card', 20, 30), 'screen');
    });
    select('card');
    const [first] = await duplicate(doc);
    await move(doc, graph, first!, 120, 0);
    const [second] = await duplicate(doc);
    expect(at(graph, second!)).toEqual({ x: 260, y: 30 });

    // Someone moves the original of the copy now selected.
    await move(doc, graph, first!, 0, 200);
    const [third] = await duplicate(doc);
    expect(at(graph, third!)).toEqual({ x: 380, y: 30 });
  });
});

describe('Cmd+D placement by drawn box', () => {
  it('puts a rotated frame copy right of what the frame covers', async () => {
    const { doc, graph } = await editor((g) =>
      g.addNode({
        ...createNode('frame', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 45 },
        }),
        id: 'tilted',
      }),
    );
    select('tilted');

    const [copy] = await duplicate(doc);

    const drawn = getNodeRotatedVisualBounds(graph, 'tilted');
    const copied = getNodeRotatedVisualBounds(graph, copy!);
    expect(copied.x).toBeCloseTo(drawn.x + drawn.width + PLACE_RIGHT_GAP, 0);
    expect(copied.y).toBeCloseTo(drawn.y, 0);
  });
});

describe('Cmd+D repeats a turn, clear of what is there', () => {
  async function turn(
    doc: WorkspaceDoc,
    graph: SceneGraph,
    id: string,
    rotation: number,
  ) {
    await doc.atomic('Rotate', () => {
      graph.updateComponent(id, 'transform', { rotation });
    });
    doc.undo.stopCapturing();
  }

  it('turns the copy of a copy that was only turned, beside it and past a frame its turned box would land on', async () => {
    const { doc, graph } = await editor((g) => {
      g.addNode(node('frame', 'bar', 0, 0, 200, 20));
      // Clear of where the copy would land unturned, not of the turned copy.
      g.addNode(node('frame', 'post', 600, 0, 80, 20));
    });
    select('bar');
    const [first] = await duplicate(doc);
    expect(at(graph, first!)).toEqual({ x: 300, y: 0 });
    await turn(doc, graph, first!, 90);

    const [second] = await duplicate(doc);

    expect(
      Math.abs(graph.getNode(second!)!.components.transform.rotation),
    ).toBe(180);
    const drawn = getNodeRotatedVisualBounds(graph, second!);
    expect(drawn.x).toBeCloseTo(600 + 80 + PLACE_RIGHT_GAP, 6);
    expect(at(graph, second!)).toEqual({ x: 780, y: 0 });
  });

  it('does not take a flip of the copy for a turn', async () => {
    const { doc, graph } = await editor((g) => {
      const tile = node('rect', 'tile', 20, 30);
      tile.components.transform.rotation = 30;
      g.addNode(tile);
    });
    select('tile');
    let [latest] = await duplicate(doc);
    for (const axis of ['horizontal', 'vertical'] as const) {
      const id = latest!;
      await doc.atomic('Flip', () => {
        const { transform } = graph.getNode(id)!.components;
        graph.updateComponent(
          id,
          'transform',
          flipTransform(
            {
              flipHorizontal: transform.flipHorizontal ?? false,
              rotation: transform.rotation,
            },
            axis,
          ),
        );
      });
      doc.undo.stopCapturing();
      const flipped = graph.getNode(id)!.components.transform;

      [latest] = await duplicate(doc);

      const copy = graph.getNode(latest!)!.components.transform;
      expect(copy.rotation).toBe(flipped.rotation);
      expect(copy.flipHorizontal ?? false).toBe(
        flipped.flipHorizontal ?? false,
      );
    }
  });

  it('steps a moved and turned repeat past a frame by its turned box', async () => {
    const { doc, graph } = await editor((g) => {
      g.addNode(node('frame', 'bar', 0, 0, 200, 20));
      g.addNode(node('frame', 'post', 950, 0, 40, 20));
    });
    select('bar');
    const [first] = await duplicate(doc);
    await move(doc, graph, first!, 100, 0);
    await turn(doc, graph, first!, 90);

    const [second] = await duplicate(doc);

    // 400 on, turned flat again, the copy would cover 800 to 1000: past `post`.
    expect(at(graph, second!)).toEqual({ x: 990 + PLACE_RIGHT_GAP, y: 0 });
    expect(
      Math.abs(graph.getNode(second!)!.components.transform.rotation),
    ).toBe(180);
  });
});

describe('Cmd+D in a section', () => {
  it('puts a frame copy beside it among the section’s frames, growing the section to hold it', async () => {
    const { doc, graph } = await editor((g) => {
      g.addNode({
        ...createNode('section', {
          transform: { x: 0, y: 0, width: 500, height: 300, rotation: 0 },
        }),
        id: 'section',
      });
      g.addNode(node('frame', 'a', 40, 40), 'section');
      g.addNode(node('frame', 'b', 240, 40), 'section');
    });
    select('a');

    const [copy] = await duplicate(doc);

    expect(graph.getNode(copy!)!.parentId).toBe('section');
    // Right of `a` is `b`: the copy goes past it.
    expect(at(graph, copy!)).toEqual({ x: 440, y: 40 });
    // The section keeps the 160 it had right of its frames.
    const { width, height } = graph.getNode('section')!.components.transform;
    expect(width).toBe(440 + 100 + 160);
    expect(height).toBe(300);
  });
});

describe('Cmd+D, the rest of the selection', () => {
  it('copies a frame and a shape at the page root in place together', async () => {
    const { doc, graph } = await editor((g) => {
      g.addNode(node('frame', 'screen', 0, 0));
      g.addNode(node('rect', 'shape', 300, 0));
    });
    select('screen', 'shape');

    const copies = await duplicate(doc);

    expect(copies.map((id) => at(graph, id))).toEqual([
      { x: 0, y: 0 },
      { x: 300, y: 0 },
    ]);
  });

  it('repeats the last offset when a copy is selected with a layer inside it', async () => {
    const { graph } = await editor((g) => {
      g.addNode(node('frame', 'screen', 0, 0, 800, 400));
      g.addNode(node('frame', 'card', 20, 30), 'screen');
      g.addNode(node('frame', 'copy', 140, 30), 'screen');
      g.addNode(node('rect', 'dot', 5, 5, 10, 10), 'copy');
    });
    rememberDuplicate(graph, [{ sourceId: 'card', copyId: 'copy' }]);

    // `dot` is duplicated with `copy`: the selection is still the copy.
    expect(repeatDuplicatePlacement(graph, new Set(['copy', 'dot']))).toEqual({
      repeat: { x: 120, y: 0 },
    });
  });
});
