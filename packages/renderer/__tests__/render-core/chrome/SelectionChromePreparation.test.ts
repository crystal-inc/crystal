import { describe, it, expect, vi } from 'vitest';
import { WorldTransformCache } from '@repo/engine/geometry';
import {
  LocalScene,
  nodeSceneTarget,
  componentLayerId,
  resolveSceneTarget,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { SelectionChromePreparation } from '../../../src/render-core/chrome/SelectionChromePreparation';
import {
  nodeSelection,
  targetSelection,
  emptyComponentIndex,
} from '../../_sceneSelection';
import { collectSelectionChrome } from '../../../src/render-core/chrome/collectSelectionChrome';
import { resolvedTargetSelectionChrome } from '../../../src/render-core/chrome/collectResolvedTargetChrome';
import { dragPresenceMany } from '../../_gesturePresence';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import type { GesturePresence } from '../../../src/core/PresenceProvider';

function fixture(count = 2) {
  const graph = createStandaloneSceneGraph();
  const ids = Array.from({ length: count }, (_, i) => {
    const node = createTestNode('rect', {
      transform: {
        x: 11.25 + i * 45,
        y: 19.75 + i * 10,
        width: 37,
        height: 24,
        rotation: i * 15,
      },
    });
    graph.addNode(node);
    return node.id;
  });
  const live = {
    selection: nodeSelection(ids),
    components: emptyComponentIndex as ComponentIndexReader,
    scale: 1,
    pan: 0,
    editing: null as string | null,
    page: 'page',
    tokenVersion: 0,
    presence: null as GesturePresence | null,
  };
  const localScene = new LocalScene(graph);
  const tokenStore = { getVersion: () => live.tokenVersion };
  const ctx = {
    state: {
      getGraph: () => graph,
      getActivePageId: () => live.page,
      getComponentIndex: () => live.components,
      getSelection: () => live.selection,
      getViewport: () => ({ x: live.pan, y: 0, scale: live.scale }),
      getEditingState: () => ({ nodeId: live.editing }),
      getTokenStore: () => tokenStore,
    },
    presence: { getLocalPresence: () => live.presence },
    localScene,
    worldTransformCache: new WorldTransformCache(),
  } as unknown as SharedEngineContext;
  const owner = new SelectionChromePreparation(ctx);
  return { graph, ids, live, localScene, ctx, owner };
}

describe('SelectionChromePreparation', () => {
  it('does not rescan component dependencies already tracked by notifications', () => {
    const f = fixture(400);
    const reads = vi.spyOn(f.graph, 'getNode');
    try {
      const expected = f.owner.read();
      const fallbackReads = reads.mock.calls.length;
      const callbacks: (() => void)[] = [];
      const reader = {
        ...emptyComponentIndex,
        subscribeComponentIndex: (callback: () => void) => {
          callbacks.push(callback);
          return () => {};
        },
      };
      f.live.components = reader;
      reads.mockClear();
      const subscribed = f.owner.read();
      expect(subscribed.selectionChrome).toEqual(expected.selectionChrome);
      expect(reads.mock.calls.length).toBeLessThanOrEqual(
        fallbackReads - f.ids.length,
      );
      expect(f.owner.read()).toBe(subscribed);
      callbacks[0]!();
      expect(f.owner.read()).not.toBe(subscribed);
    } finally {
      reads.mockRestore();
      f.owner.dispose();
      f.localScene.clearAll();
      f.graph.destroy();
    }
  });

  it('matches existing geometry/policy collector and reuses only exact immutable inputs', () => {
    const f = fixture();
    const a = f.owner.read();
    expect(a.selectionChrome).toEqual(
      collectSelectionChrome({
        selectedIds: new Set(f.ids),
        viewportScale: 1,
        dropTargetFrameId: null,
        graph: f.graph,
        presence: f.ctx.presence,
        worldTransformCache: f.ctx.worldTransformCache,
        editingNodeId: null,
        hoveredId: null,
        targetContexts: a.projection?.contexts,
        resolvedNodeTargets: a.resolvedRoots,
      }),
    );
    f.live.pan = 78;
    f.live.selection = {
      ...f.live.selection,
      hoveredTarget: nodeSceneTarget(f.ids[0]!),
      dropTargetFrameId: 'destination',
    };
    expect(f.owner.read()).toBe(a);
    f.live.scale = 1.5;
    const scaled = f.owner.read();
    expect(scaled).not.toBe(a);
    f.live.tokenVersion++;
    const tokens = f.owner.read();
    expect(tokens).not.toBe(scaled);
    f.live.selection = {
      ...f.live.selection,
    };
    const sameMembers = f.owner.read();
    expect(sameMembers).toBe(tokens);
    f.live.selection = {
      ...f.live.selection,
      targets: new Map(f.live.selection.targets),
    };
    const newTargets = f.owner.read();
    expect(newTargets).not.toBe(sameMembers);
    f.graph.addNode(createTestNode('rect'));
    expect(f.owner.read()).not.toBe(newTargets);
    f.owner.dispose();
  });
  it('invalidates sole hover, editing, page and live geometry without doc version change', () => {
    const f = fixture(1);
    const a = f.owner.read();
    f.live.selection = {
      ...f.live.selection,
      hoveredTarget: nodeSceneTarget(f.ids[0]!),
    };
    const hovered = f.owner.read();
    expect(hovered).not.toBe(a);
    f.live.editing = f.ids[0]!;
    const edited = f.owner.read();
    expect(edited).not.toBe(hovered);
    f.live.page = 'other';
    const page = f.owner.read();
    expect(page).not.toBe(edited);
    const version = f.graph.getVersion();
    const owned = f.localScene.forOwner(Symbol('test-preview'));
    owned.overrideNode(f.ids[0]!, { transform: { x: 99, y: 78 } });
    expect(f.graph.getVersion()).toBe(version);
    const overlay = f.owner.read();
    expect(overlay).not.toBe(page);
    expect(overlay.selectionChrome).not.toEqual(page.selectionChrome);
    expect(f.owner.read()).toBe(overlay);
    owned.clear();
    expect(f.owner.read().selectionChrome).toEqual(page.selectionChrome);
    f.owner.dispose();
  });
  it('does not reuse unresolved instance source without notifications', () => {
    const f = fixture();
    const ordinary = f.owner.read();
    expect(f.owner.read()).toBe(ordinary);
    const instance = createTestNode('frame', {
      instance: { componentSetId: 'missing-set', variantId: 'missing-variant' },
    });
    f.graph.addNode(instance);
    f.live.selection = nodeSelection([instance.id]);
    const unresolvedRoot = f.owner.read();
    expect(f.owner.read()).not.toBe(unresolvedRoot);
    f.live.selection = targetSelection([
      {
        kind: 'instance-layer',
        instanceId: instance.id,
        layerPath: ['missing-layer' as never],
      },
    ]);
    const unresolvedLayer = f.owner.read();
    expect(f.owner.read()).not.toBe(unresolvedLayer);
    f.owner.dispose();
  });
  it('observes components, detaches old readers and ignores late callbacks after swap/dispose', () => {
    const f = fixture();
    const callbacks: (() => void)[] = [];
    const unsubscribe = vi.fn();
    const reader = {
      ...emptyComponentIndex,
      subscribeComponentIndex: (cb: () => void) => {
        callbacks.push(cb);
        return unsubscribe;
      },
    };
    f.live.components = reader;
    const a = f.owner.read();
    callbacks[0]!();
    const b = f.owner.read();
    expect(b).not.toBe(a);
    f.live.components = { ...emptyComponentIndex };
    const c = f.owner.read();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    callbacks[0]!();
    expect(f.owner.read()).toBe(c);
    f.live.components = reader;
    f.owner.read();
    f.owner.dispose();
    f.owner.dispose();
    expect(unsubscribe).toHaveBeenCalledTimes(2);
    callbacks[1]!();
    expect(() => f.owner.read()).toThrow('Disposed');
  });
  it('matches drag hide and release while destination remains a separate collector', () => {
    const f = fixture();
    const start = f.owner.read();
    f.live.presence = dragPresenceMany(
      f.graph,
      f.ids.map((nodeId) => ({ nodeId, x: 100, y: 80 })),
    );
    const drag = f.owner.read();
    expect(drag.selectedIds.size).toBe(0);
    expect(drag.selectionChrome).toBeNull();
    f.live.presence = null;
    expect(f.owner.read().selectionChrome).toEqual(start.selectionChrome);
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 300, height: 200 },
    });
    f.graph.addNode(frame);
    const destination = collectSelectionChrome({
      selectedIds: new Set(),
      viewportScale: 1,
      dropTargetFrameId: frame.id,
      graph: f.graph,
      presence: f.ctx.presence,
      worldTransformCache: f.ctx.worldTransformCache,
      editingNodeId: null,
      hoveredId: null,
    });
    expect(destination.selection.length).toBeGreaterThan(0);
    f.owner.dispose();
  });
  it('matches canonical resolved virtual-layer geometry, including source subscription dependencies', () => {
    const f = fixture();
    const layerId = componentLayerId('child');
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    const variant = {
      ...createTestNode('frame', {
        transform: { width: 200, height: 100 },
        componentVariant: { coordinates: {} },
      }),
      id: 'variant',
    };
    const child = createTestNode('rect', {
      transform: { x: 12, y: 8, width: 40, height: 20 },
      componentLayer: { id: layerId },
    });
    const instance = createTestNode('frame', {
      transform: { x: 300, y: 100, width: 200, height: 100 },
      instance: { componentSetId: set.id, variantId: variant.id },
    });
    f.graph.addNode(set);
    f.graph.addNode(variant, set.id);
    f.graph.addNode(child, variant.id);
    f.graph.addNode(instance);
    const target = {
      kind: 'instance-layer',
      instanceId: instance.id,
      layerPath: [layerId],
    } as const;
    f.live.components = createTestComponentIndex(f.graph, 'page');
    f.live.selection = targetSelection([target]);
    const prepared = f.owner.read();
    const resolved = resolveSceneTarget({
      pageId: 'page',
      graph: f.graph,
      components: f.live.components,
      target,
    });
    expect(resolved).not.toBeUndefined();
    expect(prepared.selectionChrome?.selection).toEqual(
      resolvedTargetSelectionChrome(
        resolved!,
        true,
        undefined,
        f.graph.getVersion(),
      ),
    );
    f.owner.dispose();
  });
  it('unsubscribes LocalScene on owner swap/dispose and ignores queued stale events', () => {
    const f = fixture();
    const callbacks: (() => void)[] = [];
    const releases = vi.fn();
    vi.spyOn(f.localScene, 'subscribe').mockImplementation((listener) => {
      callbacks.push(() => listener({} as never));
      return releases;
    });
    f.owner.read();
    const replacement = new LocalScene(f.graph);
    const secondRelease = vi.fn();
    vi.spyOn(replacement, 'subscribe').mockImplementation(() => secondRelease);
    f.ctx.localScene = replacement;
    const changed = f.owner.read();
    expect(releases).toHaveBeenCalledTimes(1);
    callbacks[0]!();
    expect(f.owner.read()).toBe(changed);
    f.owner.dispose();
    f.owner.dispose();
    expect(secondRelease).toHaveBeenCalledTimes(1);
    callbacks[0]!();
    expect(() => f.owner.read()).toThrow('Disposed');
  });
});

import { ChromeProducer } from '../../../src/render-core/chrome/ChromeProducer';
import { TransformInteraction } from '../../../src/interactions/gestures/TransformInteraction';
import {
  buildSelectionHitGeometry,
  buildSelectionSummaryHitGeometry,
} from '../../../src/interactions/helpers/selectionHitGeometry';
import {
  hitTestHandles,
  rotationControlScreenPoint,
} from '../../../src/interactions/helpers/chromeHitTest';
import {
  selectedNodeIds,
  projectSelectedTargets,
  resolvedInstanceRootTargets,
} from '../../../src/selection/projectSceneSelection';
import { effectiveSceneGraph } from '../../../src/rendering/helpers/effectiveSceneGraph';
import { selectionScopeBoxes } from '../../../src/rendering/helpers/selectionScopeBoxes';

// Wrap the real pure functions. Native SceneGraph methods remain untouched,
// so these test-only observations cannot revoke the native read capability.
vi.mock(
  '../../../src/render-core/chrome/collectSelectionChrome',
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import('../../../src/render-core/chrome/collectSelectionChrome')
      >();
    return {
      ...original,
      collectSelectionChrome: vi.fn(original.collectSelectionChrome),
    };
  },
);

vi.mock(
  '../../../src/rendering/helpers/selectionScopeBoxes',
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import('../../../src/rendering/helpers/selectionScopeBoxes')
      >();
    return {
      ...original,
      selectionScopeBoxes: vi.fn(original.selectionScopeBoxes),
    };
  },
);

function resetSelectionCollections(): void {
  vi.mocked(collectSelectionChrome).mockClear();
}

function selectionCollections(): number {
  return vi.mocked(collectSelectionChrome).mock.calls.length;
}

describe('shared current world summary', () => {
  function compare(f: ReturnType<typeof fixture>) {
    const summary = f.owner.readWorldSummary();
    expect(summary).not.toBeUndefined();
    const projection = projectSelectedTargets(f.live.selection, {
      pageId: f.live.page,
      graph: effectiveSceneGraph(f.graph, f.localScene),
      components: f.live.components,
    });
    const viewport = f.ctx.state.getViewport();
    const expected = buildSelectionHitGeometry({
      selectedIds: new Set(selectedNodeIds(f.live.selection)),
      graph: f.graph,
      presence: f.ctx.presence,
      worldTransformCache: f.ctx.worldTransformCache,
      viewport,
      editingNodeId: f.live.editing,
      hoveredId:
        f.live.selection.hoveredTarget?.kind === 'node'
          ? f.live.selection.hoveredTarget.nodeId
          : null,
      targetContexts: projection.contexts,
      resolvedNodeTargets: resolvedInstanceRootTargets(
        projection.resolvedInstances,
      ),
    });
    if (summary === null) {
      expect(expected.handles).toEqual([]);
      expect(expected.corners).toEqual([]);
      return;
    }
    if (summary === undefined)
      throw new Error('expected native current-source summary');
    const actual = buildSelectionSummaryHitGeometry(summary, viewport);
    expect(actual).toEqual({
      handles: expected.handles,
      corners: expected.corners,
    });
    const points = [
      ...expected.handles.map((h) => ({ x: h.screenX, y: h.screenY })),
      ...expected.corners.map((c) => rotationControlScreenPoint(c)),
      { x: -10000, y: -10000 },
    ];
    for (const point of points)
      expect(hitTestHandles(point.x, point.y, actual)).toEqual(
        hitTestHandles(point.x, point.y, expected),
      );
  }
  it('serves 100 unchanged reads before any Chrome frame with one source measurement', () => {
    const f = fixture(500);
    resetSelectionCollections();
    try {
      const first = f.owner.readWorldSummary();
      expect(first).not.toBeUndefined();
      for (let i = 0; i < 100; i++)
        expect(f.owner.readWorldSummary()).toBe(first);
      expect(selectionCollections()).toBe(1);
      expect(f.owner.read().selectionChrome).not.toBeNull();
      expect(selectionCollections()).toBe(1);
      compare(f);
    } finally {
      f.owner.dispose();
      f.localScene.clearAll();
      f.graph.destroy();
    }
  });
  it('matches rotated/mixed-parent geometry, capability and screen pan/scale changes', () => {
    const f = fixture(3);
    try {
      compare(f);
      f.live.pan = 78;
      compare(f);
      f.live.scale = 0.17;
      compare(f);
      const parent = createTestNode('frame', {
        transform: { x: 300, y: 80, width: 400, height: 500, rotation: 17 },
      });
      f.graph.addNode(parent);
      f.graph.moveNode(f.ids[1]!, parent.id);
      compare(f);
      f.live.tokenVersion++;
      compare(f);
      f.graph.removeNode(f.ids[2]!);
      compare(f);
      f.live.selection = {
        ...f.live.selection,
        targets: new Map(f.live.selection.targets),
      };
      compare(f);
    } finally {
      f.owner.dispose();
      f.localScene.clearAll();
      f.graph.destroy();
    }
  });
  it('matches single text capability, hover/editing, zero dimensions and deletion', () => {
    const f = fixture(1);
    try {
      const text = createTestNode('text', {
        transform: { x: 20, y: 30, width: 100, height: 50, rotation: 11 },
      });
      f.graph.addNode(text);
      f.live.selection = nodeSelection([text.id]);
      compare(f);
      f.live.selection = {
        ...f.live.selection,
        hoveredTarget: nodeSceneTarget(text.id),
      };
      compare(f);
      f.live.editing = text.id;
      compare(f);
      f.live.editing = null;
      f.graph.updateComponent(text.id, 'transform', { width: 0 });
      compare(f);
      f.graph.removeNode(text.id);
      compare(f);
    } finally {
      f.owner.dispose();
      f.localScene.clearAll();
      f.graph.destroy();
    }
  });
  it('declines live presence and LocalScene without changing legacy builders', () => {
    const f = fixture(2);
    try {
      f.live.presence = dragPresenceMany(
        f.graph,
        f.ids.map((nodeId) => ({ nodeId, x: 100, y: 200 })),
      );
      expect(f.owner.readWorldSummary()).toBeUndefined();
      f.live.presence = null;
      const lease = f.localScene.forOwner(Symbol('summary-local'));
      lease.overrideNode(f.ids[0]!, { transform: { x: 700 } });
      expect(f.owner.readWorldSummary()).toBeUndefined();
      lease.clear();
      compare(f);
    } finally {
      f.owner.dispose();
      f.localScene.clearAll();
      f.graph.destroy();
    }
  });
  it('actual onHover uses the service before RAF and disposal removes its capability', () => {
    const f = fixture(400);
    f.owner.dispose();
    f.ctx.getPlugin = () => undefined;
    const producer = new ChromeProducer(f.ctx, () => ({
      width: 10,
      height: 10,
    }));
    const transform = new TransformInteraction(f.ctx);
    const escaped = f.ctx.readSelectionWorldSummary!;
    resetSelectionCollections();
    vi.mocked(selectionScopeBoxes).mockClear();
    try {
      const rect = new DOMRect(0, 0, 800, 600);
      for (let i = 0; i < 100; i++)
        transform.onHover(
          new PointerEvent('pointermove', {
            clientX: -1000 + i,
            clientY: -1000,
          }),
          rect,
        );
      // This is the expensive scene/scope measurement, independent of the
      // collector. Legacy onHover scans it 100 times even if a current-source
      // summary service is available. This assertion must stay first so the
      // baseline RED identifies repeated work, rather than collector plumbing.
      expect(vi.mocked(selectionScopeBoxes).mock.calls.length).toBe(1);
      expect(selectionCollections()).toBe(1);
      producer.dispose();
      expect(f.ctx.readSelectionWorldSummary).toBeUndefined();
      expect(() => escaped()).toThrow('Disposed');
    } finally {
      transform.destroy();
      producer.dispose();
      f.localScene.clearAll();
      f.graph.destroy();
    }
  });
  it('re-resolves foreign instance source without notifications and keeps exact controls', () => {
    const f = fixture(1),
      source = createStandaloneSceneGraph();
    try {
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'summary-variant', variantAxes: [] },
      });
      const variant = {
        ...createTestNode('frame', {
          transform: { width: 200, height: 100 },
          componentVariant: { coordinates: {} },
        }),
        id: 'summary-variant',
      };
      source.addNode(set);
      source.addNode(variant, set.id);
      const instance = createTestNode('frame', {
        transform: { x: 300, y: 100, width: 200, height: 100 },
        instance: { componentSetId: set.id, variantId: variant.id },
      });
      f.graph.addNode(instance);
      f.live.selection = nodeSelection([instance.id]);
      f.live.components = createTestComponentIndex(source, 'page');
      compare(f);
      const old = f.owner.readWorldSummary();
      const localVersion = f.graph.getVersion();
      source.updateComponent(variant.id, 'transform', {
        width: 280,
        height: 170,
      });
      expect(f.graph.getVersion()).toBe(localVersion);
      compare(f);
      expect(f.owner.readWorldSummary()).not.toBe(old);
    } finally {
      f.owner.dispose();
      f.localScene.clearAll();
      f.graph.destroy();
      source.destroy();
    }
  });
  it('does not retain scopes/members and preserves a prior fixed measurement across edits', () => {
    const f = fixture(2);
    try {
      const old = f.owner.readWorldSummary();
      expect(old).not.toBeNull();
      expect(old).not.toBeUndefined();
      const serialized = JSON.stringify(old);
      expect(Object.keys(old!)).toEqual(['box', 'resize', 'rotation']);
      f.graph.updateComponent(f.ids[0]!, 'transform', { x: 400, y: -200 });
      compare(f);
      expect(JSON.stringify(old)).toBe(serialized);
      f.owner.dispose();
      expect(() => f.owner.readWorldSummary()).toThrow('Disposed');
    } finally {
      f.owner.dispose();
      f.localScene.clearAll();
      f.graph.destroy();
    }
  });
});

describe('world summary reader lifecycle bridge', () => {
  it('publishes one stable lazy reader and keeps exact active returns/disposed error', () => {
    const f = fixture(2);
    f.owner.dispose();
    resetSelectionCollections();
    const producer = new ChromeProducer(f.ctx, () => ({
      width: 10,
      height: 10,
    }));
    const reader = f.ctx.readSelectionWorldSummary!;
    const bridge = Reflect.get(producer, 'worldSummaryReaderOwner');
    try {
      expect(selectionCollections()).toBe(0);
      expect(reader).toBe(f.ctx.readSelectionWorldSummary);
      expect(bridge.current).toBe(
        Reflect.get(producer, 'selectionPreparation'),
      );
      const value = reader();
      expect(value).not.toBeUndefined();
      expect(reader()).toBe(value);
      expect(selectionCollections()).toBe(1);
      producer.dispose();
      expect(f.ctx.readSelectionWorldSummary).toBeUndefined();
      expect(bridge.current).toBeNull();
      expect(() => reader()).toThrowError(
        new Error('Disposed selected chrome owner'),
      );
      producer.dispose();
      expect(() => reader()).toThrowError(
        new Error('Disposed selected chrome owner'),
      );
    } finally {
      producer.dispose();
      f.localScene.clearAll();
      f.graph.destroy();
    }
  });

  it('keeps a newer context owner installed when an older escaped reader retires', () => {
    const f = fixture(2);
    f.owner.dispose();
    const first = new ChromeProducer(f.ctx, () => ({ width: 10, height: 10 }));
    const firstReader = f.ctx.readSelectionWorldSummary!;
    const second = new ChromeProducer(f.ctx, () => ({ width: 10, height: 10 }));
    const secondReader = f.ctx.readSelectionWorldSummary!;
    try {
      expect(secondReader).not.toBe(firstReader);
      first.dispose();
      expect(f.ctx.readSelectionWorldSummary).toBe(secondReader);
      expect(() => firstReader()).toThrowError(
        new Error('Disposed selected chrome owner'),
      );
      expect(secondReader()).not.toBeUndefined();
      second.dispose();
      expect(f.ctx.readSelectionWorldSummary).toBeUndefined();
      expect(() => secondReader()).toThrowError(
        new Error('Disposed selected chrome owner'),
      );
    } finally {
      first.dispose();
      second.dispose();
      f.localScene.clearAll();
      f.graph.destroy();
    }
  });

  it('preserves null/undefined qualification and leaves a foreign replacement untouched', () => {
    const f = fixture(2);
    f.owner.dispose();
    const producer = new ChromeProducer(f.ctx, () => ({
      width: 10,
      height: 10,
    }));
    const reader = f.ctx.readSelectionWorldSummary!;
    try {
      f.live.selection = nodeSelection([]);
      expect(reader()).toBeNull();
      f.live.selection = nodeSelection(f.ids);
      f.live.presence = dragPresenceMany(
        f.graph,
        f.ids.map((nodeId) => ({ nodeId, x: 100, y: 200 })),
      );
      expect(reader()).toBeUndefined();
      f.live.presence = null;
      const lease = f.localScene.forOwner(Symbol('reader-local'));
      lease.overrideNode(f.ids[0]!, { transform: { x: 700 } });
      expect(reader()).toBeUndefined();
      lease.clear();
      expect(reader()).not.toBeUndefined();
      const replacement = () => null;
      f.ctx.readSelectionWorldSummary = replacement;
      producer.dispose();
      expect(f.ctx.readSelectionWorldSummary).toBe(replacement);
      expect(() => reader()).toThrowError(
        new Error('Disposed selected chrome owner'),
      );
    } finally {
      producer.dispose();
      f.localScene.clearAll();
      f.graph.destroy();
    }
  });
  it('keeps the constructor publication callable before later plugin owners initialize', () => {
    const f = fixture(2);
    f.owner.dispose();
    let current: SharedEngineContext['readSelectionWorldSummary'];
    const published: ReturnType<
      NonNullable<SharedEngineContext['readSelectionWorldSummary']>
    >[] = [];
    Object.defineProperty(f.ctx, 'readSelectionWorldSummary', {
      configurable: true,
      get: () => current,
      set: (
        reader: NonNullable<SharedEngineContext['readSelectionWorldSummary']>,
      ) => {
        current = reader;
        published.push(reader());
      },
    });
    const producer = new ChromeProducer(f.ctx, () => ({
      width: 10,
      height: 10,
    }));
    const escaped = current!;
    try {
      expect(published).toHaveLength(1);
      expect(published[0]).not.toBeUndefined();
      expect(escaped()).toBe(published[0]);
      producer.dispose();
      expect(f.ctx.readSelectionWorldSummary).toBeUndefined();
      expect(() => escaped()).toThrowError(
        new Error('Disposed selected chrome owner'),
      );
    } finally {
      producer.dispose();
      f.localScene.clearAll();
      f.graph.destroy();
    }
  });
});

describe('selected chrome terminal cleanup with foreign unsubscribe failures', () => {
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
        .spyOn(f.localScene, 'subscribe')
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
        expect(Reflect.get(f.owner, 'snapshot').current).toBeNull();
        expect(Reflect.get(f.owner, 'localScene')).toBeNull();
        expect(Reflect.get(f.owner, 'components')).toBeNull();
        expect(Reflect.get(f.owner, 'unsubscribeLocal')).toBeNull();
        expect(Reflect.get(f.owner, 'unsubscribeComponents')).toBeNull();
        lateLocal?.();
        lateComponent?.();
        expect(Reflect.get(f.owner, 'snapshot').current).toBeNull();
        expect(() => f.owner.readWorldSummary()).toThrow(
          'Disposed selected chrome owner',
        );
        expect(() => f.owner.dispose()).not.toThrow();
        expect(localStop).toHaveBeenCalledTimes(1);
        expect(componentStop).toHaveBeenCalledTimes(1);
      } finally {
        subscription.mockRestore();
        f.ctx.worldTransformCache.dispose();
        f.localScene.clearAll();
        f.graph.destroy();
      }
    },
  );
});
