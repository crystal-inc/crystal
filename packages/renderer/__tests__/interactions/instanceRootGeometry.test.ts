import { describe, expect, it, vi } from 'vitest';
import {
  getNodeRotatedVisualBounds,
  SpatialIndex,
  WorldTransformCache,
  type Bounds,
  type ViewportState,
} from '@repo/engine/geometry';
import {
  componentLayerId,
  resolveInstanceTree,
  type ComponentIndexReader,
  type EffectiveNodeBox,
  type ComponentIndexChange,
  type ComponentIndexChangeSource,
} from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import type { PresenceProvider } from '../../src/core/PresenceProvider';
import { hitTestGrab } from '../../src/interactions/helpers/hitTestGrab';
import { MarqueeInteraction } from '../../src/interactions/gestures/MarqueeInteraction';
import { buildSelectionHitGeometry } from '../../src/interactions/helpers/selectionHitGeometry';
import { collectSelectionChrome } from '../../src/render-core/chrome/collectSelectionChrome';
import { hitTestSelectionScopeBoxes } from '../../src/rendering/helpers/selectionScopeBoxes';
import { resolvedTargetVisualBounds } from '../../src/selection/resolvedSelectionGeometry';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import { expandComponentGeometryDirtyIds } from '../../src/systems/SpatialIndexSystem';
import { SpatialIndexSystem } from '../../src/systems/SpatialIndexSystem';
import type { CanvasStateProvider } from '../../src/types';
import type { DirtyFlags } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';

const NO_PRESENCE: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

const VIEWPORT: ViewportState = { x: 0, y: 0, scale: 1 };

function fixture(
  sourceWidth: number,
  instanceRotation = 0,
  instanceEffects: BaseNode['components']['effects'] = undefined,
) {
  const graph = createStandaloneSceneGraph();
  const set = createTestNode('frame', {
    transform: {
      x: 1000,
      y: 0,
      width: sourceWidth,
      height: 60,
      rotation: 0,
    },
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  set.id = 'set';
  const variant = createTestNode('frame', {
    transform: {
      x: 0,
      y: 0,
      width: sourceWidth,
      height: 60,
      rotation: 0,
    },
    componentVariant: { coordinates: {} },
  });
  variant.id = 'variant';
  const child = createTestNode('rect', {
    transform: {
      x: 0,
      y: 0,
      width: sourceWidth,
      height: 60,
      rotation: 0,
    },
    componentLayer: { id: componentLayerId('body') },
  });
  child.id = 'body';
  const instance = createTestNode('frame', {
    transform: {
      x: 0,
      y: 0,
      width: 100,
      height: 60,
      rotation: instanceRotation,
    },
    instance: { componentSetId: set.id, variantId: variant.id },
    instanceOverrides: { properties: [] },
    ...(instanceEffects === undefined ? {} : { effects: instanceEffects }),
  });
  instance.id = 'instance';

  graph.addNode(set);
  graph.addNode(variant, set.id);
  graph.addNode(child, variant.id);
  graph.addNode(instance);

  const components: ComponentIndexReader = {
    resolveComponentSet: ({ pageId, nodeId }) =>
      pageId === 'page' && nodeId === set.id
        ? { address: { pageId, nodeId }, node: set, scene: graph }
        : undefined,
    getComponentSet: ({ pageId, nodeId }) =>
      pageId === 'page' && nodeId === set.id
        ? graph.getNode(set.id)
        : undefined,
    getVariant: ({ pageId, componentSetId, variantId }) =>
      pageId === 'page' && componentSetId === set.id && variantId === variant.id
        ? graph.getNode(variant.id)
        : undefined,
    getVariantLayer: () => graph.getNode(child.id),
    getInstances: () => [{ pageId: 'page', nodeId: instance.id }],
  };
  const resolveTree = () =>
    resolveInstanceTree({
      pageId: 'page',
      graph,
      components,
      instanceId: instance.id,
    })!;
  const tree = resolveTree();
  const resolvedNodeTargets = new Map([[instance.id, tree.root]]);
  const nodeBounds = (nodeId: string): Bounds =>
    nodeId === instance.id
      ? resolvedTargetVisualBounds(resolveTree().root)
      : getNodeRotatedVisualBounds(graph, nodeId);
  // The same effective root the AABB above is taken from, handed over as the
  // PLACED box the hit test measures against.
  const effectiveBox = (nodeId: string): EffectiveNodeBox | null =>
    nodeId === instance.id ? resolveTree().root : null;
  return {
    graph,
    components,
    set,
    variant,
    child,
    instance,
    resolvedNodeTargets,
    nodeBounds,
    effectiveBox,
  };
}

describe('effective instance-root geometry', () => {
  it('draws and hits resize controls at the source-grown root edge', () => {
    const { graph, instance, resolvedNodeTargets } = fixture(220);
    const selectedIds = new Set([instance.id]);
    const worldTransformCache = new WorldTransformCache();

    const chrome = collectSelectionChrome({
      viewportScale: 1,
      selectedIds,
      dropTargetFrameId: null,
      graph,
      presence: NO_PRESENCE,
      worldTransformCache,
      resolvedNodeTargets,
    });
    const hit = buildSelectionHitGeometry({
      selectedIds,
      graph,
      presence: NO_PRESENCE,
      worldTransformCache,
      viewport: VIEWPORT,
      editingNodeId: null,
      hoveredId: null,
      resolvedNodeTargets,
    });

    expect(chrome.selection.at(-1)?.bbox).toMatchObject({
      x: 0,
      y: 0,
      w: 220,
      h: 60,
    });
    expect(hit.handles.find(({ position }) => position === 'e')).toMatchObject({
      screenX: 220,
      screenY: 30,
    });
    expect(hitTestSelectionScopeBoxes({ x: 180, y: 30 }, hit.scopes)).toBe(0);
  });

  it('uses the effective root for body broad-phase after source growth and shrink', () => {
    const grown = fixture(220);
    const grownIndex = new SpatialIndex();
    reconcileSpatialIndex(
      grown.graph,
      grownIndex,
      new Set(['__all__']),
      grown.nodeBounds,
    );
    expect(
      hitTestGrab(
        grown.graph,
        { x: 180, y: 30 },
        VIEWPORT,
        grownIndex,
        new Set(),
        grown.effectiveBox,
      ),
    ).toBe(grown.instance.id);

    const shrunk = fixture(40);
    const shrunkIndex = new SpatialIndex();
    reconcileSpatialIndex(
      shrunk.graph,
      shrunkIndex,
      new Set(['__all__']),
      shrunk.nodeBounds,
    );
    expect(
      hitTestGrab(
        shrunk.graph,
        { x: 80, y: 30 },
        VIEWPORT,
        shrunkIndex,
        new Set(),
        shrunk.effectiveBox,
      ),
    ).toBeNull();
  });

  /**
   * The effective root is a BOX, not a rectangle of the world's axes. Turned 45°
   * its 220 × 60 spans the diamond (53.43, -68.99) (208.99, 86.57)
   * (166.57, 128.99) (11.01, -26.57), whose axis-aligned span still reaches
   * x = 209 — so the broad-phase index lists (180, 30) as a candidate and the
   * exact test has to be the thing that refuses it. That is the division of
   * labour: the index is a PRE-FILTER, and being inside its rectangle is not
   * being on the instance.
   */
  it('takes a turned instance on the block its effective root is drawn in', () => {
    const turned = fixture(220, 45);
    const index = new SpatialIndex();
    reconcileSpatialIndex(
      turned.graph,
      index,
      new Set(['__all__']),
      turned.nodeBounds,
    );
    const grab = (point: { x: number; y: number }) =>
      hitTestGrab(
        turned.graph,
        point,
        VIEWPORT,
        index,
        new Set(),
        turned.effectiveBox,
      );

    // The effective root's own centre, and two of its drawn corners.
    expect(grab({ x: 110, y: 30 })).toBe(turned.instance.id);
    expect(grab({ x: 53.4314575050762, y: -68.9949493661166 })).toBe(
      turned.instance.id,
    );
    expect(grab({ x: 166.5685424949238, y: 128.9949493661166 })).toBe(
      turned.instance.id,
    );

    // A candidate by the index's rectangle, ~19.5 units off the block itself.
    expect(index.search({ x: 180, y: 30, width: 0, height: 0 })).toContain(
      turned.instance.id,
    );
    expect(grab({ x: 180, y: 30 })).toBeNull();
  });

  /**
   * A stroke is part of the element; an effect is something the element casts.
   * The instance's box used to include its effect padding while no contoured
   * element's ever did — the effective root's AABB, which is a BROAD-PHASE
   * rectangle, was being used as the exact region too. It is now the same rule
   * as everything else: the index still widens by the shadow (a pre-filter must
   * be generous), and the exact test refuses it.
   */
  it('does not hand an instance its shadow to be grabbed by', () => {
    const shadowed = fixture(100, 0, {
      effects: [
        {
          type: 'dropShadow' as const,
          visible: true,
          radius: 30,
          spread: 0,
          offset: { x: 0, y: 0 },
          color: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
    });
    const index = new SpatialIndex();
    reconcileSpatialIndex(
      shadowed.graph,
      index,
      new Set(['__all__']),
      shadowed.nodeBounds,
    );
    const grab = (point: { x: number; y: number }) =>
      hitTestGrab(
        shadowed.graph,
        point,
        VIEWPORT,
        index,
        new Set(),
        shadowed.effectiveBox,
      );

    expect(grab({ x: 50, y: 30 })).toBe(shadowed.instance.id);
    // Well inside the shadow, well outside the block.
    expect(index.search({ x: 120, y: 30, width: 0, height: 0 })).toContain(
      shadowed.instance.id,
    );
    expect(grab({ x: 120, y: 30 })).toBeNull();
  });

  it.each([
    {
      sourceWidth: 220,
      rotation: 0,
      area: { x: 170, y: 10, width: 30, height: 30 },
      hit: true,
    },
    {
      sourceWidth: 40,
      rotation: 0,
      area: { x: 70, y: 10, width: 20, height: 30 },
      hit: false,
    },
    {
      sourceWidth: 220,
      rotation: 45,
      area: { x: 48, y: -74, width: 12, height: 12 },
      hit: true,
    },
    {
      sourceWidth: 220,
      rotation: 45,
      area: { x: 175, y: 25, width: 10, height: 10 },
      hit: false,
    },
  ])(
    'uses effective instance geometry for marquee: width=$sourceWidth, rotation=$rotation, hit=$hit',
    ({ sourceWidth, rotation, area, hit }) => {
      const selectedByMarquee = (marquee: Bounds) => {
        const setup = fixture(sourceWidth, rotation);
        const spatialIndex = new SpatialIndex();
        reconcileSpatialIndex(
          setup.graph,
          spatialIndex,
          new Set(['__all__']),
          setup.nodeBounds,
        );
        const selected = new Set<string>();
        const state = {
          getGraph: () => setup.graph,
          getActivePageId: () => 'page',
          getComponentIndex: () => setup.components,
          getViewport: () => ({ x: 0, y: 0, scale: 1 }),
          getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
          getSelection: () => ({
            targets: new Map(),
            hoveredTarget: null,
            dropTargetFrameId: null,
          }),
          clearSelection: vi.fn(() => selected.clear()),
          select: vi.fn(
            (targets: Parameters<CanvasStateProvider['select']>[0]) => {
              selected.clear();
              for (const target of targets) {
                if (target.kind === 'node') selected.add(target.nodeId);
              }
            },
          ),
        } as unknown as CanvasStateProvider;
        const interaction = new MarqueeInteraction({
          state,
          spatialIndex,
          requestRender: vi.fn(),
        } as unknown as SharedEngineContext);
        interaction.onPointerDown(
          { shiftKey: false } as PointerEvent,
          { x: marquee.x, y: marquee.y },
          {} as DOMRect,
        );
        interaction.onPointerMove(
          {} as PointerEvent,
          {
            x: marquee.x + marquee.width,
            y: marquee.y + marquee.height,
          },
          {} as DOMRect,
        );
        return selected;
      };

      expect(selectedByMarquee(area).has('instance')).toBe(hit);
    },
  );

  it('reindexes dependent instance roots when their source geometry changes', () => {
    const { graph, components, variant, child, instance, nodeBounds } =
      fixture(100);
    const index = new SpatialIndex();
    reconcileSpatialIndex(graph, index, new Set(['__all__']), nodeBounds);

    graph.updateComponent(variant.id, 'transform', { width: 220 });
    graph.updateComponent(child.id, 'transform', { width: 220 });
    reconcileSpatialIndex(
      graph,
      index,
      expandComponentGeometryDirtyIds(
        graph,
        'page',
        components,
        new Set([variant.id, child.id]),
      ),
      nodeBounds,
    );
    expect(index.search({ x: 180, y: 30, width: 0, height: 0 })).toContain(
      instance.id,
    );

    graph.updateComponent(variant.id, 'transform', { width: 40 });
    graph.updateComponent(child.id, 'transform', { width: 40 });
    reconcileSpatialIndex(
      graph,
      index,
      expandComponentGeometryDirtyIds(
        graph,
        'page',
        components,
        new Set([variant.id, child.id]),
      ),
      nodeBounds,
    );
    expect(index.search({ x: 80, y: 30, width: 0, height: 0 })).not.toContain(
      instance.id,
    );
  });

  it('reindexes only dependent active-page instances after foreign source growth and shrink', () => {
    const setup = fixture(100);
    let publish: ((change: ComponentIndexChange) => void) | undefined;
    const components: ComponentIndexReader & ComponentIndexChangeSource = {
      resolveComponentSet: ({ nodeId }) =>
        nodeId === setup.set.id
          ? {
              address: { pageId: 'source', nodeId },
              node: setup.set,
              scene: setup.graph,
            }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'source' && nodeId === setup.set.id
          ? setup.graph.getNode(nodeId)
          : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'source' &&
        componentSetId === setup.set.id &&
        variantId === setup.variant.id
          ? setup.graph.getNode(variantId)
          : undefined,
      getVariantLayer: () => setup.graph.getNode(setup.child.id),
      getInstances: ({ pageId, nodeId }) =>
        pageId === 'source' && nodeId === setup.set.id
          ? [{ pageId: 'consumer', nodeId: setup.instance.id }]
          : [],
      subscribeComponentIndex: (listener) => {
        publish = listener;
        return () => {
          publish = undefined;
        };
      },
    };
    const dirtyIds = new Set<string>();
    const requestRender = vi.fn();
    const context = {
      state: {
        getGraph: () => setup.graph,
        getActivePageId: () => 'consumer',
        getComponentIndex: () => components,
      },
      spatialIndex: new SpatialIndex(),
      insertionIndex: new SpatialIndex(),
      dirtyTracker: { markNode: (id: string) => dirtyIds.add(id) },
      requestRender,
    } as unknown as SharedEngineContext;
    const system = new SpatialIndexSystem();
    system.init(context);
    const update = () => {
      const nodes = new Set(dirtyIds);
      dirtyIds.clear();
      system.update({
        isEmpty: nodes.size === 0,
        nodes,
        nodeTouches: new Map(),
        viewport: false,
        selection: false,
        background: false,
        cursor: false,
        editing: false,
        tokens: false,
        presence: false,
      } satisfies DirtyFlags);
    };
    const sourceChange = () =>
      publish?.({
        pageId: 'source',
        nodeIds: new Set([setup.variant.id, setup.child.id]),
        componentSetIds: new Set([setup.set.id]),
      });

    setup.graph.updateComponent(setup.variant.id, 'transform', { width: 220 });
    setup.graph.updateComponent(setup.child.id, 'transform', { width: 220 });
    sourceChange();
    expect(dirtyIds).toEqual(new Set([setup.instance.id]));
    expect(requestRender).toHaveBeenCalledOnce();
    update();
    expect(
      context.spatialIndex.search({ x: 180, y: 30, width: 0, height: 0 }),
    ).toContain(setup.instance.id);

    setup.graph.updateComponent(setup.variant.id, 'transform', { width: 40 });
    setup.graph.updateComponent(setup.child.id, 'transform', { width: 40 });
    sourceChange();
    update();
    expect(
      context.spatialIndex.search({ x: 80, y: 30, width: 0, height: 0 }),
    ).not.toContain(setup.instance.id);

    system.destroy();
    sourceChange();
    expect(dirtyIds).toEqual(new Set());
  });

  it('reindexes a dependent active-page instance when its foreign source page is removed', () => {
    const setup = fixture(220);
    let publish: ((change: ComponentIndexChange) => void) | undefined;
    let sourceAvailable = true;
    const components: ComponentIndexReader & ComponentIndexChangeSource = {
      resolveComponentSet: ({ nodeId }) =>
        sourceAvailable && nodeId === setup.set.id
          ? {
              address: { pageId: 'source', nodeId },
              node: setup.set,
              scene: setup.graph,
            }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        sourceAvailable && pageId === 'source' && nodeId === setup.set.id
          ? setup.graph.getNode(nodeId)
          : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        sourceAvailable &&
        pageId === 'source' &&
        componentSetId === setup.set.id &&
        variantId === setup.variant.id
          ? setup.graph.getNode(variantId)
          : undefined,
      getVariantLayer: () =>
        sourceAvailable ? setup.graph.getNode(setup.child.id) : undefined,
      getInstances: () => [],
      subscribeComponentIndex: (listener) => {
        publish = listener;
        return () => {
          publish = undefined;
        };
      },
    };
    const dirtyIds = new Set<string>();
    const requestRender = vi.fn();
    const context = {
      state: {
        getGraph: () => setup.graph,
        getActivePageId: () => 'consumer',
        getComponentIndex: () => components,
      },
      spatialIndex: new SpatialIndex(),
      insertionIndex: new SpatialIndex(),
      dirtyTracker: { markNode: (id: string) => dirtyIds.add(id) },
      requestRender,
    } as unknown as SharedEngineContext;
    const system = new SpatialIndexSystem();
    system.init(context);

    sourceAvailable = false;
    publish?.({
      pageId: 'source',
      componentSetIds: new Set([setup.set.id]),
      dependentInstances: [{ pageId: 'consumer', nodeId: setup.instance.id }],
    });

    expect(dirtyIds).toEqual(new Set([setup.instance.id]));
    expect(requestRender).toHaveBeenCalledOnce();
    system.destroy();
  });
});
