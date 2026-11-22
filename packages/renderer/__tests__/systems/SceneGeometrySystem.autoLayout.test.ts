import { geometryTestScene } from './_geometryTestScene';
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { createInstanceNode, type NodeComponents } from '@repo/engine/nodes';
import {
  componentLayerId,
  createInstanceTreeWorkBudget,
} from '@repo/engine/scene';
import { createTestNode as createNode } from '@repo/engine/testing';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexLayout,
} from '@repo/engine/layout';
import {
  SceneGeometryProjection,
  SceneGeometrySystem,
} from '../../src/systems/SceneGeometryProjection';
import {
  graphGeometryRead,
  writeGeometryPlan,
} from '../../src/systems/sceneGeometry/readPlan';
import type { DirtyFlags } from '../../src/types';
import { setActiveTextLayoutSource } from '../../src/render-core/readback/activeTextLayoutSource';
import { setActiveTextLayoutMetricsProvider } from '../../src/text-metrics';
import type { TextLayoutMetricsProvider } from '../../src/text-metrics/types';
import { clearTextIntrinsicMetricsCache } from '../../src/systems/sceneGeometry/textIntrinsicSize';
import type { LayoutResult } from '../../src/shapes/text/types';
import { effectiveSceneGraph, resolvedInstanceGeometryGraph } from '../../src/rendering/helpers/effectiveSceneGraph';

function makeContext(
  g: ReturnType<typeof createStandaloneSceneGraph>,
  options: { readonly resolveComponents?: boolean } = {},
) {
  // Minimal SharedEngineContext stub — only what SceneGeometrySystem touches.
  // Use the graph itself as the source of truth, and route updates back through it.
  return {
    localScene: geometryTestScene(g),
    state: {
      getGraph: () => g,
      ...(options.resolveComponents
        ? {
            getActivePageId: () => 'page',
            getComponentIndex: () => createTestComponentIndex(g),
          }
        : {}),
      getEditingState: () => ({ nodeId: null }),
      commitEphemeral: (write: () => void) => write(),
      updateComponent: (id: string, key: never, partial: never) =>
        g.updateComponent(id, key, partial),
    },
  } as never;
}

function emptyDirty(): DirtyFlags {
  return {
    isEmpty: true,
    nodes: new Set<string>(),
    nodeTouches: new Map<string, Set<keyof NodeComponents>>(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
  };
}

const SYSTEM_LAYOUT: FlexLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
};

describe('SceneGeometrySystem dependency graph lifecycle', () => {
  it('resolves instance geometry with a local override without materializing the page', () => {
    const graph = createStandaloneSceneGraph();
    const variant = createNode('frame', { componentVariant: { coordinates: {} } });
    const set = createNode('frame', {
      componentSet: { defaultVariantId: variant.id, variantAxes: [] },
    });
    const instance = createInstanceNode({
      transform: variant.components.transform,
      componentSetId: set.id,
      variantId: variant.id,
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(instance);
    const local = geometryTestScene(graph);
    const drag = local.forOwner('drag');
    drag.overrideNode(instance.id, { transform: { x: 42 } });
    drag.addGhost(createNode('rect'), null);
    const effective = effectiveSceneGraph(graph, local);
    const allNodes = vi.spyOn(effective, 'getAllNodes');
    const geometry = resolvedInstanceGeometryGraph({
      pageId: 'page',
      graph: effective,
      components: createTestComponentIndex(graph),
    });
    expect(geometry.getNode(instance.id)?.components.transform.x).toBe(42);
    expect(geometry.rejectedInstanceId()).toBeUndefined();
    expect(effective.getNodeCount?.()).toBe(4);
    expect(allNodes).not.toHaveBeenCalled();
  });

  it('reads ordinary geometry without enumerating the page for an instance budget', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect');
    graph.addNode(rect);
    const components = createTestComponentIndex(graph);
    const allNodes = vi.spyOn(graph, 'getAllNodes');
    const view = resolvedInstanceGeometryGraph({ pageId: 'page', graph, components });
    expect(view.getNode(rect.id)).toBe(graph.getNode(rect.id));
    expect(view.getNode('missing')).toBeUndefined();
    expect(allNodes).not.toHaveBeenCalled();
  });

  it('reuses dependencies for transform writes and rebuilds after a topology change', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame');
    frame.id = 'frame';
    g.addNode(frame);
    const readChildren = vi.spyOn(g, 'getChildIds');
    const system = new SceneGeometrySystem(
      new SceneGeometryProjection({
        stages: [{ name: 'no-op', project: () => new Map() }],
      }),
    );
    system.init(makeContext(g));
    system.update(emptyDirty());
    const initialReads = readChildren.mock.calls.length;
    expect(initialReads).toBeGreaterThan(0);

    g.updateComponent(frame.id, 'transform', { x: 10 });
    const moved = emptyDirty();
    moved.nodes.add(frame.id);
    moved.nodeTouches.set(frame.id, new Set(['transform']));
    system.update(moved);
    expect(readChildren.mock.calls.length).toBe(initialReads);

    const child = createNode('rect');
    g.addNode(child, frame.id);
    const added = emptyDirty();
    added.nodes.add(child.id);
    system.update(added);
    expect(readChildren.mock.calls.length).toBeGreaterThan(initialReads);
    const afterAddition = readChildren.mock.calls.length;

    g.updateComponent(frame.id, 'children', { flexLayout: SYSTEM_LAYOUT });
    const layout = emptyDirty();
    layout.nodes.add(frame.id);
    layout.nodeTouches.set(frame.id, new Set(['children']));
    system.update(layout);
    expect(readChildren.mock.calls.length).toBeGreaterThan(afterAddition);

    const other = createNode('frame');
    other.id = 'other';
    g.addNode(other);
    g.batchUpdate(() => {
      g.moveNode(child.id, other.id);
      g.updateComponent(child.id, 'transform', { x: 20 });
    });
    const beforeReparentProjection = readChildren.mock.calls.length;
    const reparented = emptyDirty();
    reparented.nodes.add(child.id);
    reparented.nodeTouches.set(child.id, new Set(['transform']));
    system.update(reparented);
    expect(readChildren.mock.calls.length).toBeGreaterThan(
      beforeReparentProjection,
    );
    system.destroy();
  });

  it.each(['reparent', 'absolute'] as const)(
    'shrinks the departed Hug parent after a flow departure via %s',
    (departure) => {
      const g = createStandaloneSceneGraph();
      const layout = {
        ...SYSTEM_LAYOUT,
        sizing: { horizontal: 'hug', vertical: 'hug' },
        distribution: { mode: 'packed', gap: 10 },
        padding: { top: 10, right: 10, bottom: 10, left: 10 },
      } as const;
      const first = createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 60, rotation: 0 },
        children: { clipContent: false, flexLayout: layout },
      });
      first.id = 'first';
      g.addNode(first);
      const second = createNode('frame', {
        transform: { x: 300, y: 0, width: 80, height: 70, rotation: 0 },
        children: {
          clipContent: false,
          flexLayout: { ...layout, direction: 'vertical' },
        },
      });
      second.id = 'second';
      g.addNode(second);
      for (const [parentId, width, height] of [
        [first.id, 80, 40],
        [second.id, 60, 50],
      ] as const) {
        g.addNode(
          createNode('rect', {
            transform: { x: 10, y: 10, width, height, rotation: 0 },
          }),
          parentId,
        );
      }
      const child = createNode('rect', {
        transform: { x: 180, y: 150, width: 40, height: 30, rotation: 0 },
        layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
      });
      child.id = 'child';
      g.addNode(child);
      const system = new SceneGeometrySystem();
      system.init(makeContext(g));
      const width = (id: string) =>
        geometryTestScene(g).getEffectiveNode(id)!.components.transform.width;
      const reparent = (parentId: string | null) => {
        g.batchUpdate(() => {
          g.moveNode(child.id, parentId);
          g.updateComponent(child.id, 'transform', { x: 100, y: 10 });
        });
        const moved = emptyDirty();
        moved.nodes.add(child.id);
        moved.nodeTouches.set(child.id, new Set(['transform']));
        system.update(moved);
      };
      try {
        system.update(emptyDirty());
        expect(width(first.id)).toBe(100);
        reparent(first.id);
        expect(width(first.id)).toBe(150);
        if (departure === 'reparent') {
          reparent(second.id);
          expect(width(first.id)).toBe(100);
          expect(
            geometryTestScene(g).getEffectiveNode(second.id)!.components
              .transform.height,
          ).toBe(110);
          reparent(null);
          expect(
            geometryTestScene(g).getEffectiveNode(second.id)!.components
              .transform.height,
          ).toBe(70);
        } else {
          g.updateComponent(child.id, 'layoutChild', {
            participation: 'absolute',
          });
          const changed = emptyDirty();
          changed.nodes.add(child.id);
          changed.nodeTouches.set(child.id, new Set(['layoutChild']));
          system.update(changed);
          expect(width(first.id)).toBe(100);
        }
      } finally {
        system.destroy();
      }
    },
  );

  it('still reflows a fill child when a cached frame graph sees a width change', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
      children: { clipContent: false, flexLayout: SYSTEM_LAYOUT },
    });
    frame.id = 'frame';
    g.addNode(frame);
    const child = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 20, rotation: 0 },
      layoutChild: {
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    child.id = 'child';
    g.addNode(child, frame.id);
    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty());
    const before = geometryTestScene(g).getEffectiveNode(child.id)!.components
      .transform.width;

    g.updateComponent(frame.id, 'transform', { width: 300 });
    const resized = emptyDirty();
    resized.nodes.add(frame.id);
    resized.nodeTouches.set(frame.id, new Set(['transform']));
    system.update(resized);

    expect(
      geometryTestScene(g).getEffectiveNode(child.id)!.components.transform
        .width,
    ).toBeGreaterThan(before);
    system.destroy();
  });
});

describe('SceneGeometrySystem — slice children', () => {
  it('does not relocate slice nodes inside an auto-layout frame', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { flexLayout: SYSTEM_LAYOUT });

    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(rect, frame.id);
    const slice = createNode('slice', {
      transform: { x: 123, y: 456, width: 30, height: 30, rotation: 0 },
    });
    g.addNode(slice, frame.id);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty());

    const sliceAfter = geometryTestScene(g).getEffectiveNode(slice.id);
    expect(sliceAfter?.components.transform.x).toBe(123);
    expect(sliceAfter?.components.transform.y).toBe(456);
  });
});

describe('SceneGeometrySystem — same-frame convergence (§14.9)', () => {
  it('uses an instance effective root size when allocating its outer Flex siblings', () => {
    const g = createStandaloneSceneGraph();
    const set = createNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    g.addNode(set);
    const variant = createNode('frame', {
      componentVariant: { coordinates: {} },
      transform: { x: 0, y: 0, width: 40, height: 20, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...SYSTEM_LAYOUT,
          sizing: { horizontal: 'hug', vertical: 'hug' },
          padding: { top: 5, right: 5, bottom: 5, left: 5 },
        },
      },
    });
    variant.id = 'variant';
    g.addNode(variant, set.id);
    const sourceChild = createNode('rect', {
      transform: { x: 5, y: 5, width: 30, height: 10, rotation: 0 },
      componentLayer: { id: componentLayerId('source-child') },
    });
    sourceChild.id = 'source-child';
    g.addNode(sourceChild, variant.id);

    const outer = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...SYSTEM_LAYOUT,
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    });
    outer.id = 'outer';
    g.addNode(outer);
    const fill = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 20, rotation: 0 },
      layoutChild: {
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    fill.id = 'fill';
    g.addNode(fill, outer.id);
    const instance = createInstanceNode({
      transform: { x: 60, y: 0, width: 40, height: 20, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    instance.id = 'instance';
    instance.components.layoutChild = {
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    };
    instance.components.instanceOverrides = {
      properties: [
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'children',
            path: ['flexLayout', 'padding', 'left'],
          },
          value: { kind: 'value', value: 9 },
        },
      ],
    };
    g.addNode(instance, outer.id);

    const secondInstance = createInstanceNode({
      transform: { x: 0, y: 0, width: 40, height: 20, rotation: 0 },
      componentSetId: set.id,
      variantId: variant.id,
    });
    secondInstance.id = 'second-instance';
    g.addNode(secondInstance);
    const workBudget = createInstanceTreeWorkBudget();
    const geometryGraph = resolvedInstanceGeometryGraph({
      pageId: 'page',
      graph: g,
      components: createTestComponentIndex(g),
      workBudget,
    });

    expect(geometryGraph.getNode(instance.id)?.components.transform.width).toBe(
      44,
    );
    const afterFirstResolution = workBudget.remaining;
    expect(geometryGraph.getNode(instance.id)?.components.transform.width).toBe(
      44,
    );
    expect(workBudget.remaining).toBe(afterFirstResolution);
    expect(
      geometryGraph.getNode(secondInstance.id)?.components.transform.width,
    ).toBe(40);
    expect(workBudget.remaining).toBeLessThan(afterFirstResolution);
    expect(geometryGraph.rejectedInstanceId()).toBeUndefined();

    const rejectedGraph = resolvedInstanceGeometryGraph({
      pageId: 'page',
      graph: g,
      components: createTestComponentIndex(g),
      workBudget: createInstanceTreeWorkBudget(0),
    });
    expect(rejectedGraph.getNode(instance.id)).toMatchObject({
      id: instance.id,
      parentId: outer.id,
      components: {
        transform: expect.objectContaining({ width: 40, height: 20 }),
      },
    });
    expect(rejectedGraph.rejectedInstanceId()).toBe(instance.id);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g, { resolveComponents: true }));
    system.update(emptyDirty());

    expect(
      geometryTestScene(g).getEffectiveNode(fill.id)?.components.transform
        .width,
    ).toBe(46);
    expect(
      geometryTestScene(g).getEffectiveNode(instance.id)?.components.transform,
    ).toMatchObject({
      x: 56,
      width: 44,
    });
  });

  it('re-feeds reflowed child ids into THIS frame dirty set + nodeTouches', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { flexLayout: SYSTEM_LAYOUT });

    // Two children placed at the wrong positions — auto-layout will move them.
    const a = createNode('rect', {
      transform: { x: 999, y: 999, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(a, frame.id);
    const b = createNode('rect', {
      transform: { x: 888, y: 888, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(b, frame.id);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));

    const dirty = emptyDirty();
    system.update(dirty);

    // Each reflowed child must be re-fed into THIS frame's dirty set so
    // rendering.render(dirty) repaints it without a one-frame lag.
    expect(dirty.nodes.has(a.id)).toBe(true);
    expect(dirty.nodes.has(b.id)).toBe(true);
    // Precise component touch drives the transform-vs-geometry split.
    expect(dirty.nodeTouches.get(a.id)?.has('transform')).toBe(true);
    expect(dirty.nodeTouches.get(b.id)?.has('transform')).toBe(true);
  });

  it('does not add anything to a dirty set already carrying __all__', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { flexLayout: SYSTEM_LAYOUT });
    const child = createNode('rect', {
      transform: { x: 999, y: 999, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(child, frame.id);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));

    const dirty = emptyDirty();
    dirty.nodes.add('__all__');
    system.update(dirty);

    // __all__ already covers a full resync; nodeTouches must stay empty
    // (the DirtyTracker contract forbids touches alongside __all__).
    expect(dirty.nodeTouches.size).toBe(0);
    expect(dirty.nodes.has(child.id)).toBe(false);
  });

  it('merges transform into an existing nodeTouches entry for a reflowed child', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { flexLayout: SYSTEM_LAYOUT });
    const child = createNode('rect', {
      transform: { x: 999, y: 999, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(child, frame.id);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));

    const dirty = emptyDirty();
    dirty.nodes.add(child.id);
    dirty.nodeTouches.set(child.id, new Set<keyof NodeComponents>(['fills']));
    system.update(dirty);

    const touched = dirty.nodeTouches.get(child.id);
    expect(touched?.has('fills')).toBe(true);
    expect(touched?.has('transform')).toBe(true);
  });

  it('[AL-PROPERTY-002] settles on the second update: no writes, no new dirty ids (idempotent)', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { flexLayout: SYSTEM_LAYOUT });
    const child = createNode('rect', {
      transform: { x: 999, y: 999, width: 50, height: 50, rotation: 0 },
    });
    g.addNode(child, frame.id);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));

    // First frame: reflow writes + re-feed.
    system.update(emptyDirty());

    // Second frame on the settled graph: version gate may or may not skip, but
    // either way no transform should change and nothing new should be re-fed
    // for an already-settled position.
    const settled = geometryTestScene(g).getEffectiveNode(child.id)?.components
      .transform;
    const dirty2 = emptyDirty();
    system.update(dirty2);
    const after = geometryTestScene(g).getEffectiveNode(child.id)?.components
      .transform;

    expect(after?.x).toBe(settled?.x);
    expect(after?.y).toBe(settled?.y);
    expect(dirty2.nodes.size).toBe(0);
  });
});

describe('SceneGeometryProjection — wrapped alignment integration', () => {
  it('resolves wrapped lines and physical end alignment through the real pipeline', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 140, height: 1 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'end' },
          distribution: { mode: 'packed', gap: 10 },
          wrap: true,
          counterAxis: { mode: 'auto', gap: 10 },
          padding: { top: 10, right: 10, bottom: 10, left: 10 },
        },
      },
    });
    graph.addNode(frame);
    const firstTall = createNode('rect', {
      transform: { x: 500, y: 500, width: 60, height: 40 },
    });
    const firstShort = createNode('rect', {
      transform: { x: 500, y: 500, width: 50, height: 20 },
    });
    const secondTall = createNode('rect', {
      transform: { x: 500, y: 500, width: 70, height: 30 },
    });
    const secondPinned = createNode('rect', {
      transform: { x: 500, y: 500, width: 40, height: 10 },
    });
    for (const child of [firstTall, firstShort, secondTall, secondPinned]) {
      graph.addNode(child, frame.id);
    }

    const projection = new SceneGeometryProjection();
    const first = projection.project(graphGeometryRead(graph));
    expect(first.diagnostics).toEqual([]);
    writeGeometryPlan(graph, first.patches);

    expect(
      geometryTestScene(graph).getEffectiveNode(firstTall.id)?.components
        .transform,
    ).toMatchObject({
      x: 10,
      y: 10,
    });
    expect(
      geometryTestScene(graph).getEffectiveNode(firstShort.id)?.components
        .transform,
    ).toMatchObject({
      x: 80,
      y: 30,
    });
    expect(
      geometryTestScene(graph).getEffectiveNode(secondTall.id)?.components
        .transform,
    ).toMatchObject({
      x: 10,
      y: 60,
    });
    expect(
      geometryTestScene(graph).getEffectiveNode(secondPinned.id)?.components
        .transform,
    ).toMatchObject({
      x: 90,
      y: 80,
    });
    expect(
      geometryTestScene(graph).getEffectiveNode(frame.id)?.components.transform
        .height,
    ).toBe(100);

    const second = projection.project(graphGeometryRead(graph));
    expect(second.diagnostics).toEqual([]);
    expect(second.patches.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// L3-baseline — cross-axis baseline alignment, text-baseline plumbing
// ---------------------------------------------------------------------------

// Both text-layout seams are module-level singletons; clear them after every
// test so a registered stub can't leak into an unrelated test.
afterEach(() => {
  setActiveTextLayoutSource(null);
  setActiveTextLayoutMetricsProvider(null);
});

/**
 * A canonical-metrics fixture reporting a fixed first-line baseline (or `null`
 * = no line to report yet). `baselineFromTop` is read live so a test can flip
 * it between passes, the way a font arriving mid-session does.
 *
 * `logicalSize` deliberately equals the authored 50 × 30 box, so the intrinsic
 * SIZING stage has nothing to change and each assertion below is about the
 * BASELINE alone.
 */
function stubMetricsProvider(
  getBaseline: (nodeId: string) => number | null,
): TextLayoutMetricsProvider {
  return {
    internFont: () => 1,
    measureText: (request) => {
      const baselineFromTop = getBaseline(request.nodeId);
      return {
        revision: request.revision,
        logicalSize: { width: 50, height: 30 },
        firstLine:
          baselineFromTop === null ? null : { blockSize: 30, baselineFromTop },
      };
    },
  };
}

const BASELINE_LAYOUT: FlexLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  direction: 'horizontal',
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  alignment: { horizontal: 'start', vertical: 'baseline' },
  distribution: { mode: 'packed', gap: 0 },
  padding: { top: 0, right: 0, bottom: 0, left: 0 },
};

describe('SceneGeometrySystem — baseline cross-align', () => {
  it("reads a text child's baseline from canonical metrics, not layout-snapshot read-back", () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 100, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { flexLayout: BASELINE_LAYOUT });

    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 50, height: 30, rotation: 0 },
    });
    g.addNode(text, frame.id);
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 60, height: 50, rotation: 0 },
    });
    g.addNode(rect, frame.id);

    // The canonical measurement reports the first line's baseline at 20px.
    setActiveTextLayoutMetricsProvider(
      stubMetricsProvider((id) => (id === text.id ? 20 : null)),
    );
    // A read-back snapshot claiming a DIFFERENT baseline is installed at the
    // same time and must be ignored: sizing and baseline alignment come from
    // the metrics seam, positions from this one. If geometry ever reads this
    // again, the row lands at 50 - 5 = 45 and this test says so.
    setActiveTextLayoutSource({
      getLayoutSnapshot: (id) =>
        id === text.id
          ? ({
              lines: [
                { blockStart: 0, baseline: 5 } as LayoutResult['lines'][number],
              ],
              truncated: false,
              writingMode: 'horizontal-tb',
              inlineSize: 0,
              blockSize: 0,
            } satisfies LayoutResult)
          : null,
    });

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty());

    // Current Flex uses an 80%-height synthetic baseline for non-text items:
    // maxBaseline = max(text 20, rect 40) = 40.
    expect(
      geometryTestScene(g).getEffectiveNode(text.id)?.components.transform.y,
    ).toBe(20);
    expect(
      geometryTestScene(g).getEffectiveNode(rect.id)?.components.transform.y,
    ).toBe(0);
    expect(
      geometryTestScene(g).getEffectiveNode(text.id)!.components.transform.y +
        20,
    ).toBe(40);
  });

  it('FOUT uses a synthetic baseline, then re-aligns after the font lands and cache drop', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 100, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { flexLayout: BASELINE_LAYOUT });

    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 50, height: 30, rotation: 0 },
    });
    g.addNode(text, frame.id);
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 60, height: 50, rotation: 0 },
    });
    g.addNode(rect, frame.id);

    // Pass 1: the measurement reports no first line for the text node (its
    // font has not arrived) → there is no baseline, so the row bottom-aligns.
    let baseline: number | null = null;
    const provider = stubMetricsProvider((id) =>
      id === text.id ? baseline : null,
    );
    setActiveTextLayoutMetricsProvider(provider);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty());

    // With no measured line, current Flex uses its 80%-height synthetic
    // baseline: rect 40 - text 24 = y 16.
    expect(
      geometryTestScene(g).getEffectiveNode(text.id)?.components.transform.y,
    ).toBe(16);

    // Pass 2: the font lands. In production `fontPushChannel.onFontPushed`
    // drops the measurement cache at render-core's single font-registration
    // choke point; without that the cached "no line" answer would survive an
    // unchanged payload forever. Model exactly that, then re-feed the frame.
    baseline = 20;
    clearTextIntrinsicMetricsCache(provider);
    system.update({
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([frame.id]),
    });

    // The measured 20px baseline replaces the 16px synthetic one.
    expect(
      geometryTestScene(g).getEffectiveNode(text.id)?.components.transform.y,
    ).toBe(20);
  });

  it('uses only the Flex synthetic baseline when no canonical metrics authority is installed', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 100, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { flexLayout: BASELINE_LAYOUT });

    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 50, height: 30, rotation: 0 },
    });
    g.addNode(text, frame.id);
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 60, height: 50, rotation: 0 },
    });
    g.addNode(rect, frame.id);

    // A read-back snapshot is not a current-payload baseline authority.
    setActiveTextLayoutSource({
      getLayoutSnapshot: (id) =>
        id === text.id
          ? ({
              lines: [
                {
                  blockStart: 0,
                  baseline: 20,
                } as LayoutResult['lines'][number],
              ],
              truncated: false,
              writingMode: 'horizontal-tb',
              inlineSize: 0,
              blockSize: 0,
            } satisfies LayoutResult)
          : null,
    });

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty());

    expect(
      geometryTestScene(g).getEffectiveNode(text.id)?.components.transform.y,
    ).toBe(16);
  });
});

describe('SceneGeometryProjection — parent-allocated container sizes', () => {
  it.each(['fixed', 'hug'] as const)(
    'lays out Fill text against its allocated column width under a %s row',
    (rowSizing) => {
      const graph = createStandaloneSceneGraph();
      const hero = createNode('frame', {
        transform: { width: 1344, height: 100 },
        children: {
          clipContent: false,
          flexLayout: {
            ...SYSTEM_LAYOUT,
            sizing: { horizontal: rowSizing, vertical: 'hug' },
            distribution: { mode: 'packed', gap: 48 },
            padding: { top: 32, right: 32, bottom: 32, left: 32 },
          },
        },
      });
      graph.addNode(hero);
      const fill = {
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      } as const;
      const copy = createNode('frame', {
        transform: { width: 640, height: 100 },
        layoutChild: fill,
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction: 'vertical',
            distribution: { mode: 'packed', gap: 32 },
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
          },
        },
      });
      graph.addNode(copy, hero.id);
      const headline = createNode('text', {
        transform: { width: 500, height: 24 },
        layoutChild: fill,
      });
      headline.components.text!.autoResize = 'auto-height';
      graph.addNode(headline, copy.id);
      const button = createNode('frame', {
        transform: { width: 300, height: 56 },
      });
      graph.addNode(button, copy.id);
      const photo = createNode('frame', {
        transform: { width: 540, height: 620 },
        layoutChild: fill,
      });
      graph.addNode(photo, hero.id);

      const projection = new SceneGeometryProjection();
      const plan = projection.project(graphGeometryRead(graph));
      writeGeometryPlan(graph, plan.patches);

      expect(plan.diagnostics).toEqual([]);
      expect(graph.getNode(copy.id)?.components.transform.width).toBe(616);
      expect(graph.getNode(headline.id)?.components.transform.width).toBe(616);
      expect(graph.getNode(button.id)?.components.transform.width).toBe(300);
      expect(graph.getNode(photo.id)?.components.transform.width).toBe(616);
      expect(
        graph.getNode(copy.id)?.components.children?.flexLayout?.sizing,
      ).toEqual({ horizontal: 'hug', vertical: 'hug' });
      expect(projection.project(graphGeometryRead(graph)).patches.size).toBe(0);

      graph.updateComponent(hero.id, 'transform', { width: 1400 });
      const resized = projection.project(graphGeometryRead(graph), {
        invalidatedIds: [hero.id],
      });
      writeGeometryPlan(graph, resized.patches);
      expect(resized.diagnostics).toEqual([]);
      expect(graph.getNode(copy.id)?.components.transform.width).toBe(644);
      expect(graph.getNode(headline.id)?.components.transform.width).toBe(644);

      graph.moveNode(copy.id, null);
      const detached = projection.project(graphGeometryRead(graph), {
        invalidatedIds: [hero.id, copy.id],
      });
      writeGeometryPlan(graph, detached.patches);
      expect(detached.diagnostics).toEqual([]);
      expect(graph.getNode(copy.id)?.components.transform.width).toBe(300);
      expect(graph.getNode(headline.id)?.components.transform.width).toBe(300);
    },
  );
});

describe('SceneGeometryProjection — current Flex distribution', () => {
  it('projects automatic spacing from current authored state instead of the legacy mirror', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'around', gap: -25 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          strokesIncludedInLayout: true,
        },
      },
    });
    graph.addNode(frame);
    const first = createNode('rect', {
      transform: { x: 700, y: 0, width: 10, height: 10, rotation: 0 },
    });
    const second = createNode('rect', {
      transform: { x: 800, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(first, frame.id);
    graph.addNode(second, frame.id);

    const plan = new SceneGeometryProjection().project(
      graphGeometryRead(graph),
    );
    writeGeometryPlan(graph, plan.patches);

    expect(plan.diagnostics).toEqual([]);
    expect(
      geometryTestScene(graph).getEffectiveNode(first.id)?.components.transform
        .x,
    ).toBe(20);
    expect(
      geometryTestScene(graph).getEffectiveNode(second.id)?.components.transform
        .x,
    ).toBe(70);
    expect(
      geometryTestScene(graph).getEffectiveNode(frame.id)?.components.children
        ?.flexLayout?.distribution,
    ).toEqual({ mode: 'around', gap: -25 });
  });

  it.each([
    ['packed center overflow', 'packed', 'center', [-15, 65]],
    ['packed end overflow', 'packed', 'end', [-30, 50]],
    ['automatic overflow', 'between', 'end', [0, 70]],
  ] as const)(
    'projects %s through the public scene pipeline',
    (_case, distribution, alignment, expectedX) => {
      const graph = createStandaloneSceneGraph();
      const frame = createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
        children: {
          clipContent: false,
          flexLayout: {
            mode: 'flex',
            direction: 'horizontal',
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            alignment: { horizontal: alignment, vertical: 'start' },
            distribution: { mode: distribution, gap: 10 },
            wrap: false,
            counterAxis: { mode: 'auto' },
            stacking: 'last-on-top',
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
            strokesIncludedInLayout: true,
          },
        },
      });
      graph.addNode(frame);
      const first = createNode('rect', {
        transform: { x: 700, y: 0, width: 70, height: 10, rotation: 0 },
      });
      const second = createNode('rect', {
        transform: { x: 800, y: 0, width: 50, height: 10, rotation: 0 },
      });
      graph.addNode(first, frame.id);
      graph.addNode(second, frame.id);

      const plan = new SceneGeometryProjection().project(
        graphGeometryRead(graph),
      );
      writeGeometryPlan(graph, plan.patches);

      expect(plan.diagnostics).toEqual([]);
      expect(
        geometryTestScene(graph).getEffectiveNode(first.id)?.components
          .transform.x,
      ).toBe(expectedX[0]);
      expect(
        geometryTestScene(graph).getEffectiveNode(second.id)?.components
          .transform.x,
      ).toBe(expectedX[1]);
    },
  );
});
