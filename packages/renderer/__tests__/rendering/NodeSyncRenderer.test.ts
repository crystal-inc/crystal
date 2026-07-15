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
import { createDefaultFill, createDefaultStroke } from '@repo/paint';
import { NodeSyncRenderer, touchedFromOverride } from '../../src/rendering/NodeSyncRenderer';
import type { NodeComponentOverride, PresenceProvider } from '../../src/core/PresenceProvider';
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
    const r = new NodeSyncRenderer({ create: () => ({}) as never } as never);
    expect(r.getPageContainer('nope')).toBeUndefined();
  });

  it('getPixiApp returns null before init', () => {
    const r = new NodeSyncRenderer({ create: () => ({}) as never } as never);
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

describe('NodeSyncRenderer syncTree parenting', () => {
  it('parents a container child under the container shape even when the shape exposes no childContainer (section)', () => {
    // Sections (unlike frames) expose NO `childContainer` getter — the bulk
    // syncTree path must fall back to the section shape's OWN container, not
    // the section's parent container. With the wrong fallback the child lands
    // under the page root and its LOCAL coords are rendered as WORLD coords
    // (the mixed-1k showcase-section child painted at (120,40) instead of
    // (680,3580)). The incremental dirty path (`expectedParentContainer`)
    // already had the correct fallback — this pins the bulk path to match.
    const { renderer, graph } = mountRendererWithLocalScene();

    const section = createNode('section', {
      transform: { x: 560, y: 3540, width: 160, height: 120, rotation: 0 },
    });
    graph.addNode(section, null);
    const child = makeRect('section-child');
    graph.addNode({ ...child, parentId: section.id }, section.id);

    flushAll(renderer);

    const sectionShape = renderer.getShape(section.id) as unknown as FakeShape;
    const childShape = renderer.getShape(child.id) as unknown as FakeShape;
    expect(sectionShape).toBeDefined();
    expect(childShape).toBeDefined();
    expect(childShape.container.parent).toBe(sectionShape.container);
  });
});

describe('NodeSyncRenderer + LocalScene integration', () => {
  it('renders a ghost node added via localScene.addNode', () => {
    const { renderer, localScene } = mountRendererWithLocalScene();

    // Ghost lives only in LocalScene — the real SceneGraph never sees it.
    const ghost = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    localScene.forOwner('test').addGhost(ghost, null);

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

    localScene.forOwner('test').setHidden(real.id, true);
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
    localScene.forOwner('test').overrideNode(real.id, {
      transform: { x: 100, y: 0, width: 100, height: 50, rotation: 0 },
    });
    flushAll(renderer);

    // Graph stays untouched — LocalScene is a read-side overlay.
    expect(graph.getNode(real.id)!.components.transform.x).toBe(0);
    // The render-time view sees the override.
    const shape = renderer.getShape(real.id) as unknown as FakeShape;
    expect(shape.lastNode.components.transform.x).toBe(100);
  });

  // Phase-6 STEP-0 premise: a LocalScene COLLECTION override (fills / strokes /
  // effects) — not just transform — must render live through
  // `getEffectiveNodeForRender`. This is the gate for migrating the
  // fill/stroke/effect property SCRUBS onto the gesture LocalScene preview: if
  // the overlay dropped a collection override, a scrub whose preview didn't show
  // would ship. It doesn't — `getEffectiveNode` merges the fills/strokes/effects
  // component wholesale, and the renderer reads from it, so the shape paints the
  // overridden collection while the committed graph stays pristine.
  it('renders a LocalScene fills override live (collection component) — graph pristine', () => {
    const { renderer, graph, localScene } = mountRendererWithLocalScene();

    const real = makeRect('real-fills'); // makeRect carries NO committed fills
    graph.addNode(real);
    flushAll(renderer);

    const fill = createDefaultFill();
    localScene.forOwner('test').overrideNode(real.id, { fills: { fills: [fill] } });
    flushAll(renderer);

    const shape = renderer.getShape(real.id) as unknown as FakeShape;
    // The render-time node the shape drew carries the overridden fills.
    expect(shape.lastNode.components.fills).toEqual({ fills: [fill] });
    // The committed graph never gained fills — the overlay is read-side only.
    expect(graph.getNode(real.id)!.components.fills).toBeUndefined();
  });

  it('renders LocalScene strokes AND effects overrides live — graph pristine', () => {
    const { renderer, graph, localScene } = mountRendererWithLocalScene();

    const real = makeRect('real-collections');
    graph.addNode(real);
    flushAll(renderer);

    const stroke = createDefaultStroke();
    const effect = {
      type: 'dropShadow',
      visible: true,
      radius: 6,
      spread: 0,
    } as const;
    localScene.forOwner('test').overrideNode(real.id, {
      strokes: { strokes: [stroke] },
      effects: { effects: [effect] },
    });
    flushAll(renderer);

    const shape = renderer.getShape(real.id) as unknown as FakeShape;
    expect(shape.lastNode.components.strokes).toEqual({ strokes: [stroke] });
    expect(shape.lastNode.components.effects).toEqual({ effects: [effect] });
    // Committed graph pristine on both collections.
    expect(graph.getNode(real.id)!.components.strokes).toBeUndefined();
    expect(graph.getNode(real.id)!.components.effects).toBeUndefined();
  });

  // Phase-4 STEP-0 premise: a LocalScene `path` override (the vertex-drag preview
  // the migrated `PathEditInteraction` now writes) must render live through
  // `getEffectiveNodeForRender` — proof that path editing can preview off the
  // overlay WITHOUT touching the committed graph. `path` is non-transform, so it
  // auto-routes to the LocalScene backend; `getEffectiveNode` merges the whole
  // `path` component, the renderer reads from it, and the drawn node carries the
  // moved vertex while the committed graph keeps its original subPaths.
  it('renders a LocalScene path override live (vertex-drag preview) — graph pristine', () => {
    const { renderer, graph, localScene } = mountRendererWithLocalScene();

    const pathNode = createNode('path', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      path: {
        subPaths: [
          {
            vertices: [
              {
                x: 0,
                y: 0,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
              {
                x: 50,
                y: 50,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
            ],
            closed: false,
          },
        ],
        fillRule: 'nonzero',
      },
    });
    graph.addNode(pathNode);
    flushAll(renderer);

    // Move the first vertex to (20,10) — the FULL path component the gesture
    // sends, carrying the (unchanged) fillRule.
    localScene.forOwner('test').overrideNode(pathNode.id, {
      path: {
        subPaths: [
          {
            vertices: [
              {
                x: 20,
                y: 10,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
              {
                x: 50,
                y: 50,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
            ],
            closed: false,
          },
        ],
        fillRule: 'nonzero',
      },
    });
    flushAll(renderer);

    const shape = renderer.getShape(pathNode.id) as unknown as FakeShape;
    // The render-time node the shape drew carries the moved vertex.
    expect(shape.lastNode.components.path?.subPaths[0]?.vertices[0]).toMatchObject({ x: 20, y: 10 });
    // The committed graph keeps its original vertex — the overlay is read-side only.
    expect(graph.getNode(pathNode.id)!.components.path!.subPaths[0]!.vertices[0]).toMatchObject({
      x: 0,
      y: 0,
    });
  });
});

// ---------------------------------------------------------------------------
// Presence override merge (applyOverride) + touched derivation
// ---------------------------------------------------------------------------
//
// Presence overrides carry FULL component values (NodeComponentOverride =
// Partial<NodeComponents>). The renderer merge must apply ANY overridden
// component wholesale onto the effective node — not just transform/cornerRadius
// — and a `transform` override's WORLD x/y must still be converted to the
// node's parent-local frame. These drive the merge through the public update
// path (set local presence → update → read back `shape.lastNode`).

function presenceUpdate(
  renderer: NodeSyncRenderer,
  presence: PresenceProvider,
  nodeId: string,
  override: NodeComponentOverride,
): void {
  presence.setLocalPresence({
    gestureId: 'g',
    kind: 'drag',
    nodeIds: [nodeId],
    overrides: new Map([[nodeId, override]]),
  });
  renderer.update({ ...emptyDirty(), isEmpty: false, presence: true });
}

describe('NodeSyncRenderer applyOverride (presence merge)', () => {
  it('merges a non-transform scalar component (appearance opacity) verbatim', () => {
    const { renderer, graph, presence } = mountRendererWithLocalScene();
    const real = makeRect('r-appear');
    graph.addNode(real);
    flushAll(renderer);

    presenceUpdate(renderer, presence, real.id, {
      appearance: {
        opacity: 0.5,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });

    const shape = renderer.getShape(real.id) as unknown as FakeShape;
    expect(shape.lastNode.components.appearance.opacity).toBe(0.5);
    // Graph untouched — the override is a render-side overlay.
    expect(graph.getNode(real.id)!.components.appearance.opacity).toBe(1);
  });

  it('replaces a collection component (fills) wholesale', () => {
    const { renderer, graph, presence } = mountRendererWithLocalScene();
    const real = makeRect('r-fills');
    graph.addNode(real);
    flushAll(renderer);

    const fill = createDefaultFill();
    presenceUpdate(renderer, presence, real.id, { fills: { fills: [fill] } });

    const shape = renderer.getShape(real.id) as unknown as FakeShape;
    expect(shape.lastNode.components.fills).toEqual({ fills: [fill] });
    // makeRect carries no committed fills — the override introduced them.
    expect(graph.getNode(real.id)!.components.fills).toBeUndefined();
  });

  it('keeps the transform world→local x/y conversion (nested under a frame)', () => {
    const { renderer, graph, presence } = mountRendererWithLocalScene();

    const frame = makeFrame('f-parent');
    frame.components.transform.x = 200;
    frame.components.transform.y = 100;
    graph.addNode(frame);

    const child = makeRect('r-child', frame.id);
    graph.addNode(child, frame.id);
    flushAll(renderer);

    // Override x/y are WORLD; the frame sits at (200,100) so local = world − offset.
    presenceUpdate(renderer, presence, child.id, {
      transform: { x: 300, y: 140, width: 100, height: 50, rotation: 0 },
    });

    const shape = renderer.getShape(child.id) as unknown as FakeShape;
    expect(shape.lastNode.components.transform.x).toBe(100); // 300 − 200
    expect(shape.lastNode.components.transform.y).toBe(40); //  140 − 100
    expect(shape.lastNode.components.transform.width).toBe(100);
    expect(shape.lastNode.components.transform.height).toBe(50);
  });

  it('merges transform AND a non-transform component in one override', () => {
    const { renderer, graph, presence } = mountRendererWithLocalScene();
    const real = makeRect('r-both'); // at root → parent offset {0,0}
    graph.addNode(real);
    flushAll(renderer);

    presenceUpdate(renderer, presence, real.id, {
      transform: { x: 25, y: 60, width: 100, height: 50, rotation: 0 },
      appearance: {
        opacity: 0.2,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
    });

    const shape = renderer.getShape(real.id) as unknown as FakeShape;
    expect(shape.lastNode.components.transform.x).toBe(25);
    expect(shape.lastNode.components.transform.y).toBe(60);
    expect(shape.lastNode.components.appearance.opacity).toBe(0.2);
  });
});

describe('touchedFromOverride', () => {
  it('returns EXACTLY the overridden component keys', () => {
    const override: NodeComponentOverride = {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      fills: { fills: [] },
    };
    expect(touchedFromOverride(override)).toEqual(new Set(['transform', 'fills']));
  });

  it('single-key override → single-element set', () => {
    const override: NodeComponentOverride = {
      cornerRadius: { cornerRadius: 8 },
    };
    expect(touchedFromOverride(override)).toEqual(new Set(['cornerRadius']));
  });

  it('empty override → empty set', () => {
    expect(touchedFromOverride({})).toEqual(new Set());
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
  readonly container: {
    children: never[];
    parent: null;
    addChild(): void;
    destroy(): void;
  };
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
  (
    harness.provider as unknown as {
      getViewport: () => { x: number; y: number; scale: number };
    }
  ).getViewport = () => ({ x: 0, y: 0, scale });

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
