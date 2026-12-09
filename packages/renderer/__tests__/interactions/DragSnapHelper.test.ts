import { createStagingHarness } from '../core/arrivalStaging/_stagingHarness';
import { CreationSnapSession } from '../../src/interactions/helpers/CreationSnapSession';
/**
 * DragSnapHelper returns a correction and candidate guides. The active drag
 * publishes the visible guides after resolving the destination. Modifier normalization is tested by @repo/shared.
 */
import { describe, it, expect, onTestFinished, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { SnapGuideStore } from '../../src/render-core/chrome/SnapGuideStore';
import { DragSnapHelper } from '../../src/interactions/gestures/NodeDragInteraction/DragSnapHelper';

function setup() {
  const graph = createStandaloneSceneGraph();
  // A sibling whose left edge sits at x=150 — the moving node's left edge
  // dragged to 153 (within the 6px threshold at scale 1) snaps to it.
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 0, y: 0, width: 150, height: 100, rotation: 0 },
    }),
    id: 's1',
  });
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 153, y: 300, width: 100, height: 100, rotation: 0 },
    }),
    id: 'moving',
  });

  const guides = new SnapGuideStore();

  const state = {
    getGraph: () => graph,
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
  } as unknown as CanvasStateProvider;

  const ctx = {
    state,
    requestRender: vi.fn(),
    getPlugin: (name: string) => (name === 'snap' ? guides : undefined),
  } as unknown as SharedEngineContext;
  guides.init(ctx);
  onTestFinished(() => {
    guides.destroy();
    graph.destroy();
  });

  return { graph, ctx, guides };
}

describe('DragSnapHelper.computeSnap', () => {
  it('returns candidate guides without publishing them and clears the published guide', () => {
    const { graph, ctx, guides } = setup();
    const helper = new DragSnapHelper(ctx);

    const movingBounds = { x: 153, y: 300, width: 100, height: 100 };
    const session = helper.prepare(['moving'], graph);
    const delta = session.computeSnap(movingBounds, graph);

    // Left edge 153 snaps to sibling right edge 150 → dx -3.
    expect(delta.dx).toBe(-3);
    expect(delta.dy).toBe(0);
    expect(guides.getGuides()).toEqual([]);
    expect(delta.guides).toMatchObject([
      { axis: 'x', value: 150, sourceId: 's1' },
    ]);
    guides.setGuides(delta.guides);
    expect(guides.getGuides()).toEqual(delta.guides);
    helper.clearGuides();
    expect(guides.getGuides()).toEqual([]);
    session.dispose();
  });

  it('reuses the prepared target index while the graph is unchanged', () => {
    const { graph, ctx } = setup();
    const helper = new DragSnapHelper(ctx);
    const getRootIds = vi.spyOn(graph, 'getRootIds');
    const movingBounds = { x: 153, y: 300, width: 100, height: 100 };

    const session = helper.prepare(['moving'], graph);
    session.computeSnap(movingBounds, graph);
    session.computeSnap({ ...movingBounds, x: 154 }, graph);

    expect(getRootIds).toHaveBeenCalledOnce();
  });

  it('releases the prepared index and ignores a saved session after disposal', () => {
    const { graph, ctx, guides } = setup();
    const session = new DragSnapHelper(ctx).prepare(['moving'], graph);
    const bounds = { x: 153, y: 300, width: 100, height: 100 };
    expect(session.computeSnap(bounds, graph).dx).toBe(-3);
    const reads = vi.spyOn(graph, 'getRootIds');
    const setGuides = vi.spyOn(guides, 'setGuides');
    session.dispose();
    session.dispose();
    expect(session.computeSnap(bounds, graph)).toEqual({
      dx: 0,
      dy: 0,
      guides: [],
    });
    expect(reads).not.toHaveBeenCalled();
    expect(setGuides).not.toHaveBeenCalled();
  });
});

describe('object snap reach after zoom changes', () => {
  it('uses the rounded reach at the current zoom without a graph edit', () => {
    const { graph, ctx } = setup();
    let scale = 4;
    ctx.state.getViewport = () => ({ x: 0, y: 0, scale });
    const session = new DragSnapHelper(ctx).prepare(['moving'], graph);
    const bounds = { x: 151.8, y: 300, width: 100, height: 100 };
    expect(session.computeSnap(bounds, graph).dx).toBeCloseTo(-1.8);
    scale = 1;
    expect(session.computeSnap({ ...bounds, x: 155.1 }, graph).dx).toBe(0);
    expect(session.computeSnap({ ...bounds, x: 155 }, graph).dx).toBe(-5);
  });
});

it('refreshes creation snap targets when membership changes without a graph write', () => {
  const { graph, ctx, guides } = setup();
  const harness = createStagingHarness(graph);
  ctx.staging = harness.staging;
  const session = new CreationSnapSession(ctx, graph, null, 'moving');
  const point = { x: 153, y: 300 };
  try {
    expect(session.snap(point, false).x).toBe(150);
    const departure = harness.staging.beginDeparture({
      pageId: 'page',
      rootIds: ['s1'],
    });
    expect(guides.getGuides()).toEqual([]);
    expect(session.snap(point, false).x).toBe(153);
    departure.end();
    expect(session.snap(point, false).x).toBe(150);
  } finally {
    harness.dispose();
  }
});
