import { describe, it, expect, vi, afterEach } from 'vitest';
import { WorldTransformCache } from '@repo/engine/geometry';
import {
  LocalScene,
  componentLayerId,
  type ComponentIndexChange,
  type ComponentIndexReader,
  type LocalSceneChange,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { ContainerLabelPreparation } from '../../../src/render-core/chrome/ContainerLabelPreparation';
import { ArrivalStaging } from '../../../src/core/arrivalStaging/ArrivalStaging';
import {
  prepareContainerLabels,
  layoutPreparedContainerLabels,
} from '../../../src/rendering/helpers/containerLabelLayout';
import * as instanceProjectionModule from '../../../src/rendering/helpers/effectiveSceneGraph';
import * as worldBoxModule from '../../../src/rendering/helpers/effectiveWorldBox';
import {
  effectiveInstanceRootGraph,
  effectiveSceneGraph,
} from '../../../src/rendering/helpers/effectiveSceneGraph';
import { collectContainerLabelsChrome } from '../../../src/render-core/chrome/collectContainerLabelsChrome';
import type { Point } from '@repo/engine/geometry';
import type { BaseNode } from '@repo/engine/nodes';
import type {
  BoxLabelPlacement,
  BoxLabelBounds,
} from '../../../src/rendering/helpers/boxLabelPlacement';
import { emptyComponentIndex } from '../../_sceneSelection';
import { dragPresenceMany, boxGesturePresence } from '../../_gesturePresence';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import type { CanvasStateProvider } from '../../../src/types';
import type {
  GesturePresence,
  PresenceProvider,
} from '../../../src/core/PresenceProvider';
import { assertChromeCleanup } from './_chromeCleanupAssertions';

// Unused context channels are intentionally absent in this owner-only fixture.
function partialMock<T>(value: Partial<T>): T {
  return value as T;
}

// A label is drawn from its layer's name and kind. A repaint leaves it standing,
// with the layer it holds as that was painted before.
function withoutPaint<Label extends { readonly node: BaseNode }>(label: Label) {
  const { node } = label;
  return {
    ...label,
    node: { ...node, components: { ...node.components, fills: undefined } },
  };
}

// Equivalent canonical affine compositions can differ below a billionth of a
// world unit. Keep label identity/order/policy exact and tolerate only geometry.
function closePoint(point: Point) {
  return { x: expect.closeTo(point.x, 9), y: expect.closeTo(point.y, 9) };
}
function closePlacement(placement: BoxLabelPlacement) {
  return {
    ...placement,
    anchor: closePoint(placement.anchor),
    tangent: closePoint(placement.tangent),
    normal: closePoint(placement.normal),
    edgeLength: expect.closeTo(placement.edgeLength, 9),
    angleRad: expect.closeTo(placement.angleRad, 9),
  };
}
function closeBounds(bounds: BoxLabelBounds) {
  return {
    ...bounds,
    quad: bounds.quad.map(closePoint),
    aabb: {
      x: expect.closeTo(bounds.aabb.x, 9),
      y: expect.closeTo(bounds.aabb.y, 9),
      width: expect.closeTo(bounds.aabb.width, 9),
      height: expect.closeTo(bounds.aabb.height, 9),
    },
  };
}

function fixture() {
  const graph = createStandaloneSceneGraph();
  const section = createTestNode('section', {
    transform: {
      x: 10.25,
      y: 15.75,
      width: 800,
      height: 500,
      rotation: 8,
      skew: 4,
    },
  });
  graph.addNode(section);
  const frame = createTestNode('frame', {
    transform: { x: 42, y: 33, width: 180, height: 90, rotation: 20, skew: 12 },
  });
  graph.addNode(frame, section.id);
  const hiddenNested = createTestNode('frame', {
    transform: { x: 20, y: 40, width: 110, height: 70 },
  });
  graph.addNode(hiddenNested, frame.id);
  const backdrop = createTestNode('frame', {
    transform: { x: 600, y: 200, width: 200, height: 100 },
  });
  graph.addNode(backdrop);
  const collapsed = createTestNode('frame', {
    transform: { x: 900, y: 600, width: 0, height: 0 },
  });
  graph.addNode(collapsed);
  const rects = Array.from({ length: 49 }, (_, i) => {
    const node = createTestNode('rect', {
      transform: { x: i * 5, y: 700, width: 20, height: 30 },
    });
    graph.addNode(node);
    return node.id;
  });
  const live: {
    presence: GesturePresence | null;
    components: ComponentIndexReader;
  } = { presence: null, components: emptyComponentIndex };
  const ctx = partialMock<SharedEngineContext>({
    state: partialMock<CanvasStateProvider>({
      getGraph: () => graph,
      getActivePageId: () => 'page',
      getComponentIndex: () => live.components,
    }),
    localScene: new LocalScene(graph),
    presence: partialMock<PresenceProvider>({
      getLocalPresence: () => live.presence,
    }),
    worldTransformCache: new WorldTransformCache(),
  });
  const owner = new ContainerLabelPreparation(ctx);
  function oracle() {
    const projected = effectiveInstanceRootGraph({
      pageId: 'page',
      graph: effectiveSceneGraph(graph, ctx.localScene),
      components: live.components,
    });
    return {
      graph: projected,
      labels: prepareContainerLabels({
        graph: projected,
        presence: ctx.presence,
        worldTransformCache: ctx.worldTransformCache,
      }),
    };
  }
  function equalOracle() {
    const actual = owner.read(),
      expected = oracle();
    expect(actual.labels.map(withoutPaint)).toEqual(
      expected.labels.map(withoutPaint).map((label) => ({
        ...label,
        area: expect.closeTo(label.area, 9),
        placement: closePlacement(label.placement),
      })),
    );
    const layout = {
      presence: ctx.presence,
      worldTransformCache: ctx.worldTransformCache,
      viewport: { x: 123, y: 23, scale: 0.8 },
      selectedIds: new Set([section.id]),
      hoveredId: backdrop.id,
      colors: {
        ordinary: { idle: 1, active: 2 },
        component: { idle: 3, active: 4 },
      },
      pill: { background: 5, border: 6, ink: 7 },
      measure: (text: string, size: number) => ({
        width: text.length * size * 0.6,
        height: size,
      }),
    };
    expect(
      layoutPreparedContainerLabels(actual.labels, {
        ...layout,
        graph: actual.graph,
      }),
    ).toEqual(
      layoutPreparedContainerLabels(expected.labels, {
        ...layout,
        graph: expected.graph,
      }).map((label) => ({
        ...label,
        placement: closePlacement(label.placement),
        bounds: closeBounds(label.bounds),
      })),
    );
    return actual;
  }
  return {
    graph,
    section,
    frame,
    hiddenNested,
    backdrop,
    collapsed,
    rects,
    live,
    ctx,
    owner,
    oracle,
    equalOracle,
  };
}
describe('label source/pose prototype', () => {
  afterEach(() => vi.restoreAllMocks());
  it('reuses disjoint rect presence and projects own or ancestor affine label poses', () => {
    const f = fixture();
    const first = f.equalOracle();
    expect(first.labels.map((l) => l.id)).not.toContain(f.hiddenNested.id);
    const sceneWalk = vi.spyOn(f.graph, 'getAllNodes');
    for (const ids of [[f.rects[0]!], f.rects]) {
      f.live.presence = dragPresenceMany(
        f.graph,
        ids.map((nodeId) => ({ nodeId, x: 101.25, y: 78.75 })),
      );
      const keys = vi
        .spyOn(f.live.presence.overrides, 'keys')
        .mockImplementation(() => {
          throw Error('enumerated moved roots');
        });
      expect(f.owner.read()).toBe(first);
      expect(sceneWalk).not.toHaveBeenCalled();
      keys.mockRestore();
      f.equalOracle();
      sceneWalk.mockClear();
    }
    f.live.presence = null;
    expect(f.owner.read()).toBe(first);
    sceneWalk.mockRestore();
    f.live.presence = dragPresenceMany(f.graph, [
      { nodeId: f.frame.id, x: 123.125, y: 143.375 },
    ]);
    f.equalOracle();
    // Sparse ancestor rotation carries descendants through the existing exact affine oracle.
    f.live.presence = boxGesturePresence('rotate', f.section.id, {
      x: 10.25,
      y: 15.75,
      rotation: 33,
      skew: 6,
    });
    f.equalOracle();
    f.live.presence = {
      ...boxGesturePresence('resize', f.section.id, {
        x: 25,
        y: 19,
        width: 1200,
        height: 250,
        rotation: 44,
        skew: 20,
      }),
      kind: 'local-transform',
    };
    f.equalOracle();
    f.live.presence = dragPresenceMany(
      f.graph,
      [f.section.id, f.frame.id, f.backdrop.id, ...f.rects].map((nodeId) => ({
        nodeId,
        x: 101.125,
        y: 203.875,
      })),
    );
    f.equalOracle();
    f.live.presence = null;
    f.equalOracle();
    f.owner.dispose();
  });
  it('observes component source changes and conservative unresolved nonnotify readers', () => {
    const f = fixture();
    const instance = createTestNode('frame', {
      instance: { componentSetId: 'missing', variantId: 'variant' },
    });
    f.graph.addNode(instance);
    const unresolved = f.owner.read();
    expect(f.owner.read()).not.toBe(unresolved);
    const missingSubscription = {
      ...emptyComponentIndex,
      subscribeComponentIndex: vi.fn<() => () => void>(),
    };
    f.live.components = missingSubscription;
    const withoutStop = f.owner.read();
    expect(f.owner.read()).not.toBe(withoutStop);
    let callback: () => void = () => {};
    const unsubscribe = vi.fn();
    const subscribed = {
      ...emptyComponentIndex,
      subscribeComponentIndex: (cb: () => void) => {
        callback = cb;
        return unsubscribe;
      },
    };
    f.live.components = subscribed;
    const ready = f.owner.read();
    expect(f.owner.read()).toBe(ready);
    callback();
    expect(f.owner.read()).not.toBe(ready);
    const set = {
      ...createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'missing',
    };
    const variant = {
      ...createTestNode('frame', {
        componentVariant: { coordinates: {} },
        transform: { width: 500, height: 400 },
      }),
      id: 'variant',
    };
    const layer = createTestNode('rect', {
      componentLayer: { id: componentLayerId('child') },
    });
    f.graph.addNode(set);
    f.graph.addNode(variant, set.id);
    f.graph.addNode(layer, variant.id);
    f.live.components = createTestComponentIndex(f.graph, 'page');
    f.equalOracle();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    const current = f.owner.read();
    callback();
    expect(f.owner.read().labels).toEqual(current.labels);
    f.owner.dispose();
    f.owner.dispose();
    expect(() => f.owner.read()).toThrow('Disposed');
  });
  it('preserves label layout through viewport, hierarchy and collapsed changes', () => {
    const f = fixture();
    const source = f.owner.read();
    for (const scale of [0.1, 0.5, 1, 2])
      for (const theme of ['light', 'dark'] as const) {
        const inputs = {
          graph: source.graph,
          presence: f.ctx.presence,
          worldTransformCache: f.ctx.worldTransformCache,
          viewport: { x: 81.25, y: 21.125, scale },
          selectedIds: new Set([f.section.id]),
          hoveredId: f.backdrop.id,
          theme,
          selectionColor: 0x1336c4ff,
          measure: (text: string, size: number) => ({
            width: text.length * size * 0.73,
            height: size,
          }),
        };
        const expected = f.oracle();
        expect(collectContainerLabelsChrome(inputs, source.labels)).toEqual(
          collectContainerLabelsChrome(
            { ...inputs, graph: expected.graph },
            expected.labels,
          ),
        );
      }
    const owned = f.ctx.localScene.forOwner(Symbol('hierarchy'));
    owned.reparent(f.hiddenNested.id, f.section.id);
    expect(f.equalOracle().labels.map((l) => l.id)).toContain(
      f.hiddenNested.id,
    );
    owned.setHidden(f.backdrop.id, true);
    expect(f.equalOracle().labels.map((l) => l.id)).not.toContain(
      f.backdrop.id,
    );
    const ghost = createTestNode('frame', {
      transform: { x: 44, y: 18, width: 120, height: 20 },
    });
    owned.addGhost(ghost, f.section.id);
    expect(f.equalOracle().labels.map((l) => l.id)).toContain(ghost.id);
    owned.clear();
    expect(f.equalOracle().labels).toEqual(source.labels);
    const first = f.equalOracle();
    expect(first.labels).toEqual(source.labels);
    f.live.presence = {
      ...boxGesturePresence('resize', f.collapsed.id, {
        width: 200,
        height: 100,
      }),
      kind: 'local-transform',
    };
    const expanded = f.equalOracle();
    expect(expanded.labels.map((l) => l.id)).toContain(f.collapsed.id);
    f.live.presence = null;
    f.equalOracle();
    const version = f.graph.getVersion();
    const preview = f.ctx.localScene.forOwner(Symbol('labels'));
    preview.overrideNode(f.backdrop.id, {
      transform: { width: 33, height: 29, x: 43, y: 92 },
    });
    expect(f.graph.getVersion()).toBe(version);
    f.equalOracle();
    preview.clear();
    expect(f.equalOracle().labels).toEqual(first.labels);
    f.graph.addNode(
      createTestNode('frame', {
        transform: { x: 40, y: 30, width: 200, height: 100 },
      }),
    );
    f.equalOracle();
    f.owner.dispose();
  });

  it('builds source ancestry once and projects overlapping changes once for 1,000 sections', () => {
    const depth = 1_000;
    const f = fixture();
    let parent: string | null = null;
    const ids: string[] = [];
    for (let i = 0; i < depth; i++) {
      const section = createTestNode('section', {
        transform: {
          x: 0.125,
          y: 0.25,
          width: 200,
          height: 100,
          rotation: 0,
        },
      });
      f.graph.addNode(section, parent);
      parent = section.id;
      ids.push(section.id);
    }
    const originalProjection =
      instanceProjectionModule.effectiveInstanceRootGraph;
    const graphs: ReturnType<typeof effectiveInstanceRootGraph>[] = [];
    const projectionSpy = vi
      .spyOn(instanceProjectionModule, 'effectiveInstanceRootGraph')
      .mockImplementation((input) => {
        const projected = originalProjection(input);
        vi.spyOn(projected, 'getParent');
        vi.spyOn(projected, 'getAllNodes');
        graphs.push(projected);
        return projected;
      });
    const boxSpy = vi.spyOn(worldBoxModule, 'effectiveWorldBox');
    const initial = f.owner.read();
    expect(boxSpy).toHaveBeenCalledTimes(depth + 4);
    const ownerGraph = graphs[0]!;
    // One eligibility parent read and one unique forest ascent read per label.
    // Never sum(label depth). The scan reads the concrete effective graph and
    // resolves only the nodes their type admits, so the nested frame the
    // type check refuses costs the resolved graph nothing.
    expect(ownerGraph.getParent).toHaveBeenCalledTimes(2 * (depth + 4));
    expect(ownerGraph.getAllNodes).not.toHaveBeenCalled();
    expect(initial.labels).toEqual(f.oracle().labels);
    boxSpy.mockClear();
    vi.mocked(ownerGraph.getParent).mockClear();
    vi.mocked(ownerGraph.getAllNodes).mockClear();
    f.live.presence = {
      gestureId: 'overlap',
      kind: 'local-transform',
      nodeIds: [ids[0]!, ids[depth / 2]!],
      overrides: new Map([
        [
          ids[0]!,
          {
            transform: {
              ...f.graph.getNode(ids[0]!)!.components.transform,
              x: 12.125,
              y: 22.75,
            },
          },
        ],
        [
          ids[depth / 2]!,
          {
            transform: {
              ...f.graph.getNode(ids[depth / 2]!)!.components.transform,
              x: 2.375,
              y: 8.625,
            },
          },
        ],
      ]),
    };
    const moved = f.owner.read();
    expect(boxSpy).toHaveBeenCalledTimes(depth);
    const projectedIds = boxSpy.mock.calls.map((call) => call[3]);
    expect(new Set(projectedIds).size).toBe(depth);
    expect(ownerGraph.getParent).not.toHaveBeenCalled();
    expect(ownerGraph.getAllNodes).not.toHaveBeenCalled();
    expect(moved.labels).toEqual(f.oracle().labels);
    boxSpy.mockClear();
    const overrideRead = vi
      .spyOn(f.live.presence.overrides, 'get')
      .mockImplementation(() => {
        throw Error('rescanned immutable presence');
      });
    expect(f.owner.read()).toBe(moved);
    expect(overrideRead).not.toHaveBeenCalled();
    expect(boxSpy).not.toHaveBeenCalled();
    overrideRead.mockRestore();
    projectionSpy.mockRestore();
    boxSpy.mockRestore();
    f.owner.dispose();
  });
  it('ignores late LocalScene/component notifications after swap and disposes every active subscription once', () => {
    const f = fixture();
    const local: ((change: LocalSceneChange) => void)[] = [],
      component: (() => void)[] = [],
      localDispose = vi.fn(),
      firstDispose = vi.fn(),
      secondDispose = vi.fn();
    vi.spyOn(f.ctx.localScene, 'subscribe').mockImplementation((cb) => {
      local.push(cb);
      return localDispose;
    });
    const reader = (dispose: () => void) => ({
      ...emptyComponentIndex,
      subscribeComponentIndex: (cb: () => void) => {
        component.push(cb);
        return dispose;
      },
    });
    f.live.components = reader(firstDispose);
    f.owner.read();
    f.live.components = reader(secondDispose);
    const current = f.owner.read();
    expect(firstDispose).toHaveBeenCalledTimes(1);
    component[0]!();
    expect(f.owner.read()).toBe(current);
    component[1]!();
    expect(f.owner.read()).not.toBe(current);
    f.ctx.localScene = new LocalScene(f.graph);
    const changed = f.owner.read();
    // Both subscriptions to the replaced overlay are released, once each.
    expect(localDispose).toHaveBeenCalledTimes(local.length);
    for (const notify of local)
      notify({ revision: 1, owner: null, kind: 'override', affectedIds: [] });
    expect(f.owner.read()).toBe(changed);
    f.owner.dispose();
    f.owner.dispose();
    expect(secondDispose).toHaveBeenCalledTimes(1);
    for (const notify of component) notify();
    expect(() => f.owner.read()).toThrow('Disposed');
  });
});

describe('label topology follows changes, not the page', () => {
  it('hides labels on the first frame of departure and restores them on release without reposing', () => {
    const f = fixture();
    const staging = new ArrivalStaging({
      getGraph: () => f.graph,
      getActivePageId: () => 'page',
      isEmitted: () => true,
      canAdmit: () => true,
      getEditingNodeId: () => null,
      isGestureActive: () => true,
      isGeometrySettled: () => true,
      requestFrame: () => {},
      markNodesDirty: () => {},
    });
    Object.assign(f.ctx, { staging });
    try {
      const before = f.owner.read();
      const boxes = vi.spyOn(worldBoxModule, 'effectiveWorldBox');
      const departure = staging.port.beginDeparture({
        pageId: 'page',
        rootIds: [f.section.id],
      });
      expect(f.owner.read().labels).toEqual(
        before.labels.filter(({ id }) => !staging.isStaged(id)),
      );
      departure.end();
      expect(f.owner.read().labels).toBe(before.labels);
      expect(boxes).not.toHaveBeenCalled();
    } finally {
      f.owner.dispose();
      staging.dispose();
      f.graph.destroy();
    }
  });

  it('keeps its labels while content lands inside a frame, and names a frame that lands on the page', () => {
    const f = fixture();
    const arriving = new Set<string>();
    let arrivals = 0;
    Object.assign(f.ctx, {
      staging: {
        get revision() {
          return arrivals;
        },
        get arrivalRevision() {
          return arrivals;
        },
        isStaged: (id: string) => arriving.has(id),
        isArriving: (id: string) => arriving.has(id),
      },
    });
    const land = (parentId: string | null) => {
      const node = createTestNode('frame', {
        transform: { x: 10, y: 10, width: 300, height: 200 },
      });
      f.graph.addNode(node, parentId);
      arriving.add(node.id);
      arrivals += 1;
      return node.id;
    };
    const reveal = () => {
      arriving.clear();
      arrivals += 1;
    };
    try {
      const before = f.owner.read();
      // A frame hides the labels of what is in it, landed or not.
      land(f.backdrop.id);
      expect(f.owner.read()).toBe(before);
      reveal();
      expect(f.owner.read()).toBe(before);
      const onPage = land(null);
      expect(f.owner.read()).toBe(before);
      reveal();
      expect(f.owner.read().labels.map(({ id }) => id)).toContain(onPage);
      f.equalOracle();
      // Taken off the canvas again, it takes its label with it.
      arriving.add(onPage);
      arrivals += 1;
      expect(f.owner.read().labels.map(({ id }) => id)).not.toContain(onPage);
    } finally {
      f.owner.dispose();
      f.graph.destroy();
    }
  });

  it('removes a labelled subtree while keeping the surviving label poses', () => {
    const f = fixture();
    try {
      const before = f.owner.read();
      expect(before.labels.some(({ id }) => id === f.section.id)).toBe(true);
      const boxes = vi.spyOn(worldBoxModule, 'effectiveWorldBox');
      f.graph.removeNode(f.section.id);
      expect(f.owner.read().labels.map(({ id }) => id)).toEqual(
        before.labels
          .filter(({ id }) => f.graph.getNode(id) !== undefined)
          .map(({ id }) => id),
      );
      expect(boxes).not.toHaveBeenCalled();
      f.equalOracle();
    } finally {
      f.owner.dispose();
      f.graph.destroy();
    }
  });

  afterEach(() => vi.restoreAllMocks());
  it('applies committed and overlay edits without walking the page', () => {
    const f = fixture();
    f.equalOracle();
    const sceneWalk = vi.spyOn(f.graph, 'getAllNodes');
    const boxes = vi.spyOn(worldBoxModule, 'effectiveWorldBox');
    // The ids the owner re-posed for one read, checked against the oracle.
    const reposed = () => {
      boxes.mockClear();
      sceneWalk.mockClear();
      const value = f.owner.read();
      const ids = new Set(boxes.mock.calls.map((call) => call[3]));
      expect(sceneWalk).not.toHaveBeenCalled();
      expect(f.equalOracle()).toBe(value);
      return { value, ids };
    };
    // A node no label depends on: the source stands, nothing is re-posed.
    const before = f.owner.read();
    f.graph.updateComponent(f.rects[3]!, 'transform', { x: 999 });
    f.graph.removeNode(f.rects[4]!);
    const unrelated = reposed();
    expect(unrelated.value).toBe(before);
    expect(unrelated.ids).toEqual(new Set());
    // A labelled frame's own edit re-poses its label and those below it only.
    f.graph.updateComponent(f.backdrop.id, 'transform', { width: 260 });
    expect(reposed().ids).toEqual(new Set([f.backdrop.id]));
    f.graph.updateComponent(f.section.id, 'transform', { x: 30 });
    expect(reposed().ids).toEqual(new Set([f.section.id, f.frame.id]));
    // A derived-background write (an overlay change with its ids) likewise.
    f.ctx.localScene
      .forOwner(Symbol('geometry'), { role: 'derived-background' })
      .overrideNode(f.backdrop.id, { transform: { height: 140 } });
    expect(reposed().ids).toEqual(new Set([f.backdrop.id]));
    // New fills leave a label where it is; more than that may move it.
    const posed = f.owner.read();
    const preview = f.ctx.localScene.forOwner(Symbol('preview'));
    preview.overrideNode(f.backdrop.id, { fills: { fills: [] } });
    const repainted = reposed();
    expect(repainted.value).toBe(posed);
    expect(repainted.ids).toEqual(new Set());
    preview.batch(() => {
      preview.overrideNode(f.backdrop.id, { fills: { fills: [] } });
      preview.overrideNode(f.backdrop.id, { transform: { width: 90 } });
    });
    expect(reposed().ids).toEqual(new Set([f.backdrop.id]));
    preview.clear();
    expect(reposed().ids).toEqual(new Set([f.backdrop.id]));
    // A new container joins the labels without a page walk.
    f.graph.addNode(
      createTestNode('frame', {
        transform: { x: 40, y: 30, width: 200, height: 100 },
      }),
    );
    expect(reposed().value.labels.length).toBe(before.labels.length + 1);
    f.owner.dispose();
  });
});

describe('labels over instances', () => {
  it('keep their topology when an instance leaves and follow a source edit', () => {
    const f = fixture();
    const set = {
      ...createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    };
    const variant = {
      ...createTestNode('frame', {
        componentVariant: { coordinates: {} },
        transform: { width: 300, height: 200 },
      }),
      id: 'variant',
    };
    f.graph.addNode(set);
    f.graph.addNode(variant, set.id);
    // Inside a frame, the instances carry no label of their own.
    const holder = createTestNode('frame', {
      transform: { x: 1000, y: 0, width: 1300, height: 300 },
    });
    f.graph.addNode(holder);
    const instances = [0, 1, 2].map((i) => {
      const node = createTestNode('frame', {
        instance: { componentSetId: 'set', variantId: 'variant' },
        transform: { x: i * 400, y: 0, width: 300, height: 200 },
      });
      f.graph.addNode(node, holder.id);
      return node.id;
    });
    const listeners = new Set<(change: ComponentIndexChange) => void>();
    const emit = (change: ComponentIndexChange) => {
      for (const listener of listeners) listener(change);
    };
    f.live.components = {
      ...createTestComponentIndex(f.graph, 'page'),
      subscribeComponentIndex: (
        listener: (change: ComponentIndexChange) => void,
      ) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } as ComponentIndexReader;
    f.equalOracle();
    const builds = vi.spyOn(
      f.owner as unknown as { buildTopology: () => unknown },
      'buildTopology',
    );
    f.graph.removeNode(instances[1]!);
    // As the registry reports a removal: the node and the sets above it.
    emit({
      pageId: 'page',
      nodeIds: new Set([instances[1]!]),
      componentSetIds: new Set(),
    });
    f.equalOracle();
    expect(builds).not.toHaveBeenCalled();
    // An edit of the source the instances draw from rebuilds.
    f.graph.updateComponent(variant.id, 'transform', { width: 360 });
    emit({
      pageId: 'page',
      nodeIds: new Set([variant.id]),
      componentSetIds: new Set(['set']),
    });
    f.equalOracle();
    expect(builds).toHaveBeenCalledTimes(1);
    f.owner.dispose();
  });
});

describe('label terminal cleanup with foreign unsubscribe failures', () => {
  it.each([
    { label: 'an Error', first: new Error('local-unsubscribe') },
    { label: 'undefined', first: undefined },
  ])(
    'finishes teardown after throwing $label and never retries it',
    ({ first }) => {
      const f = fixture();
      assertChromeCleanup(first, f, {
        cacheSlots: ['topology', 'pose'],
        disposedError: 'Disposed label owner',
        // Component sources, and the owner's own overlay feed with its ids.
        localSubscriptions: 2,
      });
    },
  );
});
