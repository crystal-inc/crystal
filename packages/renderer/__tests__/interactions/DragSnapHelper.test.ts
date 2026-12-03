/**
 * DragSnapHelper computes the snap-corrected drag delta and its guides; the drag
 * session publishes them. The drag skips it while `modifiers.snapBypass` (physical
 * Control) is held; the modifier semantics are pinned below.
 */
import { describe, it, expect, vi } from 'vitest';
import { normalizeCanvasModifiers } from '@repo/shared';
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
  it('snaps the moving node and returns its guide without publishing it', () => {
    const { graph, ctx, setGuides } = setup();
    const helper = new DragSnapHelper(ctx);

    const movingBounds = { x: 153, y: 300, width: 100, height: 100 };
    const session = helper.prepare(['moving'], graph);
    const delta = session.computeSnap(movingBounds, graph);

    // Left edge 153 snaps to sibling right edge 150 → dx -3.
    expect(delta.dx).toBe(-3);
    expect(delta.dy).toBe(0);
    expect(delta.guides).toMatchObject([
      { axis: 'x', value: 150, sourceId: 's1' },
    ]);
    // The drag session publishes guides once it has resolved the drop.
    expect(setGuides).not.toHaveBeenCalled();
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
    const { graph, ctx, setGuides } = setup();
    const session = new DragSnapHelper(ctx).prepare(['moving'], graph);
    const bounds = { x: 153, y: 300, width: 100, height: 100 };
    expect(session.computeSnap(bounds, graph).dx).toBe(-3);
    const reads = vi.spyOn(graph, 'getRootIds');
    setGuides.mockClear();
    session.dispose();
    session.dispose();
    expect(session.computeSnap(bounds, graph)).toEqual({ dx: 0, dy: 0, guides: [] });
    expect(reads).not.toHaveBeenCalled();
    expect(setGuides).not.toHaveBeenCalled();
  });

  it('clearGuides forwards to the snap-guide store', () => {
    const { ctx, clearGuides } = setup();
    const helper = new DragSnapHelper(ctx);
    helper.clearGuides();
    expect(clearGuides).toHaveBeenCalledOnce();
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

describe('drag snap-bypass modifier', () => {
  const mods = (keys: { metaKey?: boolean; ctrlKey?: boolean }) =>
    normalizeCanvasModifiers({
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      ...keys,
    }).snapBypass;

  it('Control bypasses snapping', () => {
    expect(mods({ ctrlKey: true })).toBe(true);
  });

  it('Cmd does not bypass snapping', () => {
    expect(mods({ metaKey: true })).toBe(false);
  });

  it('no modifier snaps normally', () => {
    expect(mods({})).toBe(false);
  });
});
