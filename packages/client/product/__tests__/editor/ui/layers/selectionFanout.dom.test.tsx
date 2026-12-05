/**
 * Selection writes must cost the CHANGE, not the tree.
 *
 * A marquee drag calls `setSelection(...)` on every pointermove. If one such
 * write re-renders every mounted layer row, the cost of a pointermove scales
 * with the document rather than with what the pointer actually did — which is
 * what freezes a large page even when the marquee is over empty space and
 * selects nothing at all.
 *
 * `layerRowIndent` is called once per rendered row, so counting it is counting
 * row renders. That is the measurement; the assertions below are the contract.
 */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { Layers } from '@/features/editor/ui/layers';
import * as layerRowMetrics from '@/features/editor/ui/layers/layerRowMetrics';
import { renderWithDoc } from '../../../_test-utils';

const ROW_COUNT = 200;

function LayersHarness() {
  return (
    <Layers.Provider>
      <Layers.Tree />
    </Layers.Provider>
  );
}

let rowRenders: MockInstance<(depth: number) => number>;

beforeEach(() => {
  rowRenders = vi.spyOn(layerRowMetrics, 'layerRowIndent');
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  useSelectionStore.setState({
    selection: createSceneSelection(),
    hoveredTarget: null,
    dropTargetFrameId: null,
    editingPathId: null,
  });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

/** A page holding ROW_COUNT sibling rects at the root — every one a mounted row. */
async function renderWideTree() {
  const rendered = await renderWithDoc(<div />);
  const graph = rendered.doc.getPages()[0]!.sceneGraph;
  attachSceneGraph(graph);

  const ids: string[] = [];
  for (let i = 0; i < ROW_COUNT; i++) {
    const id = `rect-${i}`;
    ids.push(id);
    graph.addNode({ ...createTestNode('rect'), id, name: `Rect ${i}` });
  }

  rendered.rerender(<LayersHarness />);
  return { ...rendered, graph, ids };
}

/** Row renders caused by `write`, measured from a clean counter. */
function rowRendersDuring(write: () => void): number {
  rowRenders.mockClear();
  act(write);
  return rowRenders.mock.calls.length;
}

describe('layers selection fan-out', () => {
  it('does row work only where selection changes throughout clicks and a marquee', async () => {
    const { ids } = await renderWideTree();
    expect(screen.getAllByRole('treeitem')).toHaveLength(ROW_COUNT);

    // Exactly what a marquee over empty space does on every pointermove.
    const renders = rowRendersDuring(() =>
      useSelectionStore.getState().setSelection([]),
    );

    expect(renders).toBe(0);

    // Nothing selected → one row selected: that row alone changed.
    const first = rowRendersDuring(() =>
      useSelectionStore.getState().setSelection([nodeSceneTarget(ids[0]!)]),
    );
    expect(first).toBeLessThanOrEqual(2);
    expect(screen.getByRole('treeitem', { name: 'Rect 0' }).ariaSelected).toBe(
      'true',
    );

    // One row selected → a different row selected: two rows changed.
    const moved = rowRendersDuring(() =>
      useSelectionStore.getState().setSelection([nodeSceneTarget(ids[1]!)]),
    );
    expect(moved).toBeLessThanOrEqual(4);
    expect(screen.getByRole('treeitem', { name: 'Rect 0' }).ariaSelected).toBe(
      'false',
    );
    expect(screen.getByRole('treeitem', { name: 'Rect 1' }).ariaSelected).toBe(
      'true',
    );

    // Re-asserting the SAME selection changes nothing and must cost nothing.
    const repeat = rowRendersDuring(() =>
      useSelectionStore.getState().setSelection([nodeSceneTarget(ids[1]!)]),
    );
    expect(repeat).toBe(0);

    // Seed a 10-row marquee, then extend it by one — the shape of a drag that
    // is sweeping across the page picking up elements as it goes.
    act(() =>
      useSelectionStore
        .getState()
        .setSelection(ids.slice(0, 10).map(nodeSceneTarget)),
    );

    const added = rowRendersDuring(() =>
      useSelectionStore
        .getState()
        .setSelection(ids.slice(0, 11).map(nodeSceneTarget)),
    );

    expect(added).toBeLessThanOrEqual(2);
    expect(screen.getByRole('treeitem', { name: 'Rect 10' }).ariaSelected).toBe(
      'true',
    );
    expect(screen.getByRole('treeitem', { name: 'Rect 11' }).ariaSelected).toBe(
      'false',
    );
  });
});
