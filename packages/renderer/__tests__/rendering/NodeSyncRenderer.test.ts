/**
 * NodeSyncRenderer — small unit checks for public accessors plus
 * integration tests that exercise the LocalScene resolver swap.
 *
 * The integration suite reuses the same fake-PIXI / fake-shape harness as
 * `invariants/node-sync.invariants.test.ts`: real `SceneGraph` from
 * `@repo/engine`, fake `Container` injected via `vi.mock('pixi.js')`,
 * fake `ShapeFactory` that returns a `FakeShape` for every node type.
 */
import { describe, it, expect, vi } from 'vitest';

// Replace pixi.js with a minimal Container shim BEFORE any module that
// imports it (NodeSyncRenderer reaches for `Container` at import time).
vi.mock('pixi.js', () => {
  class Container {
    children: Container[] = [];
    parent: Container | null = null;
    destroyed = false;
    interactive = false;
    cursor = 'default';
    addChild(child: Container): void {
      if (child.parent === this) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
        this.children.push(child);
        return;
      }
      if (child.parent) child.parent.removeChild(child);
      child.parent = this;
      this.children.push(child);
    }
    removeChild(child: Container): void {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      if (child.parent === this) child.parent = null;
    }
    setChildIndex(child: Container, index: number): void {
      const current = this.children.indexOf(child);
      if (current < 0) return;
      this.children.splice(current, 1);
      this.children.splice(Math.max(0, Math.min(index, this.children.length)), 0, child);
    }
    destroy(_opts?: { children?: boolean }): void {
      if (this.destroyed) return;
      this.destroyed = true;
      const kids = [...this.children];
      for (const k of kids) k.destroy({ children: true });
      this.children.length = 0;
      if (this.parent) this.parent.removeChild(this);
    }
  }
  return { Container };
});

import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { NodeSyncRenderer } from '../../src/rendering/NodeSyncRenderer';
import type { DirtyFlags } from '../../src/types';
import {
  createFakeShapeFactory,
  type FakeShape,
  freshRendererHarness,
  makeFrame,
  makeRect,
} from './invariants/_rendererArbitraries';

describe('NodeSyncRenderer accessors', () => {
  it('getPageContainer returns undefined for unknown page', () => {
    // Pass a minimal stub ShapeFactory if the constructor requires one.
    const r = new NodeSyncRenderer({ create: () => ({} as never) } as never);
    expect(r.getPageContainer('nope')).toBeUndefined();
  });

  it('getPixiApp returns null before init', () => {
    const r = new NodeSyncRenderer({ create: () => ({} as never) } as never);
    expect(r.getPixiApp()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// LocalScene integration
// ---------------------------------------------------------------------------

function emptyDirty(): DirtyFlags {
  return {
    isEmpty: true,
    nodes: new Set<string>(),
    nodeTouches: new Map(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    variables: false,
    presence: false,
  };
}

function mountRendererWithLocalScene() {
  const harness = freshRendererHarness();
  const localScene = new LocalScene(harness.graph);
  // The harness builds `context` with a default LocalScene; swap it for one
  // the test owns so assertions can mutate / observe it directly.
  (harness.context as unknown as { localScene: LocalScene }).localScene = localScene;

  const factory = createFakeShapeFactory();
  // Structural-only `as never` — NodeSyncRenderer only calls `.has` and
  // `.create` on the factory, and the fake matches both.
  const renderer = new NodeSyncRenderer(factory as never);
  renderer.init(harness.context);

  return { ...harness, localScene, renderer };
}

function flushAll(renderer: NodeSyncRenderer): void {
  renderer.update({ ...emptyDirty(), nodes: new Set(['__all__']) });
}

describe('NodeSyncRenderer + LocalScene integration', () => {
  it('renders a ghost node added via localScene.addNode', () => {
    const { renderer, localScene } = mountRendererWithLocalScene();

    // Ghost lives only in LocalScene — the real SceneGraph never sees it.
    const ghost = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    localScene.addNode(ghost, null);

    flushAll(renderer);

    expect(renderer.getShape(ghost.id)).toBeDefined();
  });

  it('hides a real node via localScene.hide — shape is destroyed', () => {
    const { renderer, graph, localScene } = mountRendererWithLocalScene();

    const real = makeRect('real-1');
    graph.addNode(real);
    flushAll(renderer);
    const shape = renderer.getShape(real.id) as unknown as FakeShape;
    expect(shape).toBeDefined();

    localScene.hide(real.id);
    flushAll(renderer);

    // Hidden reals fall out of the merged child entries, so syncAll's
    // unvisited-sweep destroys their shape.
    expect(renderer.getShape(real.id)).toBeUndefined();
    expect(shape.destroyCount).toBeGreaterThan(0);
  });

  it('overrides a real node transform via localScene.override', () => {
    const { renderer, graph, localScene } = mountRendererWithLocalScene();

    const real = makeRect('real-2');
    graph.addNode(real);
    flushAll(renderer);

    const baselineShape = renderer.getShape(real.id) as unknown as FakeShape;
    expect(baselineShape.lastNode.components.transform.x).toBe(0);

    // Override the transform without touching the graph.
    localScene.override(real.id, {
      transform: { x: 100, y: 0, width: 100, height: 50, rotation: 0 },
    });
    flushAll(renderer);

    // Graph stays untouched — LocalScene is a read-side overlay.
    expect(graph.getNode(real.id)!.components.transform.x).toBe(0);
    // The render-time view sees the override.
    const shape = renderer.getShape(real.id) as unknown as FakeShape;
    expect(shape.lastNode.components.transform.x).toBe(100);
  });
});

// ---------------------------------------------------------------------------
// Incremental sync reconciles z-order (regression: rect covers text until reload)
// ---------------------------------------------------------------------------
//
// The fast path (`syncTargeted`) used to APPEND a structurally-added shape to
// the end of its parent container, ignoring its `sys:index` among siblings — so
// a node inserted BEHIND others rendered ON TOP until a full resync (reload).
// These guard that an incremental add lands at its scene-order position.

function targetedDirty(ids: string[]): DirtyFlags {
  return { ...emptyDirty(), isEmpty: false, nodes: new Set(ids) };
}

/** Map a container's children back to node ids by REFERENCE identity (the fake
 *  rect containers are structurally identical, so `toEqual` can't tell them
 *  apart — we must compare by `===`, which this id-mapping does). */
function orderIds(renderer: NodeSyncRenderer, container: { children: unknown[] }, ids: string[]): string[] {
  return container.children.map(
    (cont) => ids.find((id) => (renderer.getShape(id) as unknown as FakeShape | undefined)?.container === cont) ?? '?',
  );
}

describe('NodeSyncRenderer incremental z-order', () => {
  it('places an incrementally-added ROOT node at its scene-order index, not appended on top', () => {
    const { renderer, graph } = mountRendererWithLocalScene();

    graph.addNode(makeRect('a'), null); // index 0
    graph.addNode(makeRect('b'), null); // index 1
    flushAll(renderer);

    const container = renderer.getActivePageContainer() as unknown as { children: unknown[] };
    expect(orderIds(renderer, container, ['a', 'b', 'c'])).toEqual(['a', 'b']);

    // Insert C BETWEEN a and b (scene order a, c, b), then sync ONLY c.
    graph.addNode(makeRect('c'), null, 1);
    expect(graph.getRootIds()).toEqual(['a', 'c', 'b']); // precondition: scene order
    renderer.update(targetedDirty(['c']));

    // Pixi child order must match scene sibling order (a, c, b), NOT (a, b, c).
    expect(orderIds(renderer, container, ['a', 'b', 'c'])).toEqual(['a', 'c', 'b']);
  });

  it('orders an incrementally-added CHILD inside a frame by scene index, not appended', () => {
    const { renderer, graph } = mountRendererWithLocalScene();

    graph.addNode(makeFrame('f'), null);
    graph.addNode(makeRect('x', 'f'), 'f'); // index 0
    graph.addNode(makeRect('z', 'f'), 'f'); // index 1
    flushAll(renderer);

    const childContainer = (renderer.getShape('f') as unknown as FakeShape).childContainer! as unknown as {
      children: unknown[];
    };
    expect(orderIds(renderer, childContainer, ['x', 'y', 'z'])).toEqual(['x', 'z']);

    // Insert Y between x and z, sync ONLY y.
    graph.addNode(makeRect('y', 'f'), 'f', 1);
    renderer.update(targetedDirty(['y']));

    expect(orderIds(renderer, childContainer, ['x', 'y', 'z'])).toEqual(['x', 'y', 'z']);
  });
});

// ---------------------------------------------------------------------------
// Viewport-scale-dependent work is gated on SCALE change (pan stays O(1))
// ---------------------------------------------------------------------------
//
// Regression guard for commit 260c742b: `DirtyTracker` collapses pan + zoom
// into one `dirty.viewport` boolean, so the renderer must discriminate the two
// by comparing `getViewport().scale`. A pure PAN (scale unchanged) must do ZERO
// per-leaf work for `viewportScaleDependentIds` — no slice redraw targeting and
// no cached-shadow `refreshCacheForViewport`. Only an actual ZOOM runs them.

/**
 * A viewport-scale-dependent fake shape. `cacheBacked` toggles which of the
 * two per-leaf paths this shape exercises:
 *   - `false` → SliceShape-style: full `update()` redraw on zoom.
 *   - `true`  → cached-shadow leaf: `refreshCacheForViewport()` re-bake on zoom.
 */
class ViewportDepFakeShape {
  readonly container: { children: never[]; parent: null; addChild(): void; destroy(): void };
  readonly type: string;
  readonly nodeId: string;
  lastNode: ReturnType<typeof createNode>;
  updateCount = 0;
  refreshCacheCount = 0;

  constructor(
    node: ReturnType<typeof createNode>,
    private readonly cacheBacked: boolean,
  ) {
    this.type = node.type;
    this.nodeId = node.id;
    this.lastNode = node;
    this.container = {
      children: [],
      parent: null,
      addChild: () => {},
      destroy: () => {},
    };
  }
  init(): void {}
  update(node: ReturnType<typeof createNode>): void {
    this.lastNode = node;
    this.updateCount++;
  }
  destroy(): void {}
  isViewportScaleDependent(): boolean {
    return true;
  }
  refreshesCacheOnViewport(): boolean {
    return this.cacheBacked;
  }
  refreshCacheForViewport(): void {
    this.refreshCacheCount++;
  }
}

function viewportDirty(): DirtyFlags {
  return { ...emptyDirty(), isEmpty: false, viewport: true };
}

/**
 * Mount a renderer whose single node is served by a `ViewportDepFakeShape`,
 * with a MUTABLE viewport scale the test can drive. Returns the shape plus a
 * `setScale` knob so we can simulate pan (no scale change) vs zoom.
 */
function mountWithViewportDepShape(cacheBacked: boolean) {
  const harness = freshRendererHarness();
  let scale = 1;
  // Override the provider's getViewport so the test controls the scale the
  // renderer reads each frame.
  (harness.provider as unknown as { getViewport: () => { x: number; y: number; scale: number } }).getViewport =
    () => ({ x: 0, y: 0, scale });

  const node = createNode('rect', {
    transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
  });

  const factory = {
    has: () => true,
    create: (n: ReturnType<typeof createNode>) => {
      const s = new ViewportDepFakeShape(n, cacheBacked);
      s.init();
      return s;
    },
  };

  const renderer = new NodeSyncRenderer(factory as never);
  renderer.init(harness.context);
  harness.graph.addNode(node);
  // Full sync so the shape is created + tracked in viewportScaleDependentIds.
  renderer.update({ ...emptyDirty(), nodes: new Set(['__all__']) });

  const shape = renderer.getShape(node.id) as unknown as ViewportDepFakeShape;
  return {
    renderer,
    shape,
    setScale: (next: number) => {
      scale = next;
    },
  };
}

describe('NodeSyncRenderer viewport-scale gating', () => {
  it('PAN (scale unchanged) does NO per-leaf slice-redraw work', () => {
    const { renderer, shape, setScale } = mountWithViewportDepShape(false);
    const before = shape.updateCount;

    // Pan: viewport dirty, scale stays at 1.
    setScale(1);
    renderer.update(viewportDirty());

    expect(shape.updateCount).toBe(before);
  });

  it('ZOOM (scale changed) DOES the per-leaf slice-redraw', () => {
    const { renderer, shape, setScale } = mountWithViewportDepShape(false);
    const before = shape.updateCount;

    // Zoom: viewport dirty, scale changes.
    setScale(2);
    renderer.update(viewportDirty());

    expect(shape.updateCount).toBeGreaterThan(before);
  });

  it('PAN (scale unchanged) does NOT re-bake cached-shadow textures', () => {
    const { renderer, shape, setScale } = mountWithViewportDepShape(true);

    setScale(1);
    renderer.update(viewportDirty());

    expect(shape.refreshCacheCount).toBe(0);
  });

  it('ZOOM (scale changed) re-bakes cached-shadow textures', () => {
    const { renderer, shape, setScale } = mountWithViewportDepShape(true);

    setScale(2);
    renderer.update(viewportDirty());

    expect(shape.refreshCacheCount).toBeGreaterThan(0);
  });

  it('repeated PANs at the same scale stay no-op even after a prior zoom', () => {
    const { renderer, shape, setScale } = mountWithViewportDepShape(false);

    // First zoom 1 → 1.5 redraws.
    setScale(1.5);
    renderer.update(viewportDirty());
    const afterZoom = shape.updateCount;
    expect(afterZoom).toBeGreaterThan(0);

    // Subsequent pans at scale 1.5 do nothing more.
    renderer.update(viewportDirty());
    renderer.update(viewportDirty());
    expect(shape.updateCount).toBe(afterZoom);
  });
});
