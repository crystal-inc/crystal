import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createNode,
  createInstanceNode,
  type BaseNode,
} from '@repo/engine/nodes';
import { SceneGraph } from '@repo/engine/scene';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  captureInternalClipboard,
  getInternalClipboard,
  pasteInternalClipboard,
} from '../../src/shortcuts/actions';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import type { PasteContext } from '../../src/interactions/helpers/pastePlacement';

/**
 * Where Cmd+V puts a canvas copy, relative to the selection at paste time
 * (INTO a selected container, directly AFTER a selected layer, or back where
 * the source sat) and that one paste is one undoable transaction.
 */

const ORIGIN = { kind: 'test-paste' };

function setup() {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(ydoc, yNodes, ORIGIN);
  const undo = new Y.UndoManager(yNodes, {
    trackedOrigins: new Set([ORIGIN]),
    captureTimeout: 0,
  });
  const context = {
    state: {
      getGraph: () => graph,
      addNode: (node: BaseNode, parentId?: string | null, index?: number) =>
        graph.addNode(node, parentId ?? undefined, index),
    },
  } as unknown as SharedEngineContext;
  /** One paste as the ClipboardHandler commits it: one write transaction. */
  const paste = (ctx: PasteContext = { selectedIds: [] }): string[] => {
    let ids: string[] = [];
    graph.batchUpdate(() => {
      ids = pasteInternalClipboard(context, getInternalClipboard(), ctx);
    });
    undo.stopCapturing();
    return ids;
  };
  return { graph, undo, paste };
}

function rect(id: string, x: number, y: number, w = 10, h = 10): BaseNode {
  return {
    ...createNode('rect', {
      transform: { x, y, width: w, height: h, rotation: 0 },
    }),
    id,
  };
}

function frame(
  id: string,
  width: number,
  height: number,
  autoLayout = false,
): BaseNode {
  const node = createNode('frame', {
    transform: { x: 500, y: 500, width, height, rotation: 0 },
  });
  return {
    ...node,
    id,
    components: {
      ...node.components,
      children: {
        clipContent: false,
        ...(autoLayout
          ? {
              flexLayout: {
                ...DEFAULT_FLEX_LAYOUT,
                direction: 'horizontal' as const,
                sizing: {
                  horizontal: 'fixed' as const,
                  vertical: 'fixed' as const,
                },
                distribution: { mode: 'packed' as const, gap: 10 },
                padding: { top: 0, right: 0, bottom: 0, left: 0 },
              },
            }
          : {}),
      },
    },
  };
}

describe('pasteInternalClipboard placement', () => {
  it('preserves sibling stacking order when copied nodes were selected in reverse', () => {
    const { graph, paste } = setup();
    graph.addNode(rect('a', 0, 0, 100));
    graph.addNode(rect('b', 150, 0, 60));
    captureInternalClipboard(graph, ['b', 'a']);
    const copies = new Set(paste({ selectedIds: ['b', 'a'] }));
    expect(
      graph
        .getChildIds(null)
        .filter((id) => copies.has(id))
        .map((id) => graph.getNode(id)!.components.transform.width),
    ).toEqual([100, 60]);
  });

  it.each([[['front', 'back', 'inner']], [['inner', 'front', 'back']]])(
    'keeps layers copied from several parents stacked as they lay: %j',
    (picked) => {
      const { graph, paste } = setup();
      graph.addNode(rect('back', 0, 0, 100));
      graph.addNode(frame('holder', 200, 200));
      graph.addNode(rect('inner', 0, 0, 80), 'holder');
      graph.addNode(rect('front', 0, 0, 60));
      graph.addNode(frame('target', 2000, 2000));
      captureInternalClipboard(graph, picked);
      paste({ selectedIds: ['target'] });
      expect(
        graph
          .getChildIds('target')
          .map((id) => graph.getNode(id)!.components.transform.width),
      ).toEqual([100, 80, 60]);
    },
  );

  it('pastes into a selected auto layout frame as the last item of its flow', () => {
    const { graph, undo, paste } = setup();
    graph.addNode(rect('src', 0, 0));
    graph.addNode(frame('al', 200, 50, true));
    graph.addNode(rect('c1', 0, 0), 'al');
    graph.addNode(rect('c2', 20, 0), 'al');
    undo.clear();
    captureInternalClipboard(graph, ['src']);

    const [copy] = paste({ selectedIds: ['al'] });

    expect(graph.getChildIds('al')).toEqual(['c1', 'c2', copy]);
    expect(undo.undoStack).toHaveLength(1);
    undo.undo();
    expect(graph.getChildIds('al')).toEqual(['c1', 'c2']);
    expect(graph.getNode(copy!)).toBeUndefined();
  });

  it('pastes into a selected ordinary frame at the source’s relative position when it fits', () => {
    const { graph, paste } = setup();
    graph.addNode(rect('src', 30, 40));
    graph.addNode(frame('f', 200, 200));
    captureInternalClipboard(graph, ['src']);

    const [copy] = paste({ selectedIds: ['f'] });

    expect(graph.getNode(copy!)).toMatchObject({ parentId: 'f' });
    expect(graph.getNode(copy!)?.components.transform).toMatchObject({
      x: 30,
      y: 40,
    });
  });

  it('centres a paste in a selected ordinary frame it would overhang', () => {
    const { graph, paste } = setup();
    graph.addNode(rect('src', 900, 900, 40, 20));
    graph.addNode(frame('f', 200, 100));
    captureInternalClipboard(graph, ['src']);

    const [copy] = paste({ selectedIds: ['f'] });

    expect(graph.getNode(copy!)?.components.transform).toMatchObject({
      x: 80,
      y: 40,
    });
  });

  it('pastes a copied frame with that same frame selected BESIDE it, not into itself', () => {
    const { graph, paste } = setup();
    graph.addNode(frame('f', 200, 100));
    graph.addNode(rect('after', 0, 0));
    captureInternalClipboard(graph, ['f']);

    const [copy] = paste({ selectedIds: ['f'] });

    expect(graph.getChildIds(null)).toEqual(['f', copy, 'after']);
    expect(graph.getChildIds('f')).toEqual([]);
  });

  it.each([
    ['first', 'c1', ['c1', 'COPY', 'c2', 'c3']],
    ['middle', 'c2', ['c1', 'c2', 'COPY', 'c3']],
    ['last', 'c3', ['c1', 'c2', 'c3', 'COPY']],
  ])(
    'with the %s auto layout child selected, pastes right after it in the flow',
    (_label, selectedId, expected) => {
      const { graph, undo, paste } = setup();
      graph.addNode(rect('src', 0, 0));
      graph.addNode(frame('al', 200, 50, true));
      graph.addNode(rect('c1', 0, 0), 'al');
      graph.addNode(rect('c2', 20, 0), 'al');
      graph.addNode(rect('c3', 40, 0), 'al');
      undo.clear();
      captureInternalClipboard(graph, ['src']);

      const [copy] = paste({ selectedIds: [selectedId] });

      expect(graph.getChildIds('al')).toEqual(
        expected.map((id) => (id === 'COPY' ? copy : id)),
      );
      expect(undo.undoStack).toHaveLength(1);
    },
  );

  it('keeps a multi-item paste in order right after the selected layer', () => {
    const { graph, paste } = setup();
    graph.addNode(rect('a', 0, 0));
    graph.addNode(rect('b', 20, 0));
    graph.addNode(frame('al', 200, 50, true));
    graph.addNode(rect('c1', 0, 0), 'al');
    graph.addNode(rect('c2', 20, 0), 'al');
    captureInternalClipboard(graph, ['a', 'b']);

    const [copyA, copyB] = paste({ selectedIds: ['c1'] });

    expect(graph.getChildIds('al')).toEqual(['c1', copyA, copyB, 'c2']);
  });

  it('pasted with its own source selected, lands directly above it at the same position', () => {
    const { graph, paste } = setup();
    graph.addNode(rect('a', 30, 40));
    graph.addNode(rect('b', 100, 0));
    captureInternalClipboard(graph, ['a']);

    const [copy] = paste({ selectedIds: ['a'] });

    expect(graph.getChildIds(null)).toEqual(['a', copy, 'b']);
    expect(graph.getNode(copy!)?.components.transform).toMatchObject({
      x: 30,
      y: 40,
    });
  });

  it('with nothing selected, pastes at the source’s own position in its own parent', () => {
    const { graph, undo, paste } = setup();
    graph.addNode(frame('f', 200, 200));
    graph.addNode(rect('src', 30, 40), 'f');
    graph.addNode(rect('other', 0, 0), 'f');
    undo.clear();
    captureInternalClipboard(graph, ['src']);

    const [copy] = paste();

    expect(graph.getChildIds('f')).toEqual(['src', 'other', copy]);
    expect(graph.getNode(copy!)?.components.transform).toMatchObject({
      x: 30,
      y: 40,
    });
    expect(undo.undoStack).toHaveLength(1);
  });

  it('preserves offsets when the copied selection would overhang a small frame', () => {
    const { graph, paste } = setup();
    graph.addNode(rect('a', 10, 10, 40, 20));
    graph.addNode(rect('b', 70, 10, 40, 20));
    graph.addNode(frame('target', 80, 60));
    captureInternalClipboard(graph, ['a', 'b']);
    const ids = paste({ selectedIds: ['target'] });
    expect(graph.getChildIds('target')).toEqual(ids);
    expect(
      ids.map((id) => graph.getNode(id)?.components.transform),
    ).toMatchObject([
      { x: -10, y: 20 },
      { x: 50, y: 20 },
    ]);
  });

  it.each([0, 5000])(
    'preserves relative positions if a selection at x=%i extends beyond the viewport',
    (x) => {
      const { graph, paste } = setup();
      graph.addNode(rect('a', x + 10, 10, 40, 20));
      graph.addNode(rect('b', x + 870, 10, 40, 20));
      captureInternalClipboard(graph, ['a', 'b']);
      const ids = paste({
        selectedIds: [],
        viewport: {
          bounds: { x: 0, y: 0, width: 800, height: 600 },
          center: { x: 400, y: 300 },
        },
      });
      const [a, b] = ids.map((id) => graph.getNode(id)!.components.transform);
      expect(b!.x - a!.x).toBe(860);
      expect(a!.x).toBe(x === 0 ? 10 : -50);
      expect(a!.y).toBe(x === 0 ? 10 : 290);
    },
  );

  it('pastes into the selected frame however far it is from the view, in one undo step', () => {
    const { graph, paste, undo } = setup();
    graph.addNode(rect('a', 10, 10, 40, 20));
    graph.addNode(rect('b', 70, 10, 40, 20));
    graph.addNode(frame('target', 300, 200));
    undo.clear();
    captureInternalClipboard(graph, ['a', 'b']);
    const ids = paste({
      selectedIds: ['target'],
      viewport: {
        bounds: { x: 12000, y: 0, width: 800, height: 600 },
        center: { x: 12400, y: 300 },
      },
    });
    expect(graph.getChildIds('target')).toEqual(ids);
    expect(
      ids.map((id) => graph.getNode(id)?.components.transform),
    ).toMatchObject([
      { x: 10, y: 10 },
      { x: 70, y: 10 },
    ]);
    expect(undo.undoStack).toHaveLength(1);
  });

  it('centres the copied group in the visible area of an oversized selected frame', () => {
    const { graph, paste } = setup();
    graph.addNode(rect('a', 10, 10, 40, 20));
    graph.addNode(rect('b', 70, 10, 40, 20));
    graph.addNode(frame('target', 4000, 3000));
    captureInternalClipboard(graph, ['a', 'b']);
    const ids = paste({
      selectedIds: ['target'],
      viewport: {
        bounds: { x: 2400, y: 1400, width: 800, height: 600 },
        center: { x: 2800, y: 1700 },
      },
    });
    expect(graph.getChildIds('target')).toEqual(ids);
    expect(
      ids.map((id) => graph.getNode(id)?.components.transform),
    ).toMatchObject([
      { x: 2250, y: 1190 },
      { x: 2310, y: 1190 },
    ]);
  });

  it('keeps a nearby offscreen frame as the destination', () => {
    const { graph, paste } = setup();
    graph.addNode(rect('a', 10, 10, 40, 20));
    graph.addNode(frame('target', 300, 200));
    captureInternalClipboard(graph, ['a']);
    const ids = paste({
      selectedIds: ['target'],
      viewport: {
        bounds: { x: 850, y: 0, width: 800, height: 600 },
        center: { x: 1250, y: 300 },
      },
    });
    expect(graph.getChildIds('target')).toEqual(ids);
  });

  it('with nothing selected, re-centres a paste whose position is off-screen', () => {
    const { graph, paste } = setup();
    graph.addNode(rect('src', 5000, 5000, 40, 20));
    captureInternalClipboard(graph, ['src']);

    const [copy] = paste({
      selectedIds: [],
      viewport: {
        bounds: { x: 0, y: 0, width: 800, height: 600 },
        center: { x: 400, y: 300 },
      },
    });

    expect(graph.getNode(copy!)?.components.transform).toMatchObject({
      x: 380,
      y: 290,
    });
  });

  it('falls back to beside a selected container that rejects the paste', () => {
    const { graph, paste } = setup();
    // A section may only live at the root or inside another section.
    graph.addNode({
      ...createNode('section', {
        transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
      }),
      id: 'sec',
    });
    graph.addNode(frame('f', 200, 200));
    graph.addNode(rect('after', 1000, 1000));
    captureInternalClipboard(graph, ['sec']);

    const [copy] = paste({ selectedIds: ['f'] });

    expect(graph.getNode(copy!)?.parentId).toBeNull();
    expect(graph.getChildIds(null)).toEqual(['sec', 'f', copy, 'after']);
  });

  it('a section pasted in place over its own source does not swallow it, but still absorbs what it lands over', () => {
    const { graph, paste } = setup();
    graph.addNode({
      ...createNode('section', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'sec',
    });
    graph.addNode(rect('under', 10, 10));
    captureInternalClipboard(graph, ['sec']);

    const [copy] = paste();

    expect(graph.getNode('sec')?.parentId).toBeNull();
    expect(graph.getNode('under')?.parentId).toBe(copy);
  });

  it('places the next root directly after a section that absorbed an earlier sibling', () => {
    const { graph, paste } = setup();
    graph.addNode(rect('under', 10, 10));
    graph.addNode({
      ...createNode('section', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'section',
    });
    graph.addNode(rect('second', 200, 0));
    graph.addNode(rect('anchor', 300, 0));
    graph.addNode(rect('next', 400, 0));
    captureInternalClipboard(graph, ['section', 'second']);
    const [first, second] = paste({ selectedIds: ['anchor'] });
    expect(graph.getNode('under')?.parentId).toBe(first);
    expect(graph.getChildIds(null)).toEqual([
      'section',
      'second',
      'anchor',
      first,
      second,
      'next',
    ]);
  });

  it('falls back to the source’s parent when the selected layer’s parent rejects the paste', () => {
    const { graph, paste } = setup();
    graph.addNode(rect('src', 0, 0));
    // An instance is read-only: nothing may be inserted beside its children.
    graph.addNode(frame('host', 300, 300));
    graph.addNode(
      createInstanceNode({
        transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        componentSetId: 'missing-set',
        variantId: 'missing-variant',
      }),
      'host',
    );
    const instanceId = graph.getChildIds('host')[0]!;
    graph.addNode(rect('inside', 0, 0), instanceId);
    captureInternalClipboard(graph, ['src']);

    const [copy] = paste({ selectedIds: ['inside'] });

    expect(graph.getNode(copy!)?.parentId).toBeNull();
    expect(graph.getChildIds(instanceId)).toEqual(['inside']);
  });
});
