/**
 * Unit tests for `NodeSyncRenderer.hitTestLabel` — screen-space hit testing
 * against container labels (the floating frame/section name above the bounds).
 *
 * Mocks PixiJS (only `Container` is structurally needed; the renderer's
 * private `pageGroups` carries one per page). The actual shape-construction
 * path lives in `BaseShape` / `ShapeFactory` and depends on the full Pixi
 * runtime, which is out of scope here — we inject fake shape stubs directly
 * into the renderer's private `pageGroups` map. The shapes only need to
 * implement `getLabel()` for the method under test.
 */

import { describe, it, expect, vi } from 'vitest';

vi.mock('pixi.js', () => {
  class Container {}
  return { Container };
});

import { NodeSyncRenderer } from '../../src/rendering/NodeSyncRenderer';
import { CONTAINER_LABEL_OFFSET_Y, CONTAINER_LABEL_FONT_SIZE } from '../../src/config';
import type { ShapeFactory } from '../../src/shapes/ShapeFactory';
import type { BaseShape } from '../../src/shapes/BaseShape';
import type { EngineContext } from '../../src/core/EnginePlugin';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { WorldTransformCache, type ViewportState } from '@repo/engine/geometry';

const PAGE_ID = 'page-1';

interface FakeLabel {
  visible: boolean;
  width: number;
}

interface FakeShape {
  getLabel(): FakeLabel | null;
}

function makeShape(label: FakeLabel | null): FakeShape {
  return { getLabel: () => label };
}

/**
 * Build a minimal EngineContext that exposes the two reads `hitTestLabel`
 * actually consumes: `state.getViewport()` and `state.getGraph()`.
 */
function makeContext(graph: ReturnType<typeof createStandaloneSceneGraph>, viewport: ViewportState): EngineContext {
  const ctx = {
    state: {
      getViewport: () => viewport,
      getGraph: () => graph,
      getActivePageId: () => PAGE_ID,
    },
    worldTransformCache: new WorldTransformCache(),
  };
  return ctx as unknown as EngineContext;
}

/**
 * Test seam: inject prepared shapes directly into the renderer's private
 * `pageGroups` map. Cast through `unknown` because the field is private —
 * exposing it via a real seam would pollute the public API just for tests.
 */
function injectShapes(
  renderer: NodeSyncRenderer,
  entries: ReadonlyArray<readonly [string, FakeShape]>,
): void {
  type Internals = {
    pageGroups: Map<string, { container: unknown; shapes: Map<string, FakeShape>; viewportScaleDependentIds: Set<string> }>;
    activePageId: string | null;
  };
  const internals = renderer as unknown as Internals;
  const shapes = new Map<string, FakeShape>(entries);
  internals.pageGroups.set(PAGE_ID, {
    container: {},
    shapes,
    viewportScaleDependentIds: new Set<string>(),
  });
  internals.activePageId = PAGE_ID;
}

const noopShapeFactory = {} as ShapeFactory;

describe('NodeSyncRenderer.hitTestLabel', () => {
  it('returns the frame id when the screen point is over its label rect', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 100, y: 200, width: 300, height: 150 } });
    graph.addNode(frame);

    const renderer = new NodeSyncRenderer(noopShapeFactory);
    const viewport: ViewportState = { x: 0, y: 0, scale: 1 };
    const ctx = makeContext(graph, viewport);
    (renderer as unknown as { context: EngineContext }).context = ctx;

    // Label at screen (100, 200 + (-20)) = (100, 180), width = 80, height = 12.
    injectShapes(renderer, [[frame.id, makeShape({ visible: true, width: 80 })]]);

    // Click in the middle of the label rect: x = 140, y = 186.
    expect(renderer.hitTestLabel(140, 186)).toBe(frame.id);
    // Top-left of label
    expect(renderer.hitTestLabel(100, 180)).toBe(frame.id);
    // Bottom-right of label
    expect(renderer.hitTestLabel(100 + 80, 180 + CONTAINER_LABEL_FONT_SIZE)).toBe(frame.id);
  });

  it('returns null when the screen point is below the label (inside the frame body)', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 100, y: 200, width: 300, height: 150 } });
    graph.addNode(frame);

    const renderer = new NodeSyncRenderer(noopShapeFactory);
    const viewport: ViewportState = { x: 0, y: 0, scale: 1 };
    const ctx = makeContext(graph, viewport);
    (renderer as unknown as { context: EngineContext }).context = ctx;

    injectShapes(renderer, [[frame.id, makeShape({ visible: true, width: 80 })]]);

    // Frame's body starts at screen y = 200. Label's screen rect is
    // [180, 180 + CONTAINER_LABEL_FONT_SIZE) = [180, 192). y = 220 lands well
    // inside the frame body, below the label band.
    expect(renderer.hitTestLabel(140, 220)).toBeNull();
    // Sanity: x just to the right of the label width also misses.
    expect(renderer.hitTestLabel(100 + 80 + 1, 186)).toBeNull();
    // Sanity: above the label top.
    expect(renderer.hitTestLabel(140, 200 + CONTAINER_LABEL_OFFSET_Y - 1)).toBeNull();
  });

  it("returns null for a node whose label is hidden (componentSet — syncContainerLabel sets label.visible = false)", () => {
    const graph = createStandaloneSceneGraph();
    const setFrame = createNode('frame', {
      transform: { x: 100, y: 200, width: 300, height: 150 },
      componentSet: { defaultVariantId: 'variant-1' },
      component: { isComponent: true },
    });
    graph.addNode(setFrame);

    const renderer = new NodeSyncRenderer(noopShapeFactory);
    const viewport: ViewportState = { x: 0, y: 0, scale: 1 };
    const ctx = makeContext(graph, viewport);
    (renderer as unknown as { context: EngineContext }).context = ctx;

    // Label exists but `visible: false` — `syncContainerLabel` sets it
    // false for componentSet nodes.
    injectShapes(renderer, [[setFrame.id, makeShape({ visible: false, width: 80 })]]);

    // The would-be label rect — still returns null because the label is hidden.
    expect(renderer.hitTestLabel(140, 186)).toBeNull();
  });

  it('returns null when there are no container shapes (only a rect on the page)', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 100, y: 200, width: 300, height: 150 } });
    graph.addNode(rect);

    const renderer = new NodeSyncRenderer(noopShapeFactory);
    const viewport: ViewportState = { x: 0, y: 0, scale: 1 };
    const ctx = makeContext(graph, viewport);
    (renderer as unknown as { context: EngineContext }).context = ctx;

    // RectShape does not override `getLabel` — base returns null.
    injectShapes(renderer, [[rect.id, makeShape(null)]]);

    expect(renderer.hitTestLabel(140, 186)).toBeNull();
    expect(renderer.hitTestLabel(0, 0)).toBeNull();
  });

  it('hits label correctly at non-identity viewport (scale=2, pan)', () => {
    const graph = createStandaloneSceneGraph();
    // World (50, 100), label width 30 (world units).
    const frame = createNode('frame', { transform: { x: 50, y: 100, width: 200, height: 100 } });
    graph.addNode(frame);

    const renderer = new NodeSyncRenderer(noopShapeFactory);
    // Non-identity viewport: scale 2, pan (100, 50). Expected label screen rect:
    //   x: 50*2 + 100 = 200, y: 100*2 + 50 + (-20) = 230, w: 30*2 = 60, h: 12.
    //   Rect: x ∈ [200, 260], y ∈ [230, 242]. Center: (230, 236).
    const viewport: ViewportState = { x: 100, y: 50, scale: 2 };
    const ctx = makeContext(graph, viewport);
    (renderer as unknown as { context: EngineContext }).context = ctx;

    injectShapes(renderer, [[frame.id, makeShape({ visible: true, width: 30 })]]);

    // Center of the label rect — hit.
    expect(renderer.hitTestLabel(230, 236)).toBe(frame.id);
    // Just outside the left edge — miss.
    expect(renderer.hitTestLabel(199, 236)).toBeNull();
  });

  it('hits label at nested frame world position (frame inside frame)', () => {
    const graph = createStandaloneSceneGraph();
    // Outer at world (50, 50).
    const outer = createNode('frame', { transform: { x: 50, y: 50, width: 400, height: 400 } });
    graph.addNode(outer);
    // Inner at parent-local (100, 100) → world (150, 150).
    const inner = createNode('frame', { transform: { x: 100, y: 100, width: 200, height: 200 } });
    graph.addNode(inner, outer.id);

    const renderer = new NodeSyncRenderer(noopShapeFactory);
    const viewport: ViewportState = { x: 0, y: 0, scale: 1 };
    const ctx = makeContext(graph, viewport);
    (renderer as unknown as { context: EngineContext }).context = ctx;

    // Inner label expected at screen (150, 150 + (-20)) = (150, 130), width 80.
    // Outer label at (50, 50 + (-20)) = (50, 30), width 80.
    injectShapes(renderer, [
      [outer.id, makeShape({ visible: true, width: 80 })],
      [inner.id, makeShape({ visible: true, width: 80 })],
    ]);

    // Hit point on the inner label (center). Would have FAILED before the
    // world-transform fix because the old code used parent-local (100, 100)
    // and computed a label rect at (100, 80..92) — (190, 134) was a miss.
    expect(renderer.hitTestLabel(190, 134)).toBe(inner.id);
    // Center of the outer label rect.
    expect(renderer.hitTestLabel(90, 34)).toBe(outer.id);
  });
});
