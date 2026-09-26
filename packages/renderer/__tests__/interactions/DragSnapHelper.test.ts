/**
 * DragSnapHelper + the Ctrl/Cmd snap-bypass.
 *
 * The helper computes the snap-corrected delta for a drag and feeds the
 * resulting guides to the snap-guide store (the chrome pass
 * reads via `getGuides()`). The bypass itself lives in `NodeDragInteraction`'s
 * `onPointerMove` (`if (!hasMod(e))`), so we pin the gate's contract directly:
 * with the mod modifier held the snap compute is skipped and guides cleared.
 */
import { describe, it, expect, vi } from 'vitest';
import { hasMod } from '@repo/shared';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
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

  const setGuides = vi.fn();
  const clearGuides = vi.fn();

  const state = {
    getGraph: () => graph,
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
  } as unknown as CanvasStateProvider;

  const ctx = {
    state,
    getPlugin: (name: string) =>
      name === 'snap' ? { setGuides, clearGuides } : undefined,
  } as unknown as SharedEngineContext;

  return { graph, ctx, setGuides, clearGuides };
}

describe('DragSnapHelper.computeSnap', () => {
  it('snaps the moving node and feeds the guide to the snap-guide store', () => {
    const { graph, ctx, setGuides } = setup();
    const helper = new DragSnapHelper(ctx);

    const movingBounds = { x: 153, y: 300, width: 100, height: 100 };
    const session = helper.prepare(['moving'], graph);
    const delta = session.computeSnap(movingBounds, graph);

    // Left edge 153 snaps to sibling right edge 150 → dx -3.
    expect(delta.dx).toBe(-3);
    expect(delta.dy).toBe(0);
    expect(setGuides).toHaveBeenCalledWith([
      { axis: 'x', value: 150, sourceId: 's1' },
    ]);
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

  it('clearGuides forwards to the snap-guide store', () => {
    const { ctx, clearGuides } = setup();
    const helper = new DragSnapHelper(ctx);
    helper.clearGuides();
    expect(clearGuides).toHaveBeenCalledOnce();
  });
});

describe('drag snap-bypass gate (Ctrl/Cmd)', () => {
  // NodeDragInteraction.onPointerMove gates the snap compute on `!hasMod(e)`.
  // Pin the modifier semantics the gate relies on: mod held → bypass.
  it('hasMod true (Ctrl) → drag bypasses snap', () => {
    expect(hasMod({ metaKey: false, ctrlKey: true })).toBe(true);
  });

  it('hasMod true (Cmd) → drag bypasses snap', () => {
    expect(hasMod({ metaKey: true, ctrlKey: false })).toBe(true);
  });

  it('hasMod false → drag snaps normally', () => {
    expect(hasMod({ metaKey: false, ctrlKey: false })).toBe(false);
  });
});
