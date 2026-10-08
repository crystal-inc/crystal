import { describe, it, expect, vi, afterEach } from 'vitest';
import { WorldTransformCache } from '@repo/engine/geometry';
import {
  LocalScene,
  componentLayerId,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { ContainerLabelPreparation } from '../../../src/render-core/chrome/ContainerLabelPreparation';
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
import { FULL_DETAIL } from '../../../src/core/lod';
import { emptyComponentIndex } from '../../_sceneSelection';
import { dragPresenceMany, boxGesturePresence } from '../../_gesturePresence';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import type { CanvasStateProvider } from '../../../src/types';
import type {
  GesturePresence,
  PresenceProvider,
} from '../../../src/core/PresenceProvider';

// Unused context channels are intentionally absent in this owner-only fixture.
function partialMock<T>(value: Partial<T>): T {
  return value as T;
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
    tokenVersion: number;
  } = { presence: null, components: emptyComponentIndex, tokenVersion: 0 };
  const tokens = { getVersion: () => live.tokenVersion };
  const ctx = partialMock<SharedEngineContext>({
    state: partialMock<CanvasStateProvider>({
      getGraph: () => graph,
      getActivePageId: () => 'page',
      getComponentIndex: () => live.components,
      getTokenStore: () => tokens,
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
    expect(actual.labels).toEqual(expected.labels);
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
      }),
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
  it('keeps prepared source for sparse/full disjoint rect presence without scene walks or carried enumeration', () => {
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
    f.owner.dispose();
  });
  it('matches exact placement/order for own drag, sparse ancestor box transforms, full transforms and release', () => {
    const f = fixture();
    f.equalOracle();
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
  it('retains collapsed candidates, exact tie order, and handles source edits/LocalScene without graphversion', () => {
    const f = fixture();
    const first = f.equalOracle();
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
    f.live.tokenVersion++;
    expect(f.owner.read()).not.toBe(first);
    f.graph.addNode(
      createTestNode('frame', {
        transform: { x: 40, y: 30, width: 200, height: 100 },
      }),
    );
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
  it('keeps LOD, scale/pan, hover/color, ellipsis and local hierarchy transitions in the existing layout oracle', () => {
    const f = fixture();
    const source = f.owner.read();
    for (const show of [true, false])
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
            lodFlags: { ...FULL_DETAIL, showContainerLabels: show },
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
          if (!show)
            expect(collectContainerLabelsChrome(inputs, source.labels)).toEqual(
              [],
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
    f.owner.dispose();
  });

  it.each([500, 1000])(
    'builds source ancestry once and projects overlapping changed labels once for %i sections',
    (depth) => {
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
      // One eligibility parent read and one unique forest ascent read per label,
      // plus the existing nested-frame eligibility check. Never sum(label depth).
      expect(ownerGraph.getParent).toHaveBeenCalledTimes(2 * (depth + 4) + 1);
      expect(ownerGraph.getAllNodes).toHaveBeenCalledTimes(1);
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
    },
  );
  it('ignores late LocalScene/component notifications after swap and disposes every active subscription once', () => {
    const f = fixture();
    const events: (() => void)[] = [],
      localDispose = vi.fn(),
      firstDispose = vi.fn(),
      secondDispose = vi.fn();
    vi.spyOn(f.ctx.localScene, 'subscribe').mockImplementation((cb) => {
      events.push(() =>
        cb({ revision: 1, owner: null, kind: 'override', affectedIds: [] }),
      );
      return localDispose;
    });
    const firstReader = {
      ...emptyComponentIndex,
      subscribeComponentIndex: (cb: () => void) => {
        events.push(cb);
        return firstDispose;
      },
    };
    const secondReader = {
      ...emptyComponentIndex,
      subscribeComponentIndex: (cb: () => void) => {
        events.push(cb);
        return secondDispose;
      },
    };
    f.live.components = firstReader;
    f.owner.read();
    f.live.components = secondReader;
    const current = f.owner.read();
    expect(firstDispose).toHaveBeenCalledTimes(1);
    events[1]!();
    expect(f.owner.read()).toBe(current);
    events[2]!();
    expect(f.owner.read()).not.toBe(current);
    f.ctx.localScene = new LocalScene(f.graph);
    const changed = f.owner.read();
    expect(localDispose).toHaveBeenCalledTimes(1);
    events[0]!();
    expect(f.owner.read()).toBe(changed);
    f.owner.dispose();
    f.owner.dispose();
    expect(secondDispose).toHaveBeenCalledTimes(1);
    events.forEach((cb) => cb());
    expect(() => f.owner.read()).toThrow('Disposed');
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
      const later = new Error('component-unsubscribe');
      const localStop = vi.fn(() => {
        throw first;
      });
      const componentStop = vi.fn(() => {
        throw later;
      });
      let lateLocal: (() => void) | undefined;
      let lateComponent: (() => void) | undefined;
      const subscription = vi
        .spyOn(f.ctx.localScene, 'subscribe')
        .mockImplementation((notify) => {
          lateLocal = () =>
            notify({
              revision: 1,
              owner: null,
              kind: 'batch',
              affectedIds: [],
            });
          return localStop;
        });
      const components = {
        ...emptyComponentIndex,
        subscribeComponentIndex: (
          notify: (
            change: import('@repo/engine/scene').ComponentIndexChange,
          ) => void,
        ) => {
          lateComponent = () =>
            notify({ pageId: 'page', componentSetIds: new Set() });
          return componentStop;
        },
      };
      f.live.components = components;
      try {
        f.owner.read();
        let caught = false;
        let thrown: unknown;
        try {
          f.owner.dispose();
        } catch (error) {
          caught = true;
          thrown = error;
        }
        expect(caught).toBe(true);
        expect(thrown).toBe(first);
        expect(localStop).toHaveBeenCalledTimes(1);
        expect(componentStop).toHaveBeenCalledTimes(1);
        expect(Reflect.get(f.owner, 'scope').disposed).toBe(true);
        expect(Reflect.get(f.owner, 'topology').current).toBeNull();
        expect(Reflect.get(f.owner, 'pose').current).toBeNull();
        expect(Reflect.get(f.owner, 'local')).toBeNull();
        expect(Reflect.get(f.owner, 'components')).toBeNull();
        expect(Reflect.get(f.owner, 'unsubscribeLocal')).toBeNull();
        expect(Reflect.get(f.owner, 'unsubscribeComponents')).toBeNull();
        lateLocal?.();
        lateComponent?.();
        expect(Reflect.get(f.owner, 'topology').current).toBeNull();
        expect(() => f.owner.read()).toThrow('Disposed label owner');
        expect(() => f.owner.dispose()).not.toThrow();
        expect(localStop).toHaveBeenCalledTimes(1);
        expect(componentStop).toHaveBeenCalledTimes(1);
      } finally {
        subscription.mockRestore();
        f.ctx.worldTransformCache.dispose();
        f.ctx.localScene.clearAll();
        f.graph.destroy();
      }
    },
  );
});
