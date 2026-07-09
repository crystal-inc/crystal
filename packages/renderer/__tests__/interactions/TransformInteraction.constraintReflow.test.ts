/**
 * TransformInteraction — a FRAME's constrained children reflow LIVE (in presence)
 * during a resize drag.
 *
 * A frame is `constrainsChildren: true`, so a plain box-drag stays `mode = 'resize'`
 * (it does NOT scale its subtree like a group). Historically the resize wrote ONLY
 * the frame's own box to presence; the children snapped into place on drop, once
 * `ConstraintsSystem` reflowed them post-commit.
 *
 * This gesture now previews that reflow every pointermove: it runs the SAME pure
 * `resolveConstraints(oldSize, liveSize, startChildren)` the commit-time system
 * uses, and writes each child's LOCAL patch into the presence `overrides` map
 * (leaving the COMMIT path untouched, so `ConstraintsSystem` stays the single
 * post-commit writer → preview == commit, one write).
 *
 * The frame is seeded at world (0,0) and resized via the E handle (left edge
 * fixed), so the parent world offset stays {0,0} and each child's WORLD override
 * equals its LOCAL constraint patch — assertions read directly.
 *
 * Data-driven: eligibility reads `getParentingConfig(node).constrainsChildren`
 * + `hasAutoLayout(node)`, never `node.type ===`.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import { DEFAULT_LAYOUT_CONFIG, resolveConstraints } from '@repo/engine/layout';
import type { ConstraintsComponent } from '@repo/engine/nodes';
import type { CanvasStateProvider } from '../../src/types';
import type { EngineContext } from '../../src/core/EnginePlugin';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';

interface PresenceOverride {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
}
interface Presence {
  kind: string;
  overrides: Map<string, PresenceOverride>;
}

function makeCtx(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  selectedIds: Set<string>,
) {
  let lastPresence: Presence | null = null;
  const state = {
    getGraph: () => graph,
    getSelection: () => ({ selectedIds, hoveredId: null, dropTargetFrameId: null }),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getEditingState: () => ({ nodeId: null }),
  } as unknown as CanvasStateProvider;

  const ctx = {
    state,
    keyboard: {
      onKeydown: () => () => {},
      onKeyup: () => () => {},
    },
    worldTransformCache: new WorldTransformCache(),
    presence: {
      getLocalPresence: () => lastPresence,
      setLocalPresence: (p: Presence | null) => { lastPresence = p; },
    },
    getPlugin: (name: string) => (name === 'snap' ? { setGuides: vi.fn(), clearGuides: vi.fn() } : undefined),
  } as unknown as EngineContext;

  return { ctx, getPresence: () => lastPresence };
}

const RECT = { left: 0, top: 0 } as DOMRect;

function ptr(type: string, screenX: number, screenY: number): PointerEvent {
  return {
    clientX: screenX,
    clientY: screenY,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    type,
  } as unknown as PointerEvent;
}

/** A frame at world (0,0) sized 100×100 with an id of 'f'. */
function seedFrame(graph: ReturnType<typeof createStandaloneSceneGraph>) {
  const frame = { ...createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } }), id: 'f' };
  graph.addNode(frame);
  return frame;
}

function addChild(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  id: string,
  parentId: string,
  transform: { x: number; y: number; width: number; height: number },
  constraints?: ConstraintsComponent,
) {
  const node = { ...createNode('rect', { transform }), id };
  graph.addNode(node, parentId);
  if (constraints) graph.updateComponent(id, 'constraints', constraints);
  return node;
}

/** Grab the E handle at world (100,50) and widen the frame 100→200. */
function resizeFrameWide(t: TransformInteraction) {
  t.onPointerDown(ptr('pointerdown', 100, 50), { x: 100, y: 50 }, RECT);
  t.onPointerMove(ptr('pointermove', 200, 50), { x: 200, y: 50 }, RECT);
}

describe('TransformInteraction — frame constraint children reflow LIVE during resize', () => {
  it('writes reflowed LOCAL child overrides matching resolveConstraints (max + stretch)', () => {
    const graph = createStandaloneSceneGraph();
    seedFrame(graph);
    addChild(graph, 'a', 'f', { x: 60, y: 10, width: 20, height: 20 }, { horizontal: 'max', vertical: 'min' });
    addChild(graph, 'b', 'f', { x: 10, y: 40, width: 30, height: 20 }, { horizontal: 'stretch', vertical: 'min' });

    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const t = new TransformInteraction(ctx);
    resizeFrameWide(t);

    const p = getPresence()!;
    // Frame stays a plain resize (NOT scale — it constrains its children).
    expect(p.kind).toBe('resize');
    // The frame's own box widened to 200.
    expect(p.overrides.get('f')!.width).toBe(200);

    // Expected child patches computed by the SAME pure resolver the commit uses.
    const expected = resolveConstraints(
      { width: 100, height: 100 },
      { width: 200, height: 100 },
      [
        { id: 'a', transform: { x: 60, y: 10, width: 20, height: 20 }, constraints: { horizontal: 'max', vertical: 'min' } },
        { id: 'b', transform: { x: 10, y: 40, width: 30, height: 20 }, constraints: { horizontal: 'stretch', vertical: 'min' } },
      ],
    );
    // max: x' = 200 - (100-80) - 20 = 160.  stretch: w' = 200 - 10 - (100-40) = 130.
    expect(expected.get('a')).toEqual({ x: 160 });
    expect(expected.get('b')).toEqual({ width: 130 });

    // Presence overrides match the resolver exactly (frame origin 0 → world == local).
    expect(p.overrides.get('a')).toEqual({ x: 160 });
    expect(p.overrides.get('b')).toEqual({ width: 130 });
  });

  it('center-constrained child tracks the frame center', () => {
    const graph = createStandaloneSceneGraph();
    seedFrame(graph);
    // off = 30 + 10 - 50 = -10; x' = 100 + (-10) - 10 = 80.
    addChild(graph, 'c', 'f', { x: 30, y: 10, width: 20, height: 20 }, { horizontal: 'center', vertical: 'min' });

    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const t = new TransformInteraction(ctx);
    resizeFrameWide(t);

    expect(getPresence()!.overrides.get('c')).toEqual({ x: 80 });
  });

  it('min-constrained child does NOT move (no override written)', () => {
    const graph = createStandaloneSceneGraph();
    seedFrame(graph);
    addChild(graph, 'm', 'f', { x: 10, y: 10, width: 20, height: 20 }, { horizontal: 'min', vertical: 'min' });

    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const t = new TransformInteraction(ctx);
    resizeFrameWide(t);

    // A top-left pin (min/min) yields no patch → no override; it tracks the
    // frame's top-left via the moving frame container instead.
    expect(getPresence()!.overrides.get('m')).toBeUndefined();
  });

  it('nested: cascades to a constrained grandchild when the child frame stretches', () => {
    const graph = createStandaloneSceneGraph();
    seedFrame(graph);
    // Child FRAME 'g' stretches with the outer frame (100→200 wide).
    const g = { ...createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } }), id: 'g' };
    graph.addNode(g, 'f');
    graph.updateComponent('g', 'constraints', { horizontal: 'stretch', vertical: 'stretch' });
    // Grandchild 'h' pinned to g's right edge.
    addChild(graph, 'h', 'g', { x: 60, y: 10, width: 20, height: 20 }, { horizontal: 'max', vertical: 'min' });

    const { ctx, getPresence } = makeCtx(graph, new Set(['f']));
    const t = new TransformInteraction(ctx);
    resizeFrameWide(t);

    const p = getPresence()!;
    // g stretches 100→200 wide (left+right margins 0).
    expect(p.overrides.get('g')).toEqual({ width: 200 });
    // h re-pins to g's new right edge: x' = 200 - (100-80) - 20 = 160.
    expect(p.overrides.get('h')).toEqual({ x: 160 });
  });

  it('control: a group still SCALES its children (constraint path not taken)', () => {
    const graph = createStandaloneSceneGraph();
    const group = { ...createNode('group', { transform: { x: 0, y: 0, width: 100, height: 100 } }), id: 'gr' };
    graph.addNode(group);
    addChild(graph, 'gc', 'gr', { x: 0, y: 0, width: 50, height: 50 }, { horizontal: 'max', vertical: 'max' });

    const { ctx, getPresence } = makeCtx(graph, new Set(['gr']));
    const t = new TransformInteraction(ctx);
    // SE corner drag scales the whole subtree.
    t.onPointerDown(ptr('pointerdown', 100, 100), { x: 100, y: 100 }, RECT);
    t.onPointerMove(ptr('pointermove', 200, 200), { x: 200, y: 200 }, RECT);

    const p = getPresence()!;
    // A group is forced to SCALE — the constraint path must never run for it.
    expect(p.kind).toBe('scale');
    // Its child is scaled (a width override is written, not the committed 50).
    const gc = p.overrides.get('gc');
    expect(gc?.width).toBeDefined();
    expect(gc?.width).not.toBe(50);
  });

  it('control: an auto-layout frame writes NO constraint child overrides', () => {
    const graph = createStandaloneSceneGraph();
    const frame = { ...createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100 } }), id: 'af' };
    graph.addNode(frame);
    graph.updateComponent('af', 'children', { layout: DEFAULT_LAYOUT_CONFIG });
    addChild(graph, 'ac', 'af', { x: 60, y: 10, width: 20, height: 20 }, { horizontal: 'max', vertical: 'min' });

    const { ctx, getPresence } = makeCtx(graph, new Set(['af']));
    const t = new TransformInteraction(ctx);
    resizeFrameWide(t);

    const p = getPresence()!;
    // The frame's own box still resizes…
    expect(p.overrides.get('af')!.width).toBe(200);
    // …but the auto-layout frame's child gets NO constraint override
    // (AutoLayoutSystem owns those children — the guard excludes it).
    expect(p.overrides.get('ac')).toBeUndefined();
  });
});
