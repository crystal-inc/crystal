import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexDirection,
} from '@repo/engine/layout';
import {
  nodeSceneTarget,
  nodeSceneTargets,
  type SceneGraph,
} from '@repo/engine/scene';
import { componentFieldTarget } from '@repo/engine/nodes';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';
import type { WorkspaceDoc } from '@repo/workspace';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { nudgeFromSelection } from '@/features/editor/core/operations/interactive/nudgeFromSelection';
import { NUDGE_LABEL } from '@/features/editor/core/operations/nudgeTargets';
import { reorderInFlow } from '@/features/editor/core/operations/reorderInFlow';
import { openEditorDoc } from '../../../../_editorDoc';

let doc: WorkspaceDoc;
let graph: SceneGraph;
let cleanup: () => void;

beforeEach(async () => {
  ({ doc, graph, cleanup } = await openEditorDoc('nudge'));
});

afterEach(() => {
  useSelectionStore.getState().setSelection([]);
  cleanup();
});

function select(...ids: string[]) {
  useSelectionStore.getState().setSelection(nodeSceneTargets(ids));
}

function addRect(
  id: string,
  parentId: string | null = null,
  init: Parameters<typeof createTestNode>[1] = {},
) {
  graph.addNode(
    {
      ...createTestNode('rect', {
        ...init,
        transform: { x: 10, y: 20, width: 40, height: 30, ...init.transform },
      }),
      id,
    },
    parentId ?? undefined,
  );
}

function position(id: string) {
  const { x, y } = graph.getNode(id)!.components.transform;
  return { x, y };
}

/** An auto layout frame holding `ids` as flow children, in order. */
function addFlow(
  id: string,
  direction: FlexDirection,
  ids: readonly string[],
  wrap = false,
) {
  graph.addNode({
    ...createTestNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400 },
      children: {
        clipContent: false,
        flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction, wrap },
      },
    }),
    id,
  });
  for (const child of ids) {
    addRect(child, id, { layoutChild: DEFAULT_FLEX_ITEM_LAYOUT });
  }
}

describe('arrow keys on free layers (pixel nudge)', () => {
  it('moves one world unit per direction and ten with Shift', async () => {
    addRect('a');
    select('a');

    await nudgeFromSelection('right', 'nudge');
    expect(position('a')).toEqual({ x: 11, y: 20 });
    await nudgeFromSelection('down', 'nudge');
    expect(position('a')).toEqual({ x: 11, y: 21 });
    await nudgeFromSelection('left', 'nudge');
    await nudgeFromSelection('up', 'nudge');
    expect(position('a')).toEqual({ x: 10, y: 20 });

    await nudgeFromSelection('left', 'big-nudge');
    expect(position('a')).toEqual({ x: 0, y: 20 });
  });

  it('lands each press as one labelled undo entry', async () => {
    addRect('a');
    addRect('b', null, { transform: { x: 100 } });
    select('a', 'b');

    await nudgeFromSelection('right', 'nudge');
    expect(doc.undo.peekUndoLabel()).toBe(NUDGE_LABEL);
    expect(position('a').x).toBe(11);
    expect(position('b').x).toBe(101);

    doc.undo.undo();
    expect(position('a').x).toBe(10);
    expect(position('b').x).toBe(100);
  });

  it('leaves locked layers where they are and still moves the rest', async () => {
    addRect('free');
    addRect('locked', null, { appearance: { locked: true } });
    select('free', 'locked');

    await nudgeFromSelection('right', 'nudge');
    expect(position('free').x).toBe(11);
    expect(position('locked').x).toBe(10);
  });

  it('leaves a layer inside a locked frame where it is, though the Layers panel can select it, and its properties still edit', async () => {
    graph.addNode({ ...createTestNode('frame'), id: 'locked-frame' });
    addRect('inside', 'locked-frame');
    graph.updateComponent('locked-frame', 'appearance', { locked: true });
    select('inside');

    await nudgeFromSelection('right', 'nudge');
    expect(position('inside').x).toBe(10);

    // A deliberate edit from the properties panel goes through the lock.
    await commitEditIntents('Set width', [
      createSetPropertyIntent(
        nodeSceneTarget('inside'),
        componentFieldTarget('transform', ['width']),
        64,
      ),
    ]);
    expect(graph.getNode('inside')!.components.transform.width).toBe(64);
  });

  it('nudges an absolute child of an auto layout frame by pixels', async () => {
    addFlow('row', 'horizontal', ['a', 'b']);
    addRect('pinned', 'row', {
      transform: { x: 50, y: 60 },
      layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT, participation: 'absolute' },
    });
    select('pinned');

    await nudgeFromSelection('down', 'big-nudge');
    expect(position('pinned')).toEqual({ x: 50, y: 70 });
    expect(graph.getChildIds('row')).toEqual(['a', 'b', 'pinned']);
  });

  it('moves a child carried by a selected ancestor only once', async () => {
    graph.addNode({
      ...createTestNode('frame', { transform: { x: 0, y: 0 } }),
      id: 'parent',
    });
    addRect('child', 'parent');
    select('parent', 'child');

    await nudgeFromSelection('right', 'nudge');
    expect(position('parent').x).toBe(1);
    expect(position('child').x).toBe(10);
  });

  it('moves along the screen axis inside a turned parent', async () => {
    graph.addNode({
      ...createTestNode('frame', { transform: { x: 0, y: 0, rotation: 90 } }),
      id: 'turned',
    });
    addRect('child', 'turned', { transform: { x: 10, y: 20 } });
    select('child');

    await nudgeFromSelection('right', 'big-nudge');
    // A quarter turn maps the parent's +y onto the screen's -x, so a press to
    // the right is a step along the parent's -y.
    expect(position('child')).toEqual({ x: 10, y: 10 });
  });
});

describe('arrow keys on auto layout flow children (reorder)', () => {
  it('walks and clamps horizontal flow with one undo per press and ignores the other axis', async () => {
    addFlow('row', 'horizontal', ['a', 'b', 'c']);
    const undoDepth = doc.undo.undoStackLength;
    select('a');
    await nudgeFromSelection('left', 'nudge');
    expect(graph.getChildIds('row')).toEqual(['a', 'b', 'c']);
    select('c');
    await nudgeFromSelection('right', 'nudge');
    expect(graph.getChildIds('row')).toEqual(['a', 'b', 'c']);
    expect(doc.undo.undoStackLength).toBe(undoDepth);

    await nudgeFromSelection('left', 'nudge');
    expect(graph.getChildIds('row')).toEqual(['a', 'c', 'b']);
    expect(doc.undo.peekUndoLabel()).toBe('Move layer');
    expect(doc.undo.undoStackLength).toBe(undoDepth + 1);
    doc.undo.undo();
    expect(graph.getChildIds('row')).toEqual(['a', 'b', 'c']);

    select('b');
    await nudgeFromSelection('right', 'nudge');
    expect(graph.getChildIds('row')).toEqual(['a', 'c', 'b']);
    await nudgeFromSelection('left', 'nudge');
    await nudgeFromSelection('left', 'nudge');
    expect(graph.getChildIds('row')).toEqual(['b', 'a', 'c']);

    const before = graph.getNode('b')!.components.transform;
    await nudgeFromSelection('up', 'nudge');
    await nudgeFromSelection('down', 'big-nudge');
    expect(graph.getChildIds('row')).toEqual(['b', 'a', 'c']);
    expect(graph.getNode('b')!.components.transform).toEqual(before);
  });

  it('Up/Down walk a vertical flow; Left/Right do nothing', async () => {
    addFlow('col', 'vertical', ['a', 'b', 'c']);
    select('a');

    await nudgeFromSelection('down', 'nudge');
    expect(graph.getChildIds('col')).toEqual(['b', 'a', 'c']);
    await nudgeFromSelection('left', 'nudge');
    expect(graph.getChildIds('col')).toEqual(['b', 'a', 'c']);
    await nudgeFromSelection('up', 'nudge');
    expect(graph.getChildIds('col')).toEqual(['a', 'b', 'c']);
  });

  it('a wrapping flow walks the same single order', async () => {
    addFlow('wrap', 'horizontal', ['a', 'b', 'c'], true);
    select('c');

    await nudgeFromSelection('left', 'nudge');
    expect(graph.getChildIds('wrap')).toEqual(['a', 'c', 'b']);
  });

  it('moves a multi-selection as one block, clamped at the end', async () => {
    addFlow('row', 'horizontal', ['a', 'b', 'c', 'd']);
    select('a', 'b');

    await nudgeFromSelection('right', 'nudge');
    expect(graph.getChildIds('row')).toEqual(['c', 'a', 'b', 'd']);
    await nudgeFromSelection('right', 'nudge');
    expect(graph.getChildIds('row')).toEqual(['c', 'd', 'a', 'b']);
    await nudgeFromSelection('right', 'nudge');
    expect(graph.getChildIds('row')).toEqual(['c', 'd', 'a', 'b']);
  });

  it('steps over absolute siblings, which have no place in the flow', async () => {
    addFlow('row', 'horizontal', ['a']);
    addRect('pinned', 'row', {
      layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT, participation: 'absolute' },
    });
    addRect('b', 'row', { layoutChild: DEFAULT_FLEX_ITEM_LAYOUT });
    select('b');

    await nudgeFromSelection('left', 'nudge');
    const order = graph.getChildIds('row');
    expect(order.indexOf('b')).toBeLessThan(order.indexOf('a'));
  });

  it('does not reorder a locked flow child', async () => {
    addFlow('row', 'horizontal', ['a', 'b']);
    graph.updateComponent('b', 'appearance', { locked: true });
    select('b');

    await nudgeFromSelection('left', 'nudge');
    expect(graph.getChildIds('row')).toEqual(['a', 'b']);
  });

  it('steps every container of a multi-parent selection in ONE action', async () => {
    addFlow('one', 'horizontal', ['a', 'b']);
    addFlow('two', 'horizontal', ['c', 'd']);

    await reorderInFlow({ nodeIds: ['b', 'd'], direction: 'left' });
    expect(graph.getChildIds('one')).toEqual(['b', 'a']);
    expect(graph.getChildIds('two')).toEqual(['d', 'c']);
    expect(doc.undo.peekUndoLabel()).toBe('Move layers');

    doc.undo.undo();
    expect(graph.getChildIds('one')).toEqual(['a', 'b']);
    expect(graph.getChildIds('two')).toEqual(['c', 'd']);
  });
});
