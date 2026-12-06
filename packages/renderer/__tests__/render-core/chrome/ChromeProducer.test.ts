import { cardDesign } from '../delta/_instanceTextDesign';
import { type TextLayoutMetricsProvider } from '../../../src/text-metrics';
import * as scopeBoxesModule from '../../../src/rendering/helpers/selectionScopeBoxes';
import {
  LayoutLiveEditSession,
  materializeSceneGeometry,
} from '../../../src/systems/SceneGeometryProjection';
import { SceneLiveEditSession } from '../../../src/interactions/SceneLiveEditSession';
import { getActiveAuthoredEditProjection } from '../../../src/core/AuthoredEditProjection';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { DecodedPoolV2, applyDeltaV2ToPool } from '../delta/_deltaDecodeV2';
import { autoLayoutCanvasPreviewStore } from '../../../src/systems/AutoLayoutCanvasPreviewStore';
import { collectAutoLayoutCanvasChrome } from '../../../src/render-core/chrome/collectAutoLayoutCanvasChrome';
import {
  chooseAutoLayoutInsertion,
  publishAutoLayoutInsertion,
} from '../../../src/render-core/chrome/AutoLayoutInsertionPreview';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import {
  resolveAutoLayoutCanvasState,
  type AutoLayoutPointer,
} from '../../../src/render-core/chrome/autoLayoutCanvasState';
import { ContainerLabelPreparation } from '../../../src/render-core/chrome/ContainerLabelPreparation';
import type { ComponentIndexChange } from '@repo/engine/scene';
/**
 * Gap 1 (9b.13): under the forked render-core engine the transient GESTURE chrome
 * — marquee rubber-band, snap guide lines, and the pen-creation preview — has no
 * renderer-specific painter (`getPlugin('marquee' | 'snap' | 'pen-preview')`
 * returns undefined under the fork). `ChromeProducer` must gather that chrome from
 * the live-edit state each frame so it flows to `set_chrome` instead.
 *
 * These tests drive `ChromeProducer.build()` with a render-agnostic context whose
 * `getPlugin` exposes the gesture state the way the fork's plugin set does:
 *   - 'selection' → SelectionHandler (exposes `marquee` getter),
 *   - 'snap'      → SnapGuideStore   (exposes `getGuides`),
 *   - 'pen-creation' → PenCreationHandler (exposes `getPenPreviewState`).
 */
import { describe, it, expect, vi } from 'vitest';
import { ArrivalStaging } from '../../../src/core/arrivalStaging/ArrivalStaging';
import * as layoutGridsChromeModule from '../../../src/render-core/chrome/collectLayoutGridsChrome';
import {
  getNodeWorldCorners,
  WorldTransformCache,
  SpatialIndex,
  type Point,
} from '@repo/engine/geometry';
import {
  componentLayerId,
  LocalScene,
  nodeSceneTarget,
  resolveSceneTarget,
  type ComponentIndexReader,
  type SceneGraph,
} from '@repo/engine/scene';
import {
  createTestNode,
  createTestComponentIndex,
  createStandaloneSceneGraph,
} from '@repo/engine/testing';
import {
  componentFieldTarget,
  getDisplayConfig,
  type NodeComponents,
  type LayoutGrid,
} from '@repo/engine/nodes';
import { createSetPropertyIntent } from '@repo/engine/operations';
import type { SnapLine } from '@repo/engine/snapping';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import type { DirtyFlags } from '../../../src/types';
import { ALL_SENTINEL } from '../../../src/core/DirtyTracker';
import type {
  GesturePresence,
  PresenceProvider,
} from '../../../src/core/PresenceProvider';
import type { CanvasStateProvider } from '../../../src/types';
import type { MarqueeState } from '../../../src/interactions/gestures/MarqueeInteraction';
import type { PenPreviewState } from '../../../src/render-core/chrome/penChromeTypes';
import type {
  FlatChromeLabel,
  FlatChromeState,
} from '../../../src/render-core/chrome/encodeChrome';
import { ChromeProducer } from '../../../src/render-core/chrome/ChromeProducer';
import { resolvedTargetHoverChrome } from '../../../src/render-core/chrome/collectResolvedTargetChrome';
import { presenceSceneGraph } from '../../../src/rendering/helpers/presenceSceneGraph';
import { contourAnchors } from './_chromeContour';
import { nodeSelection, targetSelection } from '../../_sceneSelection';
import type { RendererSceneSelection } from '../../../src/selection/projectSceneSelection';
import {
  boxGesturePresence,
  creationPresence,
  dragPresence,
  dragPresenceMany,
} from '../../_gesturePresence';
import { FULL_DETAIL } from '../../../src/core/lod';
import {
  CONTAINER_LABEL_COLOR_LIGHT,
  CONTAINER_LABEL_HOVER_ALPHA,
  GRAB_HIT_PADDING,
} from '../../../src/config';
import { CONTAINER_NAME_PLACEMENT } from '../../../src/rendering/helpers/containerLabelLayout';
import { effectiveWorldBox } from '../../../src/rendering/helpers/effectiveWorldBox';
import { laidOutContainerLabels } from '../../../src/render-core/chrome/collectContainerLabelsChrome';
import {
  getEffectiveLocalSize,
  getEffectiveWorldTransform,
} from '../../../src/core/effectiveTransform';
import {
  boxLabelBounds,
  labelQuadContains,
  projectBoxLabelPlacement,
  resolveBoxLabelPlacement,
} from '../../../src/rendering/helpers/boxLabelPlacement';
import { InteractionTaskScope } from '../../../src/interactions/InteractionTaskScope';
import { SelectionHandler } from '../../../src/interactions/handlers/SelectionHandler';
import {
  makeHarness,
  makeCanvas,
  move,
  down,
  up,
} from '../../interactions/_selectionHarness';
import { uniformValue } from '@repo/shared';

interface Plugins {
  autoLayoutPointer?: AutoLayoutPointer | null;
  marquee?: MarqueeState | null;
  isHoverSuppressed?: boolean;
  snapGuides?: readonly SnapLine[];
  pen?: PenPreviewState | null;
}

interface ContextOptions {
  editable?: boolean;
  graph?: SceneGraph;
  componentIndex?: ComponentIndexReader;
  selectedIds?: Set<string>;
  hoveredId?: string | null;
  /**
   * The active tool AND sub-tool, as the state provider reports them. One value
   * because the producer reads only `activeTool`, and a tool whose sub-tool
   * disagreed with it would be a state the product never produces. Defaults to
   * 'move'.
   */
  activeTool?: string;
  lodFlags?: SharedEngineContext['lodFlags'];
  /** A live viewport getter so a test can mutate pan / scale between builds. */
  getViewport?: () => { x: number; y: number; scale: number };
  localPresence?: GesturePresence | null;
  /** The frame a drag is currently aimed into — chrome for the destination. */
  dropTargetFrameId?: string | null;
  /** A complete selection, for the targets `nodeSelection` cannot express. */
  selection?: RendererSceneSelection;
  editingPathId?: string | null;
}

const EMPTY_COMPONENT_INDEX: ComponentIndexReader = {
  resolveComponentSet: () => undefined,
  getComponentSet: () => undefined,
  getVariant: () => undefined,
  getVariantLayer: () => undefined,
  getInstances: () => [],
};

function makeContext(
  plugins: Plugins = {},
  opts: ContextOptions = {},
): SharedEngineContext {
  const graph = opts.graph ?? createStandaloneSceneGraph();

  const presence: PresenceProvider = {
    getLocalPresence: () => opts.localPresence ?? null,
    getRemotePresences: () => new Map(),
    setLocalPresence: () => {},
    subscribe: () => () => {},
  } as unknown as PresenceProvider;

  const state = {
    isEditable: () => opts.editable ?? true,
    getGraph: () => graph,
    getActivePageId: () => 'page',
    getComponentIndex: () => opts.componentIndex ?? EMPTY_COMPONENT_INDEX,
    getSelection: () =>
      opts.selection ??
      nodeSelection(
        opts.selectedIds,
        opts.hoveredId ?? null,
        opts.dropTargetFrameId ?? null,
      ),
    getViewport: opts.getViewport ?? (() => ({ x: 0, y: 0, scale: 1 })),
    getActiveTool: () => ({
      activeTool: opts.activeTool ?? 'move',
      activeSubTool: opts.activeTool ?? 'move',
    }),
    getTheme: () => ({ theme: 'light', selectionColor: 0x0000ffff }),
    getEditingPathId: () => opts.editingPathId ?? null,
    getEditingState: () => ({ nodeId: null }),
  } as unknown as CanvasStateProvider;

  // The fork's plugin set: 'selection' is the SelectionHandler (marquee getter),
  // 'snap' is the SnapGuideStore (getGuides), 'pen-creation' is the handler.
  const selection = {
    marquee: plugins.marquee ?? null,
    isHoverSuppressed: plugins.isHoverSuppressed ?? false,
    autoLayoutPointer: plugins.autoLayoutPointer ?? null,
  };
  const snap = { getGuides: () => plugins.snapGuides ?? [] };
  const penHandler = { getPenPreviewState: () => plugins.pen ?? null };

  return {
    canvas: undefined as unknown as HTMLCanvasElement,
    state,
    presence,
    keyboard: {} as never,
    dirtyTracker: {
      flush: () => ({}) as never,
      markAll: () => {},
      markNode: () => {},
    },
    getPlugin: <T>(name: string): T | undefined => {
      if (name === 'selection') return selection as unknown as T;
      if (name === 'snap') return snap as unknown as T;
      if (name === 'pen-creation') return penHandler as unknown as T;
      return undefined;
    },
    requestRender: () => {},
    textEditing: null,
    worldTransformCache: new WorldTransformCache(),
    spatialIndex: new SpatialIndex(),
    insertionIndex: new SpatialIndex(),
    insertionIndexGraph: null,
    insertionIndexVersion: -1,
    localScene: new LocalScene(graph),
    interactionTasks: new InteractionTaskScope(),
    lodFlags: opts.lodFlags ?? { ...FULL_DETAIL },
  };
}

describe('ChromeProducer — live instance selection geometry', () => {
  it.each([false, true])(
    'tracks every rotation frame before release with a LocalScene mirror=%s',
    (mirrorPreview) => {
      const graph = createStandaloneSceneGraph();
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      const variant = createTestNode('frame', {
        transform: { x: 0, y: 0, width: 220, height: 60, rotation: 0 },
        componentVariant: { coordinates: {} },
      });
      variant.id = 'variant';
      const instance = createTestNode('frame', {
        transform: { x: 10, y: 20, width: 100, height: 60, rotation: 10 },
        instance: { componentSetId: set.id, variantId: variant.id },
        instanceOverrides: { properties: [] },
      });
      const plain = createTestNode('frame', {
        transform: { x: 10, y: 20, width: 220, height: 60, rotation: 10 },
      });
      graph.addNode(set);
      graph.addNode(variant, set.id);
      graph.addNode(instance);
      graph.addNode(plain);
      const componentIndex: ComponentIndexReader = {
        resolveComponentSet: ({ pageId, nodeId }) =>
          nodeId === set.id
            ? { address: { pageId, nodeId }, node: set, scene: graph }
            : undefined,
        getComponentSet: () => set,
        getVariant: () => variant,
        getVariantLayer: () => undefined,
        getInstances: () => [],
      };
      const opts: ContextOptions = {
        graph,
        componentIndex,
        selectedIds: new Set([instance.id]),
      };
      const context = makeContext({}, opts);
      const producer = new ChromeProducer(context);
      const preview = context.localScene.forOwner('rotation-preview');
      const primary = () =>
        producer.build().selection.find((box) => box.isPrimary)!;
      expect(primary().bbox.rotation).toBeCloseTo((10 * Math.PI) / 180);

      for (const rotation of [40, 75]) {
        const transform = { x: 10, y: 20, width: 220, height: 60, rotation };
        opts.localPresence = boxGesturePresence(
          'rotate',
          instance.id,
          transform,
        );
        if (mirrorPreview) preview.overrideNode(instance.id, { transform });
        const live = primary();
        const ordinaryProducer = new ChromeProducer(
          makeContext(
            {},
            {
              graph,
              selectedIds: new Set([plain.id]),
              localPresence: boxGesturePresence('rotate', plain.id, transform),
            },
          ),
        );
        const ordinary = ordinaryProducer
          .build()
          .selection.find((box) => box.isPrimary)!;
        ordinaryProducer.dispose();
        expect(live.bbox.rotation).toBeCloseTo((rotation * Math.PI) / 180);
        for (const field of ['x', 'y', 'w', 'h', 'rotation', 'skew'] as const) {
          expect(live.bbox[field]).toBeCloseTo(ordinary.bbox[field]);
        }
        expect(live.usesComponentAccent).toBe(true);
        expect(graph.getNode(instance.id)!.components.transform.rotation).toBe(
          10,
        );
      }

      preview.clear();
      opts.localPresence = null;
      expect(primary().bbox.rotation).toBeCloseTo((10 * Math.PI) / 180);
      graph.updateComponent(instance.id, 'transform', { rotation: 75 });
      expect(primary().bbox.rotation).toBeCloseTo((75 * Math.PI) / 180);
      producer.dispose();
    },
  );
});

describe('ChromeProducer — live corner-radius handles', () => {
  it.each(['cancel', 'commit'] as const)(
    'follows LocalScene transform and radius previews through revisions and %s',
    (ending) => {
      const graph = createStandaloneSceneGraph();
      const rect = createTestNode('rect', {
        transform: { x: 10, y: 20, width: 120, height: 80, rotation: 0 },
        cornerRadius: { cornerRadius: uniformValue(8) },
      });
      graph.addNode(rect);
      const context = makeContext(
        {},
        { graph, selectedIds: new Set([rect.id]) },
      );
      const producer = new ChromeProducer(context);
      const owner = context.localScene.forOwner('property-scrub');
      try {
        const initial = producer.build().cornerHandles[0];
        expect(initial).toMatchObject({
          x: 10,
          y: 20,
          w: 120,
          h: 80,
          radii: [8, 8, 8, 8],
        });
        const version = graph.getVersion();
        for (const x of [60, 75]) {
          owner.overrideNode(rect.id, {
            transform: { x, y: 50, width: 180, height: 140, rotation: 0 },
            cornerRadius: { cornerRadius: uniformValue(32) },
          });
          const preview = producer.build();
          expect(preview.selection[0]?.bbox).toMatchObject({
            x,
            y: 50,
            w: 180,
            h: 140,
          });
          expect(preview.cornerHandles[0]).toMatchObject({
            x,
            y: 50,
            w: 180,
            h: 140,
            radii: [32, 32, 32, 32],
          });
          expect(graph.getNode(rect.id)?.components).toMatchObject(
            rect.components,
          );
          expect(graph.getVersion()).toBe(version);
        }
        const lastPreview = producer.build().cornerHandles[0];
        if (ending === 'commit') {
          graph.updateComponent(rect.id, 'transform', {
            x: 75,
            y: 50,
            width: 180,
            height: 140,
            rotation: 0,
          });
          graph.updateComponent(rect.id, 'cornerRadius', {
            cornerRadius: uniformValue(32),
          });
        }
        owner.clear();
        expect(producer.build().cornerHandles[0]).toEqual(
          ending === 'commit' ? lastPreview : initial,
        );
      } finally {
        owner.clear();
        producer.dispose();
      }
    },
  );
});

describe('ChromeProducer — path edit projection', () => {
  it('draws the projected anchor while a vertex drag previews an uncommitted path', () => {
    const graph = createStandaloneSceneGraph();
    const path = createTestNode('path', {
      transform: { x: 100, y: 200, width: 100, height: 100, rotation: 0 },
      path: {
        fillRule: 'nonzero',
        subPaths: [
          {
            closed: false,
            vertices: [
              {
                x: 0,
                y: 0,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
            ],
          },
        ],
      },
    });
    graph.addNode(path);
    const context = makeContext({}, { graph, editingPathId: path.id });
    const producer = new ChromeProducer(context);
    expect(producer.build().pathVertices[0]).toMatchObject({
      ax: 100,
      ay: 200,
    });

    const owner = context.localScene.forOwner('vertex-drag');
    owner.overrideNode(path.id, {
      path: {
        subPaths: [
          {
            closed: false,
            vertices: [
              {
                x: 30,
                y: 40,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
            ],
          },
        ],
      },
    });
    expect(
      graph.getNode(path.id)!.components.path!.subPaths[0]!.vertices[0],
    ).toMatchObject({
      x: 0,
      y: 0,
    });
    expect(producer.build().pathVertices[0]).toMatchObject({
      ax: 130,
      ay: 240,
    });

    owner.clear();
    expect(producer.build().pathVertices[0]).toMatchObject({
      ax: 100,
      ay: 200,
    });

    const transformOwner = context.localScene.forOwner('transform-preview');
    transformOwner.overrideNode(path.id, {
      transform: { x: 150, y: 250, width: 100, height: 100, rotation: 0 },
    });
    expect(producer.build().pathVertices[0]).toMatchObject({
      ax: 150,
      ay: 250,
    });
    transformOwner.clear();
    expect(producer.build().pathVertices[0]).toMatchObject({
      ax: 100,
      ay: 200,
    });
  });
});

describe('ChromeProducer — live Auto Layout selection', () => {
  it.each(['padding', 'gap'] as const)(
    'updates the selected Hug frame width during and after a %s preview',
    async (field) => {
      const graph = createStandaloneSceneGraph();
      const frame = createTestNode('frame', {
        transform: { width: 100, height: 20 },
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'hug', vertical: 'fixed' },
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
            distribution: { mode: 'packed', gap: 0 },
          },
        },
      });
      graph.addNode(frame);
      const childCount = field === 'gap' ? 2 : 1;
      const childWidth = 100 / childCount;
      for (let index = 0; index < childCount; index++) {
        graph.addNode(
          createTestNode('rect', {
            transform: { x: index * childWidth, width: childWidth, height: 20 },
          }),
          frame.id,
        );
      }
      const context = makeContext(
        {},
        { graph, selectedIds: new Set([frame.id]) },
      );
      context.state.commit = async (_label, action) => {
        await action(graph, {
          getPageIds: () => ['page'],
          scene: () => graph,
        });
      };
      const producer = new ChromeProducer(context);
      const session = new LayoutLiveEditSession({
        state: context.state,
        localScene: context.localScene,
      });
      try {
        expect(producer.build().selection[0]?.bbox.w).toBe(100);
        session.begin();
        const target = nodeSceneTarget(frame.id);
        const intent =
          field === 'padding'
            ? createSetPropertyIntent(
                target,
                componentFieldTarget('children', [
                  'flexLayout',
                  'padding',
                  'right',
                ] as const),
                20,
              )
            : createSetPropertyIntent(
                target,
                componentFieldTarget('children', [
                  'flexLayout',
                  'distribution',
                  'gap',
                ] as const),
                20,
              );
        session.preview([intent]);
        expect(
          context.localScene.getEffectiveNode(frame.id)?.components.transform
            .width,
        ).toBe(120);
        expect
          .soft(
            producer.build().selection[0]?.bbox.w,
            'live preview selection width',
          )
          .toBe(120);
        await session.commit(`Edit ${field}`);
        expect(graph.getNode(frame.id)?.components.transform.width).toBe(120);
        expect(context.localScene.isEmpty()).toBe(true);
        expect(
          producer.build().selection[0]?.bbox.w,
          'committed selection width',
        ).toBe(120);
      } finally {
        session.cancel();
        producer.dispose();
      }
    },
  );
});

describe('ChromeProducer — live Auto Layout hover', () => {
  it('tracks a hovered child through gap preview revisions and commit', async () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 100, y: 40, width: 100, height: 20 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'hug', vertical: 'fixed' },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          distribution: { mode: 'packed', gap: 0 },
        },
      },
    });
    const first = createTestNode('rect', {
      transform: { width: 50, height: 20 },
    });
    const hovered = createTestNode('rect', {
      transform: { x: 50, width: 50, height: 20 },
    });
    graph.addNode(frame);
    graph.addNode(first, frame.id);
    graph.addNode(hovered, frame.id);
    const context = makeContext({}, { graph, hoveredId: hovered.id });
    context.state.commit = async (_label, action) => {
      await action(graph, { getPageIds: () => ['page'], scene: () => graph });
    };
    const producer = new ChromeProducer(context);
    const session = new LayoutLiveEditSession({
      state: context.state,
      localScene: context.localScene,
    });
    try {
      // Warm both caches with the committed position before the preview moves it.
      expect(hoverAnchors(producer.build())).toEqual([
        { x: 150, y: 40 },
        { x: 200, y: 40 },
        { x: 200, y: 60 },
        { x: 150, y: 60 },
      ]);
      const revision = graph.getVersion();
      session.begin();
      for (const gap of [30, 10]) {
        session.preview([
          createSetPropertyIntent(
            nodeSceneTarget(frame.id),
            componentFieldTarget('children', [
              'flexLayout',
              'distribution',
              'gap',
            ] as const),
            gap,
          ),
        ]);
        expect(context.presence.getLocalPresence()).toBeNull();
        expect(graph.getVersion()).toBe(revision);
        expect(
          context.localScene.getEffectiveNode(hovered.id)?.components.transform
            .x,
        ).toBe(50 + gap);
        expect
          .soft(hoverAnchors(producer.build()), `gap ${gap} preview`)
          .toEqual([
            { x: 150 + gap, y: 40 },
            { x: 200 + gap, y: 40 },
            { x: 200 + gap, y: 60 },
            { x: 150 + gap, y: 60 },
          ]);
      }
      await session.commit('Edit gap');
      expect(context.localScene.isEmpty()).toBe(true);
      expect(graph.getNode(hovered.id)?.components.transform.x).toBe(60);
      expect(hoverAnchors(producer.build())).toEqual([
        { x: 160, y: 40 },
        { x: 210, y: 40 },
        { x: 210, y: 60 },
        { x: 160, y: 60 },
      ]);
    } finally {
      session.cancel();
      producer.dispose();
    }
  });
});

describe('ChromeProducer — gesture-transient chrome (gap 1)', () => {
  it('previews instance Hug sizing from bound occurrence text without changing the source', () => {
    const { graph, instanceIds, columnId } = cardDesign(1, { inColumn: true });
    const metrics: TextLayoutMetricsProvider = {
      internFont: () => 1,
      measureText: ({ revision }) => ({
        revision,
        logicalSize: { width: 120, height: 40 },
        firstLine: { blockSize: 20, baselineFromTop: 15 },
      }),
    };
    const context = makeContext(
      {},
      {
        graph,
        selectedIds: new Set([columnId!]),
        componentIndex: createTestComponentIndex(graph, 'page'),
      },
    );
    context.getTextLayoutMetricsProvider = () => metrics;
    const store = autoLayoutCanvasPreviewStore(context);
    const version = graph.getVersion();
    try {
      store.setPreview({
        target: { kind: 'node', nodeId: columnId! },
        kind: 'container-sizing',
        axis: 'horizontal',
        value: 'hug',
      });
      expect(store.resolve()).toEqual([
        {
          axis: 'horizontal',
          label: '130',
          points: [
            { x: 0, y: 0 },
            { x: 130, y: 0 },
            { x: 130, y: 50 },
            { x: 0, y: 50 },
          ],
        },
      ]);
      expect(graph.getVersion()).toBe(version);
      expect(
        graph.getNode(instanceIds[0]!)!.components.transform,
      ).toMatchObject({ width: 30, height: 20 });
    } finally {
      store.clearPreview();
      graph.destroy();
    }
  });

  it('uses measured occurrence height for an instance min-width boundary', () => {
    const { graph, instanceIds } = cardDesign(1);
    const instanceId = instanceIds[0]!;
    graph.updateComponent(instanceId, 'layoutChild', {
      ...DEFAULT_FLEX_ITEM_LAYOUT,
      bounds: { horizontal: { min: 70 }, vertical: {} },
    });
    const context = makeContext(
      {},
      {
        graph,
        selectedIds: new Set([instanceId]),
        componentIndex: createTestComponentIndex(graph, 'page'),
      },
    );
    context.getTextLayoutMetricsProvider = () => ({
      internFont: () => 1,
      measureText: ({ revision }) => ({
        revision,
        logicalSize: { width: 120, height: 40 },
        firstLine: { blockSize: 20, baselineFromTop: 15 },
      }),
    });
    const store = autoLayoutCanvasPreviewStore(context);
    const version = graph.getVersion();
    try {
      store.setPreview({
        target: { kind: 'node', nodeId: instanceId },
        kind: 'bound',
        axis: 'horizontal',
        bound: 'min',
      });
      expect(store.resolve()).toEqual([
        {
          axis: 'horizontal',
          label: 'Min 70',
          points: [
            { x: 0, y: 0 },
            { x: 70, y: 0 },
            { x: 70, y: 50 },
            { x: 0, y: 50 },
          ],
        },
      ]);
      expect(graph.getVersion()).toBe(version);
    } finally {
      store.clearPreview();
      graph.destroy();
    }
  });

  it('omits a sizing preview whose occurrence text cannot be measured within the batch', () => {
    const { graph, columnId } = cardDesign(1, {
      inColumn: true,
      overrideFor: () => 'x'.repeat(5000),
    });
    const context = makeContext(
      {},
      {
        graph,
        selectedIds: new Set([columnId!]),
        componentIndex: createTestComponentIndex(graph, 'page'),
      },
    );
    const measureText = vi.fn<TextLayoutMetricsProvider['measureText']>();
    context.getTextLayoutMetricsProvider = () => ({
      internFont: () => 1,
      measureText,
    });
    const store = autoLayoutCanvasPreviewStore(context);
    try {
      store.setPreview({
        target: { kind: 'node', nodeId: columnId! },
        kind: 'container-sizing',
        axis: 'horizontal',
        value: 'hug',
      });
      expect(store.resolve()).toEqual([]);
      expect(measureText).not.toHaveBeenCalled();
    } finally {
      store.clearPreview();
      graph.destroy();
    }
  });

  it('previews Fill and min/max boundaries without changing the scene', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createTestNode('frame', {
      transform: { width: 320, height: 120 },
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'hug', vertical: 'fixed' },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    });
    const child = createTestNode('rect', {
      transform: { width: 100, height: 20 },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        bounds: { horizontal: { max: 400 }, vertical: {} },
      },
    });
    graph.addNode(parent);
    graph.addNode(child, parent.id);
    const context = makeContext(
      {},
      { graph, selectedIds: new Set([child.id]) },
    );
    const store = autoLayoutCanvasPreviewStore(context);
    const producer = new ChromeProducer(context);
    const version = graph.getVersion();
    store.setPreview({
      target: { kind: 'node', nodeId: child.id },
      axis: 'horizontal',
      kind: 'child-sizing',
      value: 'fill',
    });
    const preview = producer.build();
    expect(preview.labels).toContainEqual(
      expect.objectContaining({ text: '320' }),
    );
    expect(preview.autoLayoutMarks).toContainEqual(
      expect.objectContaining({
        kind: 'content-dash',
        points: [
          { x: 0, y: 0 },
          { x: 320, y: 0 },
          { x: 320, y: 20 },
          { x: 0, y: 20 },
        ],
      }),
    );
    expect(graph.getNode(child.id)?.components.transform.width).toBe(100);
    expect(graph.getVersion()).toBe(version);
    store.setPreview({
      target: { kind: 'node', nodeId: child.id },
      axis: 'horizontal',
      kind: 'bound',
      bound: 'max',
    });
    expect(producer.build().labels).toContainEqual(
      expect.objectContaining({ text: 'Max 400' }),
    );
    store.clearPreview();
    expect(producer.build().autoLayoutMarks).toEqual([
      {
        kind: 'content-dash',
        points: [
          { x: 0, y: 0 },
          { x: 320, y: 0 },
          { x: 320, y: 120 },
          { x: 0, y: 120 },
        ],
        color: context.state.getTheme().selectionColor,
        state: 'emphasized',
      },
    ]);
  });

  it('keeps the preview boundary but hides its label when an existing canvas label occupies it', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { width: 100, height: 80 },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        bounds: { horizontal: { min: 80 }, vertical: {} },
      },
    });
    graph.addNode(frame);
    const context = makeContext(
      {},
      { graph, selectedIds: new Set([frame.id]) },
    );
    autoLayoutCanvasPreviewStore(context).setPreview({
      target: { kind: 'node', nodeId: frame.id },
      kind: 'bound',
      axis: 'horizontal',
      bound: 'min',
    });
    const occupied: FlatChromeLabel = {
      anchorX: 40,
      anchorY: 0,
      tangentX: 1,
      tangentY: 0,
      normalX: 0,
      normalY: -1,
      gapPx: 8,
      fontSize: 11,
      color: 0x000000ff,
      align: 'center',
      text: 'Frame name',
    };
    const inputs = { context, pointer: null, occupiedLabels: [occupied] };
    const chrome = collectAutoLayoutCanvasChrome(inputs);
    expect(chrome.marks).toContainEqual(
      expect.objectContaining({ kind: 'content-dash' }),
    );
    expect(chrome.labels.map((label) => label.text)).not.toContain('Min 80');
  });

  it('uses existing selected-frame name labels when suppressing a colliding preview badge', () => {
    const graph = createStandaloneSceneGraph();
    const frame = {
      ...createTestNode('frame', {
        transform: { width: 100, height: 80 },
        children: { flexLayout: DEFAULT_FLEX_LAYOUT },
        layoutChild: {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          bounds: { horizontal: { min: 80 }, vertical: {} },
        },
      }),
      name: 'A very long Auto Layout frame name',
    };
    graph.addNode(frame);
    const context = makeContext(
      {},
      { graph, selectedIds: new Set([frame.id]) },
    );
    autoLayoutCanvasPreviewStore(context).setPreview({
      target: { kind: 'node', nodeId: frame.id },
      kind: 'bound',
      axis: 'horizontal',
      bound: 'min',
    });
    const chrome = new ChromeProducer(context).build();
    expect(chrome.labels.some((label) => label.text.startsWith('A very'))).toBe(
      true,
    );
    expect(chrome.labels.some((label) => label.text === 'Min 80')).toBe(false);
    expect(chrome.autoLayoutMarks).toContainEqual(
      expect.objectContaining({ kind: 'content-dash' }),
    );
  });

  it('clears a sizing preview when selection changes, including multi-selection', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    graph.addNode(frame);
    const selectedIds = new Set([frame.id]);
    const context = makeContext({}, { graph, selectedIds });
    const store = autoLayoutCanvasPreviewStore(context);
    store.setPreview({
      target: { kind: 'node', nodeId: frame.id },
      axis: 'horizontal',
      kind: 'container-sizing',
      value: 'hug',
    });
    expect(store.resolve()).toHaveLength(1);
    selectedIds.add('other');
    expect(store.resolve()).toEqual([]);
    selectedIds.delete('other');
    expect(store.resolve()).toEqual([]);
  });

  it('maps a minimum boundary through a rotated ancestor without moving the scene', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createTestNode('frame', {
      transform: { x: 50, y: 30, rotation: 90, width: 300, height: 200 },
    });
    const child = createTestNode('rect', {
      transform: { x: 10, y: 20, width: 100, height: 40 },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        bounds: { horizontal: { min: 70 }, vertical: {} },
      },
    });
    graph.addNode(parent);
    graph.addNode(child, parent.id);
    const context = makeContext(
      {},
      { graph, selectedIds: new Set([child.id]) },
    );
    const store = autoLayoutCanvasPreviewStore(context);
    store.setPreview({
      target: { kind: 'node', nodeId: child.id },
      axis: 'horizontal',
      kind: 'bound',
      bound: 'min',
    });
    const preview = store.resolve()[0]!;
    expect(preview.label).toBe('Min 70');
    expect(
      Math.hypot(
        preview.points[1].x - preview.points[0].x,
        preview.points[1].y - preview.points[0].y,
      ),
    ).toBeCloseTo(70);
    expect(preview.points[1].x).toBeCloseTo(preview.points[0].x);
    expect(graph.getNode(child.id)?.components.transform.width).toBe(100);
    graph.updateComponent(parent.id, 'appearance', { locked: true });
    expect(store.resolve()).toEqual([]);
  });

  it('previews all authored limits and omits absent bounds', () => {
    const graph = createStandaloneSceneGraph();
    const child = createTestNode('rect', {
      transform: { width: 100, height: 40 },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        bounds: { horizontal: { min: 70, max: 300 }, vertical: { max: 60 } },
      },
    });
    graph.addNode(child);
    const context = makeContext(
      {},
      { graph, selectedIds: new Set([child.id]) },
    );
    const store = autoLayoutCanvasPreviewStore(context);
    store.setPreview({
      target: { kind: 'node', nodeId: child.id },
      kind: 'bounds',
    });
    expect(store.resolve().map((item) => item.label)).toEqual([
      'Min 70',
      'Max 300',
      'Max 60',
    ]);
    graph.updateComponent(child.id, 'layoutChild', {
      bounds: { horizontal: {}, vertical: {} },
    });
    expect(store.resolve()).toEqual([]);
  });

  it('respects restricted instance sizing and previews authored occurrence bounds without mutation', () => {
    const graph = createStandaloneSceneGraph();
    const layerId = componentLayerId('child');
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    const variant = {
      ...createTestNode('frame', {
        transform: { width: 200, height: 100 },
        componentVariant: { coordinates: {} },
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
          },
        },
      }),
      id: 'variant',
    };
    const child = createTestNode('rect', {
      transform: { width: 40, height: 20 },
      componentLayer: { id: layerId },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        bounds: { horizontal: { min: 70 }, vertical: {} },
      },
    });
    const instance = createTestNode('frame', {
      transform: { x: 300, y: 100, width: 200, height: 100 },
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(child, variant.id);
    graph.addNode(instance);
    const target = {
      kind: 'instance-layer',
      instanceId: instance.id,
      layerPath: [layerId],
    } as const;
    const context = makeContext(
      {},
      {
        graph,
        componentIndex: createTestComponentIndex(graph, 'page'),
        selection: targetSelection([target]),
      },
    );
    const store = autoLayoutCanvasPreviewStore(context);
    const before = graph.getVersion();
    store.setPreview({
      target,
      kind: 'child-sizing',
      axis: 'horizontal',
      value: 'fill',
    });
    expect(store.resolve()).toEqual([]);
    store.setPreview({
      target,
      kind: 'bound',
      axis: 'horizontal',
      bound: 'min',
    });
    const preview = store.resolve()[0]!;
    expect(preview.label).toBe('Min 70');
    expect(preview.points).toEqual([
      { x: 300, y: 100 },
      { x: 370, y: 100 },
      { x: 370, y: 120 },
      { x: 300, y: 120 },
    ]);
    expect(graph.getVersion()).toBe(before);
    expect(
      graph.getNode(child.id)?.components.layoutChild?.sizing.horizontal,
    ).toBe('fixed');
    expect(
      graph.getNode(instance.id)?.components.instanceOverrides?.properties,
    ).toEqual([]);
  });

  it('emits the published insertion slot with a creation tool and no spacing pointer', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { width: 200, height: 120 },
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          padding: { top: 10, right: 20, bottom: 30, left: 40 },
        },
      },
    });
    graph.addNode(frame);
    const context = makeContext({}, { graph, activeTool: 'shapes' });
    publishAutoLayoutInsertion(
      context,
      chooseAutoLayoutInsertion(context, frame.id, { x: 50, y: 50 }),
    );
    const producer = new ChromeProducer(context);
    expect(producer.build().autoLayoutMarks).toEqual([
      {
        kind: 'insertion-slot',
        points: [
          { x: 40, y: 10 },
          { x: 40, y: 90 },
          { x: 40, y: 10 },
          { x: 40, y: 90 },
        ],
        color: context.state.getTheme().selectionColor,
        state: 'emphasized',
      },
    ]);
    publishAutoLayoutInsertion(context, null);
    expect(producer.build().autoLayoutMarks).toEqual([]);
  });

  it('chooses a Wrap row end segment after that row, not at the next row start', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { width: 140, height: 120 },
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          wrap: true,
          padding: { top: 10, right: 10, bottom: 10, left: 10 },
          distribution: { mode: 'packed', gap: 20 },
          counterAxis: { mode: 'auto', gap: 30 },
        },
      },
    });
    graph.addNode(frame);
    for (const [x, y] of [
      [10, 10],
      [70, 10],
      [10, 60],
      [70, 60],
    ] as const) {
      graph.addNode(
        createTestNode('rect', { transform: { x, y, width: 40, height: 20 } }),
        frame.id,
      );
    }
    const context = makeContext({}, { graph, activeTool: 'shapes' });
    const rowEnd = chooseAutoLayoutInsertion(context, frame.id, {
      x: 125,
      y: 20,
    });
    expect(rowEnd).toMatchObject({ flowSlot: 2, structuralIndex: 2 });
    expect(rowEnd?.segment).toEqual([
      { x: 110, y: 10 },
      { x: 110, y: 30 },
    ]);
    expect(
      chooseAutoLayoutInsertion(context, frame.id, { x: 15, y: 70 })?.segment,
    ).toEqual([
      { x: 10, y: 60 },
      { x: 10, y: 80 },
    ]);
  });

  it('emits no transient chrome when no gesture is active', () => {
    const chrome = new ChromeProducer(makeContext()).build();
    expect(chrome.marquee).toBeNull();
    expect(chrome.snapLines).toEqual([]);
    expect(chrome.penGuides).toEqual([]);
  });

  it('includes the marquee rect (min corner + abs size) from the active marquee', () => {
    const chrome = new ChromeProducer(
      makeContext({
        marquee: { startX: 50, startY: 80, currentX: 10, currentY: 20 },
      }),
    ).build();
    // start (50,80) → current (10,20): normalized to top-left (10,20), size (40,60).
    expect(chrome.marquee).toEqual({ x: 10, y: 20, w: 40, h: 60 });
  });

  it('includes the active snap guides on the chrome state', () => {
    const guides: SnapLine[] = [
      { axis: 'x', value: 100, sourceId: 's1', from: 0, to: 500, contacts: [] },
      { axis: 'y', value: 250, sourceId: 's2', from: 0, to: 500, contacts: [] },
    ];
    const chrome = new ChromeProducer(
      makeContext({ snapGuides: guides }),
    ).build();
    expect(chrome.snapLines).toEqual([
      { axis: 0, value: 100, from: 0, to: 500, contacts: [] },
      { axis: 1, value: 250, from: 0, to: 500, contacts: [] },
    ]);
  });

  it('includes pen-creation chrome (vertices + rubber-band guide) from the pen gesture', () => {
    const pen: PenPreviewState = {
      vertices: [
        { x: 0, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
        {
          x: 40,
          y: 0,
          handleIn: null,
          handleOut: null,
          vertexType: 'straight',
        },
      ],
      completedSubPaths: [],
      cursorWorld: { x: 80, y: 30 },
      parentWorldAffine: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
    };
    const chrome = new ChromeProducer(makeContext({ pen })).build();
    // Two anchor squares for the two placed vertices.
    expect(chrome.pathVertices.length).toBeGreaterThanOrEqual(2);
    // One rubber-band guide: last vertex (40,0) → cursor (80,30).
    const rubber = chrome.penGuides.find((g) => g.isRubberBand);
    expect(rubber).toMatchObject({ x1: 40, y1: 0, x2: 80, y2: 30 });
  });
});

function addRect(
  graph: SceneGraph,
  transform: { x: number; y: number; width: number; height: number },
): string {
  const node = createTestNode('rect', {
    transform: { ...transform, rotation: 0 },
  });
  graph.addNode(node);
  return node.id;
}

/** The hover outline this frame, read back as the corners it draws. */
function hoverAnchors(chrome: FlatChromeState): Point[] {
  return contourAnchors(chrome.hover?.contour ?? []);
}

/**
 * Selecting an element does NOT take its hover outline away. That rule made
 * sense while the two were the same rectangle and one simply covered the other;
 * the selection frame is now a rectangle with handles and the hover outline
 * traces the element's real contour, so suppressing hover threw away the only
 * thing on screen showing the shape itself.
 *
 * The rule is pinned HERE, not on `collectHoverChrome`, because the collector
 * no longer receives the selection at all — there is nothing left to assert
 * about it in isolation. What has to stay true is that the producer, reading a
 * live selection and a live hover off the state provider, emits the outline
 * anyway; a re-introduced gate would most naturally land at this call site.
 */
describe('ChromeProducer — hover outline over a selected element', () => {
  it.each([
    { count: 2000, selectedHover: true, visible: true },
    { count: 2001, selectedHover: true, visible: false },
    { count: 2001, selectedHover: false, visible: true },
  ])(
    '$count members, selectedHover=$selectedHover: hover follows the aggregate outline policy',
    ({ count, selectedHover, visible }) => {
      const graph = createStandaloneSceneGraph();
      const ids: string[] = [];
      graph.batchUpdate(() => {
        for (let index = 0; index < count; index++) {
          ids.push(
            addRect(graph, { x: index * 20, y: 0, width: 12, height: 12 }),
          );
        }
      });
      const other = addRect(graph, { x: 0, y: 100, width: 12, height: 12 });
      const producer = new ChromeProducer(
        makeContext(
          {},
          {
            graph,
            selectedIds: new Set(ids),
            hoveredId: selectedHover ? ids[0]! : other,
          },
        ),
      );
      try {
        const chrome = producer.build();
        expect(chrome.hover !== null).toBe(visible);
        if (count > 2000) expect(chrome.selection).toHaveLength(1);
      } finally {
        producer.dispose();
      }
    },
  );

  it('outlines a selected element the pointer is still resting on', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph, { x: 10, y: 20, width: 80, height: 40 });

    const chrome = new ChromeProducer(
      makeContext({}, { graph, selectedIds: new Set([id]), hoveredId: id }),
    ).build();

    expect(chrome.hover).not.toBeNull();
    expect(hoverAnchors(chrome)).toEqual([
      { x: 10, y: 20 },
      { x: 90, y: 20 },
      { x: 90, y: 60 },
      { x: 10, y: 60 },
    ]);
    // …alongside the selection frame, which is untouched: both are on screen.
    expect(chrome.selection).toHaveLength(1);
    expect(chrome.selection[0]).toMatchObject({
      bbox: { x: 10, y: 20, w: 80, h: 40 },
      showHandles: true,
    });
  });

  it('hides selection, hover and working indicator hits for a departing subtree', () => {
    const graph = createStandaloneSceneGraph();
    const ancestor = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
    });
    graph.addNode(ancestor);
    const inside = createTestNode('rect', {
      transform: { x: 10, y: 20, width: 80, height: 40, rotation: 0 },
    });
    graph.addNode(inside, ancestor.id);
    const context = makeContext(
      {},
      { graph, selectedIds: new Set([inside.id]), hoveredId: inside.id },
    );
    const staging = new ArrivalStaging({
      getGraph: () => graph,
      getActivePageId: () => 'page',
      isEmitted: () => true,
      canAdmit: () => true,
      getEditingNodeId: () => null,
      isGestureActive: () => false,
      isGeometrySettled: () => true,
      requestFrame: () => {},
      markNodesDirty: () => {},
    });
    context.staging = staging;
    const producer = new ChromeProducer(context);
    try {
      producer.setWorkingFrames([ancestor.id]);
      const before = producer.build();
      expect(before.hover).not.toBeNull();
      expect(before.selection).toHaveLength(1);
      const { quad } = producer.readWorkingIndicator(ancestor.id)!.bounds;
      const x = (quad[0].x + quad[2].x) / 2;
      const y = (quad[0].y + quad[2].y) / 2;
      expect(producer.hitTestWorkingIndicator(x, y)).toBe(ancestor.id);
      const departure = staging.port.beginDeparture({
        pageId: 'page',
        rootIds: [ancestor.id],
      });
      expect(producer.readWorkingIndicator(ancestor.id)).toBeNull();
      expect(producer.hitTestWorkingIndicator(x, y)).toBeNull();
      const during = producer.build();
      expect(during.hover).toBeNull();
      expect(during.selection).toHaveLength(0);
      departure.end();
      const after = producer.build();
      expect(after.hover).not.toBeNull();
      expect(after.selection).toHaveLength(1);
    } finally {
      producer.dispose();
      staging.dispose();
    }
  });

  it('outlines the element under the pointer, not the rest of the selection', () => {
    const graph = createStandaloneSceneGraph();
    const hovered = addRect(graph, { x: 0, y: 0, width: 40, height: 20 });
    const other = addRect(graph, { x: 200, y: 100, width: 60, height: 30 });

    const chrome = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          selectedIds: new Set([hovered, other]),
          hoveredId: hovered,
        },
      ),
    ).build();

    expect(hoverAnchors(chrome)).toEqual([
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 20 },
      { x: 0, y: 20 },
    ]);
  });

  /**
   * The component families reach the outline through a second collector
   * (`resolvedTargetHoverChrome`, chosen whenever the hovered target resolves
   * with a root instance). It carried the same suppression, and an instance
   * that kept quiet while a plain rectangle spoke would be two products either
   * side of a boundary the user cannot see.
   */
  it('outlines a selected instance the pointer is still resting on', () => {
    const graph = createStandaloneSceneGraph();
    const instance = createTestNode('frame', {
      transform: { x: 10, y: 20, width: 80, height: 40, rotation: 0 },
      instance: { componentSetId: 'set', variantId: 'variant' },
    });
    graph.addNode(instance);

    const chrome = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          selectedIds: new Set([instance.id]),
          hoveredId: instance.id,
        },
      ),
    ).build();

    expect(chrome.hover).not.toBeNull();
    expect(hoverAnchors(chrome)).toEqual([
      { x: 10, y: 20 },
      { x: 90, y: 20 },
      { x: 90, y: 60 },
      { x: 10, y: 60 },
    ]);
  });

  // Instance hover uses a separate collector but obeys the same gesture gate.
  it('suppresses the resolved instance hover path during resize', () => {
    const graph = createStandaloneSceneGraph();
    const instance = createTestNode('frame', {
      transform: { x: 10, y: 20, width: 80, height: 40, rotation: 0 },
      instance: { componentSetId: 'set', variantId: 'variant' },
    });
    graph.addNode(instance);

    const chrome = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          hoveredId: instance.id,
          localPresence: boxGesturePresence('resize', instance.id, {
            x: 10,
            y: 20,
            width: 160,
            height: 80,
            rotation: 0,
          }),
        },
      ),
    ).build();

    expect(chrome.hover).toBeNull();
  });

  /**
   * The DRAG half of the rule above, asked of the three pieces the producer
   * composes rather than of the producer.
   *
   * This is where the stale-outline fault lived: a resolved instance's outline measured
   * from the committed document sat around empty canvas while the drag carried
   * the instance away. The fix stops DRAWING that outline, which is a decision
   * about what to show — so the geometry underneath it is pinned here, below the
   * gate, where hiding the outline cannot take the proof away with it. Reverting
   * that fix therefore cannot silently re-expose the bug.
   *
   * A drag's presence x/y are true WORLD positions, decoded by a different
   * branch of `effectiveTransform` than a box gesture's parent-local pair, so
   * the resize case above genuinely does not cover this one.
   */
  it('places a dragged instance layer outline where the drag is holding it', () => {
    const graph = createStandaloneSceneGraph();
    const instance = createTestNode('frame', {
      transform: { x: 10, y: 20, width: 80, height: 40, rotation: 0 },
      instance: { componentSetId: 'set', variantId: 'variant' },
    });
    graph.addNode(instance);

    const wtc = new WorldTransformCache();
    const drawn = presenceSceneGraph(
      graph,
      wtc,
      dragPresence(graph, instance.id, 210, 120),
    );
    const resolved = resolveSceneTarget({
      pageId: 'page',
      graph: drawn,
      components: EMPTY_COMPONENT_INDEX,
      target: nodeSceneTarget(instance.id),
    })!;

    const hover = resolvedTargetHoverChrome(resolved)!;
    expect(contourAnchors(hover.contour)).toEqual([
      { x: 210, y: 120 },
      { x: 290, y: 120 },
      { x: 290, y: 160 },
      { x: 210, y: 160 },
    ]);
  });

  /**
   * The tool condition is the one that stays. A selected, hovered element under
   * a creation tool is still silent — only the "unless selected" clause went.
   */
  it('still says nothing under a tool other than move', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph, { x: 10, y: 20, width: 80, height: 40 });

    const chrome = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          selectedIds: new Set([id]),
          hoveredId: id,
          activeTool: 'rectangle',
        },
      ),
    ).build();

    expect(chrome.hover).toBeNull();
  });
});

/**
 * While something is being MOVED the canvas stops drawing what describes the
 * element and keeps what says where it is going.
 *
 * The two halves are asserted apart because they are two different reasons. The
 * selection frame, its handles, the corner knobs, the size badge and the hover
 * outline all answer "what am I holding?", which the user can see for
 * themselves once it is under the pointer — so they go. The snap guides, the
 * measurements and the drop-target highlight answer "where will it land?",
 * which is the whole reason the screen is being watched during a drag — so they
 * stay, untouched.
 *
 * Selection controls disappear only during a move. Resize and rotate keep
 * their controls; hover outlines are suppressed during every active edit.
 */
describe('ChromeProducer — chrome a move gets out of the way of', () => {
  it('updates all corner squares together as zoom crosses their overlap point', () => {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph, { x: 10, y: 20, width: 16, height: 40 });
    let scale = 0.5;
    const producer = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          selectedIds: new Set([id]),
          getViewport: () => ({ x: 300, y: -50, scale }),
        },
      ),
    );

    expect(producer.build().selection[0]?.handleMask).toBe(0xff);
    scale = 0.49;
    expect(producer.build().selection[0]?.handleMask).toBe(0xf0);
    scale = 0.5;
    expect(producer.build().selection[0]?.handleMask).toBe(0xff);
  });

  /**
   * The size badges this frame — the labels a selection contributes.
   *
   * Identified by the dimension text rather than by `kind`, which no longer
   * separates them: a badge is drawn exactly as a selected container name is,
   * so both ride the wire as `'text'`. Nothing in these fixtures NAMES a frame
   * `"80 × 40"`, which is the only way this could pick up the wrong record.
   */
  const DIMENSION_TEXT = /^\d+(\.\d+)? × \d+(\.\d+)?$/;
  function sizeBadges(chrome: FlatChromeState): readonly FlatChromeLabel[] {
    return chrome.labels.filter((label) => DIMENSION_TEXT.test(label.text));
  }

  function selectedRect(): { graph: SceneGraph; id: string } {
    const graph = createStandaloneSceneGraph();
    const id = addRect(graph, { x: 10, y: 20, width: 80, height: 40 });
    return { graph, id };
  }

  it('keeps native readonly selection and hover contours while hiding editing controls', () => {
    const { graph, id } = selectedRect();
    const opts: ContextOptions = {
      graph,
      selectedIds: new Set([id]),
      hoveredId: id,
    };
    const producer = new ChromeProducer(makeContext({}, opts));
    try {
      expect(producer.build().selection[0]?.showHandles).toBe(true);
      opts.editable = false;
      const readonly = producer.build();
      expect(readonly.selection).toHaveLength(1);
      expect(readonly.selection[0]?.showHandles).toBe(false);
      expect(readonly.hover).not.toBeNull();
      expect(readonly.cornerHandles).toEqual([]);
      expect(readonly.pathVertices).toEqual([]);
      expect(readonly.autoLayoutMarks).toEqual([]);
      opts.editable = true;
      expect(producer.build().selection[0]?.showHandles).toBe(true);
      expect(producer.build().cornerHandles).toHaveLength(1);
    } finally {
      producer.dispose();
      graph.destroy();
    }
  });

  it('draws the frame, its handles, the corner knobs, the badge and the outline with no gesture running', () => {
    const { graph, id } = selectedRect();

    const chrome = new ChromeProducer(
      makeContext({}, { graph, selectedIds: new Set([id]), hoveredId: id }),
    ).build();

    expect(chrome.selection).toHaveLength(1);
    expect(chrome.selection[0]).toMatchObject({ showHandles: true });
    expect(chrome.cornerHandles).toHaveLength(1);
    expect(sizeBadges(chrome)).toHaveLength(1);
    expect(chrome.hover).not.toBeNull();
  });

  it.each(['rect', 'frame'] as const)(
    'keeps the selected %s outline stable during a repeat click and only hides it after movement',
    async (type) => {
      const graph = createStandaloneSceneGraph();
      const node = createTestNode(type, {
        transform: { x: 10, y: 20, width: 200, height: 200, rotation: 0 },
      });
      graph.addNode(node);
      const h = makeHarness(graph);
      h.selection.selectedIds.add(node.id);
      const handler = new SelectionHandler();
      const context: SharedEngineContext = {
        ...h.ctx,
        lodFlags: { ...FULL_DETAIL },
        interactionTasks: new InteractionTaskScope(),
        getPlugin: <T>(name: string): T | undefined =>
          name === 'selection'
            ? (handler as unknown as T)
            : h.ctx.getPlugin<T>(name),
      };
      handler.init(context);
      const producer = new ChromeProducer(context);
      const canvas = makeCanvas();
      try {
        handler.onPointerMove(move(100, 100), canvas);
        const idle = producer.build();
        expect(idle.hover).not.toBeNull();
        handler.onPointerDown(down(100, 100), canvas);
        const pressed = producer.build();
        expect(pressed.hover).toEqual(idle.hover);
        expect(pressed.selection).toEqual(idle.selection);
        handler.onPointerMove(move(100.5, 100.5), canvas);
        expect(producer.build().hover).toEqual(idle.hover);
        await handler.onPointerUp(up(100.5, 100.5), canvas);
        expect(producer.build().hover).toEqual(idle.hover);

        handler.onPointerDown(down(100, 100), canvas);
        handler.onPointerMove(move(150, 150), canvas);
        expect(producer.build().hover).toBeNull();
        expect(context.presence.getLocalPresence()?.kind).toBe('drag');
        handler.onCancel('pointer-cancel');
        handler.onPointerMove(move(100, 100), canvas);
        expect(producer.build().hover).toEqual(idle.hover);
      } finally {
        handler.destroy();
        producer.dispose();
      }
    },
  );

  it('draws none of them while the element is being moved', () => {
    const { graph, id } = selectedRect();

    const chrome = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          selectedIds: new Set([id]),
          hoveredId: id,
          localPresence: dragPresence(graph, id, 210, 120),
        },
      ),
    ).build();

    expect(chrome.selection).toEqual([]);
    expect(chrome.cornerHandles).toEqual([]);
    expect(sizeBadges(chrome)).toEqual([]);
    expect(chrome.hover).toBeNull();
  });

  it('suppresses hover while a local-scene edit owns input, even without presence', () => {
    const { graph, id } = selectedRect();
    const chrome = new ChromeProducer(
      makeContext(
        { isHoverSuppressed: true },
        { graph, selectedIds: new Set([id]), hoveredId: id },
      ),
    ).build();
    expect(chrome.hover).toBeNull();
    expect(chrome.selection).toHaveLength(1);
  });

  it.each([
    'drag',
    'resize',
    'rotate',
    'scale',
    'creation',
    'corner-radius',
    'local-transform',
  ] as const)(
    'suppresses stale hover during a %s preview and restores it after release',
    (kind) => {
      const { graph, id } = selectedRect();
      const opts: ContextOptions = {
        graph,
        selectedIds: new Set([id]),
        hoveredId: id,
        localPresence: {
          gestureId: 'hover-test',
          kind,
          nodeIds: [id],
          overrides: new Map(),
        },
      };
      const producer = new ChromeProducer(makeContext({}, opts));
      expect(producer.build().hover).toBeNull();
      opts.localPresence = null;
      expect(producer.build().hover).not.toBeNull();
    },
  );

  it('keeps the snap guides on screen throughout the move', () => {
    const { graph, id } = selectedRect();
    const guides: SnapLine[] = [
      { axis: 'x', value: 100, sourceId: 's1', from: 0, to: 500, contacts: [] },
      { axis: 'y', value: 250, sourceId: 's2', from: 0, to: 500, contacts: [] },
    ];

    const chrome = new ChromeProducer(
      makeContext(
        { snapGuides: guides },
        {
          graph,
          selectedIds: new Set([id]),
          localPresence: dragPresence(graph, id, 210, 120),
        },
      ),
    ).build();

    expect(chrome.snapLines).toEqual([
      { axis: 0, value: 100, from: 0, to: 500, contacts: [] },
      { axis: 1, value: 250, from: 0, to: 500, contacts: [] },
    ]);
  });

  /**
   * The drop-target highlight rides the same collector as the selection frame
   * and is emitted through the same wire array, so the one that describes the
   * DESTINATION has to be told apart from the ones that describe the element.
   * Hiding it with them would take away the only thing on screen saying which
   * frame the element is about to land in.
   */
  it('keeps the highlight on the frame the move is aimed into', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
    });
    graph.addNode(frame);
    const id = addRect(graph, { x: 10, y: 20, width: 80, height: 40 });

    const chrome = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          selectedIds: new Set([id]),
          dropTargetFrameId: frame.id,
          localPresence: dragPresence(graph, id, 210, 120),
        },
      ),
    ).build();

    expect(chrome.selection).toHaveLength(1);
    expect(chrome.selection[0]).toMatchObject({
      isDropTarget: true,
      showHandles: false,
      bbox: { x: 0, y: 0, w: 400, h: 300 },
    });
  });

  it.each(['resize', 'rotate', 'scale'] as const)(
    'keeps the frame and its handles through a %s, whose handle is the thing being held',
    (kind) => {
      const { graph, id } = selectedRect();

      const chrome = new ChromeProducer(
        makeContext(
          {},
          {
            graph,
            selectedIds: new Set([id]),
            hoveredId: id,
            localPresence: boxGesturePresence(kind, id, {
              x: 10,
              y: 20,
              width: 160,
              height: 80,
              rotation: 0,
            }),
          },
        ),
      ).build();

      expect(chrome.selection).toHaveLength(1);
      expect(chrome.selection[0]).toMatchObject({
        showHandles: true,
        bbox: { x: 10, y: 20, w: 160, h: 80 },
      });
      expect(sizeBadges(chrome)).toHaveLength(1);
      // The badge is kept in order to READ it, so what it says has to be the
      // box the gesture is holding this frame — 160 × 80 — and not the 80 × 40
      // still committed to the document. A badge that survived the gesture
      // reporting the size the element had before it started would be worse
      // than no badge at all.
      expect(sizeBadges(chrome)[0]!.text).toBe('160 × 80');
      expect(chrome.hover).toBeNull();
    },
  );

  /**
   * Drag creation is the OTHER gesture with a profile, and its profile now
   * decides its corner knobs the same way a move's does — the producer reads
   * `cornerRadius` off whichever profile is in force rather than naming the two
   * gesture kinds itself. That behaviour predates this ticket and had no test;
   * routing it through the profile is what makes one necessary, because a field
   * nothing reads back is a field that can be flipped without anything noticing.
   *
   * Creation keeps its frame, its handles and its badge — only the knobs and the
   * rotation control go.
   */
  it('keeps the creation frame and badge while still hiding its corner knobs', () => {
    const { graph, id } = selectedRect();

    const chrome = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          selectedIds: new Set([id]),
          // Deliberately NOT the committed 80 × 40: a drag-creation box that
          // matched what is already in the document could not tell a badge
          // tracking the gesture from one reporting the scene.
          localPresence: creationPresence(id, {
            x: 10,
            y: 20,
            width: 140,
            height: 65,
            rotation: 0,
          }),
        },
      ),
    ).build();

    expect(chrome.selection).toHaveLength(1);
    expect(chrome.selection[0]).toMatchObject({
      showHandles: true,
      bbox: { x: 10, y: 20, w: 140, h: 65 },
    });
    expect(sizeBadges(chrome)).toHaveLength(1);
    // The badge is the only readout of the box being drawn, so it says what the
    // pointer is sizing right now, not what the node was seeded with.
    expect(sizeBadges(chrome)[0]!.text).toBe('140 × 65');
    expect(chrome.cornerHandles).toEqual([]);
  });

  /**
   * Both endings of a move go through the same door: the gesture releases its
   * presence, whether it committed or was thrown away. So there is one rule to
   * hold — the chrome is decided by what presence says THIS frame, never by a
   * flag a completed move would have to remember to lower.
   */
  it('brings everything back the moment the move releases its presence, committed or cancelled', () => {
    const { graph, id } = selectedRect();
    let live: GesturePresence | null = dragPresence(graph, id, 210, 120);
    // ONE producer across both frames, so a latch that survived the gesture
    // would still be set on the second build.
    const opts: ContextOptions = {
      graph,
      selectedIds: new Set([id]),
      hoveredId: id,
      get localPresence() {
        return live;
      },
    };

    const producer = new ChromeProducer(makeContext({}, opts));

    expect(producer.build().selection).toEqual([]);

    live = null;

    const after = producer.build();
    expect(after.selection).toHaveLength(1);
    expect(after.selection[0]).toMatchObject({ showHandles: true });
    expect(after.cornerHandles).toHaveLength(1);
    expect(sizeBadges(after)).toHaveLength(1);
    expect(after.hover).not.toBeNull();
  });

  /**
   * A multi-element move draws a light outline per member ON TOP of the one
   * handle-bearing box per scope, and a badge per scope. All of them describe
   * what is being held, so all of them go — the count of elements is not what
   * the rule turns on.
   */
  it('draws nothing for either element of a two-element move', () => {
    const graph = createStandaloneSceneGraph();
    const a = addRect(graph, { x: 0, y: 0, width: 40, height: 20 });
    const b = addRect(graph, { x: 200, y: 100, width: 60, height: 30 });

    const opts = {
      graph,
      selectedIds: new Set([a, b]),
      hoveredId: a,
    } satisfies ContextOptions;

    const still = new ChromeProducer(makeContext({}, opts)).build();
    // Two light per-member outlines + one handle-bearing scope box.
    expect(still.selection).toHaveLength(3);
    expect(sizeBadges(still)).toHaveLength(1);

    const moving = new ChromeProducer(
      makeContext(
        {},
        {
          ...opts,
          localPresence: dragPresenceMany(graph, [
            { nodeId: a, x: 30, y: 15 },
            { nodeId: b, x: 230, y: 115 },
          ]),
        },
      ),
    ).build();

    expect(moving.selection).toEqual([]);
    expect(sizeBadges(moving)).toEqual([]);
    expect(moving.hover).toBeNull();
  });

  /**
   * A layer selected INSIDE an instance reaches the selection frame through a
   * second collector entirely. It has to obey the same rule: an instance whose
   * frame stayed put while a plain rectangle's went away would be two products
   * on either side of a boundary the user cannot see.
   */
  it('draws no frame for a selected instance layer while the move runs', () => {
    const graph = createStandaloneSceneGraph();
    const layerId = componentLayerId('label');
    const set = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    const variant = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      componentVariant: { coordinates: {} },
    });
    const source = createTestNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 20, rotation: 0 },
      componentLayer: { id: layerId },
    });
    const instance = createTestNode('frame', {
      transform: { x: 300, y: 100, width: 100, height: 100, rotation: 0 },
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(source, variant.id);
    graph.addNode(instance);

    const componentIndex: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        nodeId === set.id
          ? { address: { pageId, nodeId }, node: set, scene: graph }
          : undefined,
      getComponentSet: ({ nodeId }) => (nodeId === set.id ? set : undefined),
      getVariant: ({ variantId }) =>
        variantId === variant.id ? variant : undefined,
      getVariantLayer: ({ layerPath }) =>
        layerPath.length === 1 && layerPath[0] === layerId ? source : undefined,
      getInstances: () => [],
    };
    const selection = targetSelection([
      { kind: 'instance-layer', instanceId: instance.id, layerPath: [layerId] },
    ]);

    const still = new ChromeProducer(
      makeContext({}, { graph, componentIndex, selection }),
    ).build();
    // The component accent is what says this frame came from the resolved-target
    // collector rather than the concrete one, so the move rule below is being
    // read on the path it is meant for.
    expect(still.selection).toHaveLength(1);
    expect(still.selection[0]).toMatchObject({
      usesComponentAccent: true,
      showHandles: false,
    });

    const moving = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          componentIndex,
          selection,
          localPresence: dragPresence(graph, instance.id, 500, 260),
        },
      ),
    ).build();
    expect(moving.selection).toEqual([]);
  });
});

describe('ChromeProducer — persistent Component Set outlines', () => {
  function addComponentSet(graph: SceneGraph, variantCount: number) {
    const set = createTestNode('frame', {
      transform: { x: 10, y: 20, width: 300, height: 180, rotation: 0 },
      componentSet: { defaultVariantId: 'placeholder', variantAxes: [] },
    });
    graph.addNode(set);
    for (let index = 0; index < variantCount; index++) {
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      graph.addNode(variant, set.id);
      if (index === 0) {
        graph.updateComponent(set.id, 'componentSet', {
          defaultVariantId: variant.id,
        });
      }
    }
    return set;
  }

  it('emits a rectangular wrapper only when a Component Set has at least two variants', () => {
    const oneVariantGraph = createStandaloneSceneGraph();
    addComponentSet(oneVariantGraph, 1);
    expect(
      new ChromeProducer(makeContext({}, { graph: oneVariantGraph })).build()
        .componentSetOutlines,
    ).toEqual([]);

    const twoVariantGraph = createStandaloneSceneGraph();
    const set = addComponentSet(twoVariantGraph, 2);
    expect(
      new ChromeProducer(makeContext({}, { graph: twoVariantGraph })).build()
        .componentSetOutlines,
    ).toEqual([{ x: 10, y: 20, w: 300, h: 180 }]);

    twoVariantGraph.removeNode(twoVariantGraph.getChildIds(set.id)[1]!);
    expect(
      new ChromeProducer(makeContext({}, { graph: twoVariantGraph })).build()
        .componentSetOutlines,
    ).toEqual([]);
  });

  it('projects a Component Set wrapper through its live transform override', () => {
    const graph = createStandaloneSceneGraph();
    const set = addComponentSet(graph, 2);
    const localPresence: GesturePresence = {
      gestureId: 'component-set-live-resize',
      kind: 'resize',
      nodeIds: [set.id],
      overrides: new Map([
        [
          set.id,
          {
            transform: {
              ...set.components.transform,
              x: 110,
              y: 220,
              width: 450,
              height: 270,
            },
          },
        ],
      ]),
    };

    const chrome = new ChromeProducer(
      makeContext({}, { graph, localPresence }),
    ).build();

    expect(chrome.componentSetOutlines).toEqual([
      { x: 110, y: 220, w: 450, h: 270 },
    ]);
  });

  it('invalidates the committed Component Set wrapper cache on a live presence frame', () => {
    const graph = createStandaloneSceneGraph();
    const set = addComponentSet(graph, 2);
    const opts: ContextOptions = { graph, localPresence: null };
    const producer = new ChromeProducer(makeContext({}, opts));

    expect(producer.build(emptyDirty()).componentSetOutlines).toEqual([
      { x: 10, y: 20, w: 300, h: 180 },
    ]);

    opts.localPresence = {
      gestureId: 'component-set-cached-live-resize',
      kind: 'resize',
      nodeIds: [set.id],
      overrides: new Map([
        [
          set.id,
          {
            transform: {
              ...set.components.transform,
              x: 110,
              y: 220,
              width: 450,
              height: 270,
            },
          },
        ],
      ]),
    };

    expect(
      producer.build({ ...emptyDirty(), isEmpty: false, presence: true })
        .componentSetOutlines,
    ).toEqual([{ x: 110, y: 220, w: 450, h: 270 }]);
  });

  it('projects the auto-fit wrapper from a variant live drag before commit', () => {
    const graph = createStandaloneSceneGraph();
    const set = addComponentSet(graph, 2);
    const [firstId, secondId] = graph.getChildIds(set.id);
    graph.updateComponent(firstId!, 'transform', {
      x: 20,
      y: 20,
      width: 100,
      height: 80,
      rotation: 0,
    });
    graph.updateComponent(secondId!, 'transform', {
      x: 160,
      y: 20,
      width: 100,
      height: 80,
      rotation: 0,
    });
    graph.updateComponent(set.id, 'transform', {
      x: 10,
      y: 20,
      width: 280,
      height: 120,
      rotation: 0,
    });

    const second = graph.getNode(secondId!)!;
    const localPresence: GesturePresence = {
      gestureId: 'component-set-variant-live-drag',
      kind: 'drag',
      nodeIds: [second.id],
      overrides: new Map([
        [
          second.id,
          {
            transform: {
              ...second.components.transform,
              // World x/y: move the second variant +100 along the set's X axis.
              x: 270,
              y: 40,
            },
          },
        ],
      ]),
    };

    const chrome = new ChromeProducer(
      makeContext({}, { graph, localPresence }),
    ).build();

    // The committed auto-fit pass will grow the wrapper from 280 to 380.
    // Live chrome must already show that final box, without a pointerup jump.
    expect(chrome.componentSetOutlines).toEqual([
      { x: 10, y: 20, w: 380, h: 120 },
    ]);
  });

  it('fails the live auto-fit wrapper closed when any variant transform is non-finite', () => {
    const graph = createStandaloneSceneGraph();
    const set = addComponentSet(graph, 2);
    const [firstId] = graph.getChildIds(set.id);
    const first = graph.getNode(firstId!)!;
    const localPresence: GesturePresence = {
      gestureId: 'component-set-invalid-variant-live-drag',
      kind: 'drag',
      nodeIds: [first.id],
      overrides: new Map([
        [
          first.id,
          {
            transform: {
              ...first.components.transform,
              x: Number.POSITIVE_INFINITY,
              y: first.components.transform.y,
            },
          },
        ],
      ]),
    };

    const chrome = new ChromeProducer(
      makeContext({}, { graph, localPresence }),
    ).build();

    expect(chrome.componentSetOutlines).toEqual([]);
  });

  it('keeps auto-fit stable when a live drag carries the set and its variants together', () => {
    const graph = createStandaloneSceneGraph();
    const set = addComponentSet(graph, 2);
    const [firstId, secondId] = graph.getChildIds(set.id);
    graph.updateComponent(firstId!, 'transform', {
      x: 20,
      y: 20,
      width: 100,
      height: 80,
      rotation: 0,
    });
    graph.updateComponent(secondId!, 'transform', {
      x: 160,
      y: 20,
      width: 100,
      height: 80,
      rotation: 0,
    });
    graph.updateComponent(set.id, 'transform', {
      x: 10,
      y: 20,
      width: 280,
      height: 120,
      rotation: 0,
    });

    const localPresence: GesturePresence = {
      gestureId: 'component-set-carried-live-drag',
      kind: 'drag',
      nodeIds: [set.id, firstId!, secondId!],
      overrides: new Map([
        [
          set.id,
          {
            transform: {
              ...set.components.transform,
              x: 110,
              y: 220,
            },
          },
        ],
        [
          firstId!,
          {
            transform: {
              ...graph.getNode(firstId!)!.components.transform,
              x: 130,
              y: 240,
            },
          },
        ],
        [
          secondId!,
          {
            transform: {
              ...graph.getNode(secondId!)!.components.transform,
              x: 270,
              y: 240,
            },
          },
        ],
      ]),
    };

    const chrome = new ChromeProducer(
      makeContext({}, { graph, localPresence }),
    ).build();

    expect(chrome.componentSetOutlines).toEqual([
      { x: 110, y: 220, w: 280, h: 120 },
    ]);
  });
});

/**
 * Production-wiring coverage for the frame-name container labels (the bug a user
 * hit on the live render-core `/editor`: a top-level frame showed NO name). The
 * gesture-transient tests above seed an EMPTY graph and never assert labels emit,
 * so they don't guard the `ChromeProducer.build → collectContainerLabelsChrome`
 * wire. These do: drive the FULL producer with real frame nodes and assert the
 * label record reaches `chrome.labels` with the show/hide rules
 *   (top-level shows, nested-in-frame hides, LOD gate, ellipsis, collision).
 *
 * Anchor/font/color resolution + the deterministic 8px/char measurer live in the
 * shared `layoutContainerLabels` (covered by its own suite); here we assert the
 * producer ROUTES through it for a real scene. The DOM canvas measurer is absent
 * under jsdom, so the producer falls back to a `{ width: 0 }` box — which makes
 * `truncateToWidth` keep the full name (0 < maxWidth always) — so ellipsis is
 * driven from the dedicated layout suite, not here.
 */
function addFrame(
  graph: SceneGraph,
  name: string,
  transform: {
    x: number;
    y: number;
    width: number;
    height: number;
    rotation?: number;
  },
  parentId: string | null = null,
): string {
  const node = createTestNode('frame', { transform });
  node.name = name;
  graph.addNode(node, parentId);
  return node.id;
}

describe('ChromeProducer — container labels (frame names)', () => {
  it('uses the effective semantic name of an instance root', () => {
    const graph = createStandaloneSceneGraph();
    const source = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    set.name = 'Source card';
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    source.addNode(set);
    source.addNode(variant, set.id);
    const instance = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: {
        properties: [
          {
            layerPath: [],
            property: { kind: 'node-field', field: 'name' },
            value: { kind: 'value', value: 'Renamed instance' },
          },
        ],
      },
    });
    instance.id = 'instance';
    instance.name = 'Stale instance';
    graph.addNode(instance);
    const componentIndex: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        pageId === 'page' && nodeId === set.id
          ? {
              address: { pageId: 'components', nodeId },
              node: set,
              scene: source,
            }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'components' && nodeId === set.id ? set : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'components' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? variant
          : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    };

    const chrome = new ChromeProducer(
      makeContext({}, { graph, componentIndex }),
    ).build();

    expect(chrome.labels.map(({ text }) => text)).toEqual(['Renamed instance']);
  });

  it("emits a label for a top-level frame carrying its top edge's placement + name", () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'Frame 1', { x: 10, y: 20, width: 300, height: 150 });

    const chrome = new ChromeProducer(makeContext({}, { graph })).build();

    expect(chrome.labels).toHaveLength(1);
    // Upright frame: the visual top edge IS the local top edge, running left to
    // right from the box's top-left corner, with the outside direction up-screen.
    expect(chrome.labels[0]).toMatchObject({
      anchorX: 10,
      anchorY: 20,
      tangentX: 1,
      tangentY: 0,
      normalX: 0,
      normalY: -1,
      align: 'start',
      fontSize: 10,
      text: 'Frame 1',
    });
    // Idle (unselected, unhovered) → theme-default gray, opaque (0xRRGGBBAA).
    expect(chrome.labels[0]!.color).toBe(
      ((CONTAINER_LABEL_COLOR_LIGHT << 8) | 0xff) >>> 0,
    );
  });

  it('HIDES the label of a frame nested inside another frame (nested-hide)', () => {
    const graph = createStandaloneSceneGraph();
    const outerId = addFrame(graph, 'Outer', {
      x: 0,
      y: 0,
      width: 400,
      height: 400,
    });
    addFrame(
      graph,
      'Inner',
      { x: 20, y: 20, width: 100, height: 100 },
      outerId,
    );

    const chrome = new ChromeProducer(makeContext({}, { graph })).build();

    // Only the top-level frame labels; the nested child is suppressed.
    expect(chrome.labels.map((l) => l.text)).toEqual(['Outer']);
  });

  it('keeps names that fit at far zoom and hides names when even the ellipsis cannot fit', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'Frame 1', { x: 0, y: 0, width: 300, height: 150 });
    addFrame(graph, 'A', { x: 1000, y: 0, width: 20, height: 150 });

    const chrome = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          getViewport: () => ({ x: 0, y: 0, scale: 0.15 }),
          lodFlags: { ...FULL_DETAIL, showContainerLabels: false },
        },
      ),
      (text, size) => ({ width: text.length * size * 0.6, height: size }),
    ).build();

    expect(chrome.labels).toHaveLength(1);
    expect(chrome.labels[0]).toMatchObject({ fitBasedVisibility: true });
  });

  it('keeps a working indicator when the name no longer fits and resolves hover only while it is visible', () => {
    const graph = createStandaloneSceneGraph();
    const id = addFrame(graph, 'Long name', {
      x: 0,
      y: 50,
      width: 100,
      height: 150,
    });
    let scale = 0.18;
    let panX = 0;
    const producer = new ChromeProducer(
      makeContext(
        {},
        {
          graph,
          getViewport: () => ({ x: panX, y: 0, scale }),
          lodFlags: { ...FULL_DETAIL, showContainerLabels: false },
        },
      ),
      (text, fontSize) => ({
        width: text.length * fontSize * 0.6,
        height: fontSize,
      }),
    );
    producer.setWorkingFrames([id]);
    expect(producer.build().labels.map((label) => label.text)).toEqual(['…']);
    scale = 0.1;
    expect(producer.build().labels).toEqual([]);
    const indicator = producer.readWorkingIndicator(id)!;
    const [corner, , opposite] = indicator.bounds.quad;
    const x = (corner.x + opposite.x) / 2;
    const y = (corner.y + opposite.y) / 2;
    expect(producer.hitTestWorkingIndicator(x, y)).toBe(id);
    expect(producer.hitTestLabel(x, y)).toBeNull();
    panX = 40;
    expect(producer.hitTestWorkingIndicator(x, y)).toBeNull();
    expect(producer.hitTestWorkingIndicator(x + panX, y)).toBe(id);
    scale = 0.055;
    expect(producer.build().labels).toEqual([]);
    expect(producer.readWorkingIndicator(id)).toBeNull();
    expect(producer.hitTestWorkingIndicator(x + panX, y)).toBeNull();
    scale = 1;
    producer.build();
    expect(producer.readWorkingIndicator(id)).not.toBeNull();
    producer.setWorkingFrames([]);
    expect(producer.hitTestWorkingIndicator(x, y)).toBeNull();
    expect(producer.readWorkingIndicator(id)).toBeNull();
  });

  it('keeps a colliding working frame name when its own indicator cannot be placed', () => {
    const graph = createStandaloneSceneGraph();
    const wide = addFrame(graph, 'A', {
      x: 0,
      y: 100,
      width: 100,
      height: 200,
    });
    const narrow = addFrame(graph, 'B long', {
      x: 83,
      y: 100,
      width: 13,
      height: 40,
    });
    const producer = new ChromeProducer(
      makeContext({}, { graph }),
      (text, fontSize) => ({ width: text.length * 7, height: fontSize }),
    );
    producer.setWorkingFrames([narrow, wide]);
    expect(producer.build().labels.map((label) => label.text)).toEqual([
      'A',
      '…',
    ]);
    expect(producer.readWorkingIndicator(wide)).not.toBeNull();
    expect(producer.readWorkingIndicator(narrow)).toBeNull();
  });

  it('gives a working frame priority over a larger idle frame at the same edge', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'Idle', { x: 0, y: 100, width: 200, height: 200 });
    const working = addFrame(graph, 'Work', {
      x: 0,
      y: 100,
      width: 100,
      height: 40,
    });
    const producer = new ChromeProducer(
      makeContext({}, { graph }),
      (text, fontSize) => ({ width: text.length * 7, height: fontSize }),
    );
    expect(producer.build().labels.map((label) => label.text)).toEqual(['Idle']);
    producer.setWorkingFrames([working]);
    expect(producer.build().labels.map((label) => label.text)).toEqual(['Work']);
    expect(producer.readWorkingIndicator(working)).not.toBeNull();
  });

  it('uses the rotated indicator quad for hover', () => {
    const graph = createStandaloneSceneGraph();
    const id = addFrame(graph, 'Rotated', {
      x: 20,
      y: 100,
      width: 140,
      height: 60,
      rotation: 30,
    });
    const producer = new ChromeProducer(makeContext({}, { graph }));
    producer.setWorkingFrames([id]);
    producer.build();
    const { quad, aabb } = producer.readWorkingIndicator(id)!.bounds;
    expect(
      producer.hitTestWorkingIndicator(
        (quad[0].x + quad[2].x) / 2,
        (quad[0].y + quad[2].y) / 2,
      ),
    ).toBe(id);
    expect(producer.hitTestWorkingIndicator(aabb.x, aabb.y)).toBeNull();
  });

  it('flags a selected frame label as selected (color resolution covered by the layout suite)', () => {
    const graph = createStandaloneSceneGraph();
    const id = addFrame(graph, 'Picked', {
      x: 0,
      y: 0,
      width: 300,
      height: 150,
    });

    const idle = new ChromeProducer(makeContext({}, { graph })).build();
    const picked = new ChromeProducer(
      makeContext({}, { graph, selectedIds: new Set([id]) }),
    ).build();
    // Selection flips the color away from the idle gray default.
    expect(picked.labels[0]!.color).not.toBe(idle.labels[0]!.color);
  });
});

/**
 * Click-to-select on a container's NAME label. `SelectionHandler` resolves the
 * hit test via `getPlugin('containerLabels').hitTestLabel`; under render-core the
 * `ChromeProducer` is that provider (the previous label producer that used
 * to answer it isn't in the fork). The hit area is the PAINTED TEXT only — a
 * click past the name but still inside the (wider) frame box must NOT select,
 * and on a turned frame that painted text is a TURNED rectangle.
 */
describe('ChromeProducer — container-label hit test (click-to-select)', () => {
  // Deterministic measurer (jsdom has no canvas 2d): 8px/char wide, height = fontSize.
  const hitMeasure = (text: string, fontSize: number) => ({
    width: text.length * 8,
    height: fontSize,
  });

  /**
   * The label's own screen footprint for `id`, derived the way the layout pass
   * derives it: resolve the placement off the node's box, project it at the
   * identity viewport, measure the text. Asserting against THIS quad is what
   * makes the tests say "clickable where painted" rather than restating an
   * arithmetic the producer could have got wrong in the same direction.
   */
  function labelBounds(graph: SceneGraph, id: string) {
    const node = graph.getNode(id)!;
    const t = node.components.transform;
    const placement = resolveBoxLabelPlacement(
      {
        x: t.x,
        y: t.y,
        width: t.width,
        height: t.height,
        rotation: t.rotation,
        skew: t.skew ?? 0,
      },
      CONTAINER_NAME_PLACEMENT,
    )!;
    const fontSize = getDisplayConfig(node).containerLabelFontSizePx;
    return boxLabelBounds(
      projectBoxLabelPlacement(placement, { x: 0, y: 0, scale: 1 }),
      hitMeasure(node.name, fontSize),
    );
  }

  function producerWithFrame() {
    const graph = createStandaloneSceneGraph();
    // Frame far wider (300) than its 7-char name (56px) — so a click past the
    // text but still within the frame width proves the hit area is the TEXT.
    const id = addFrame(graph, 'Frame 1', {
      x: 10,
      y: 20,
      width: 300,
      height: 150,
    });
    const producer = new ChromeProducer(makeContext({}, { graph }), hitMeasure);
    return { producer, id, aabb: labelBounds(graph, id).aabb };
  }

  it('hovers, selects and drags the same adjacent frame label at 1% zoom', () => {
    const graph = createStandaloneSceneGraph();
    const left = addFrame(graph, 'A', {
      x: 1000,
      y: 5000,
      width: 900,
      height: 4000,
    });
    const right = addFrame(graph, 'B', {
      x: 2000,
      y: 5000,
      width: 900,
      height: 3000,
    });
    const harness = makeHarness(graph);
    const canvas = makeCanvas();
    const handler = new SelectionHandler();
    harness.ctx.state.getViewport = () => ({ x: 0, y: 0, scale: 0.01 });
    const context: SharedEngineContext = {
      ...harness.ctx,
      canvas,
      lodFlags: { ...FULL_DETAIL, showContainerLabels: false },
      interactionTasks: new InteractionTaskScope(),
      getPlugin: <T>(name: string): T | undefined =>
        name === 'containerLabels'
          ? (producer as unknown as T)
          : harness.ctx.getPlugin<T>(name),
    };
    const producer = new ChromeProducer(context, hitMeasure);
    handler.init(context);
    try {
      expect(producer.build().labels.map(({ text }) => text)).toEqual([
        'A',
        'B',
      ]);
      handler.onPointerMove(move(21, 38), canvas);
      expect(harness.selection.hoveredId).toBe(right);
      handler.onPointerMove(move(17, 38), canvas);
      expect(harness.selection.hoveredId).toBe(left);
      handler.onPointerDown(down(17, 38), canvas);
      expect([...harness.selection.selectedIds]).toEqual([left]);
      handler.onPointerMove(move(40, 38), canvas);
      expect(context.presence.getLocalPresence()?.nodeIds).toEqual([left]);
    } finally {
      handler.onCancel('pointer-cancel');
      handler.destroy();
      producer.dispose();
    }
  });

  it('accepts reveal records and an animation callback on its public serialize method', () => {
    const producer = new ChromeProducer(makeContext());
    const reveals = [{ id: 12, clip: 0.25, opacity: 0.5 }];
    const animations = vi.fn(() => []);
    expect(producer.serialize(emptyDirty(), reveals, animations)).toEqual(
      producer.serialize(emptyDirty(), () => ({ sceneReveals: reveals, animations: [] })),
    );
    expect(animations).toHaveBeenCalledOnce();
    producer.dispose();
  });

  it('paints and hits a label exposed by enlarging the canvas without a pan', () => {
    const graph = createStandaloneSceneGraph();
    const id = addFrame(graph, 'Far', { x: 600, y: 80, width: 100, height: 50 });
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 100;
    const producer = new ChromeProducer({ ...makeContext({}, { graph }), canvas }, hitMeasure);
    const bounds = labelBounds(graph, id).aabb;
    const point = [bounds.x + 4, bounds.y + 4] as const;
    expect(producer.build(emptyDirty()).labels).toEqual([]);
    expect(producer.hitTestLabel(...point)).toBeNull();
    canvas.width = 800;
    expect(producer.build({ ...emptyDirty(), viewport: true }).labels.map(({ text }) => text)).toEqual(['Far']);
    expect(producer.hitTestLabel(...point)?.nodeId).toBe(id);
    producer.dispose();
  });

  it('changes the painted and hittable collision winner with selection and work priority', () => {
    const graph = createStandaloneSceneGraph();
    const large = addFrame(graph, 'Large', {
      x: 0,
      y: 100,
      width: 200,
      height: 200,
    });
    const small = addFrame(graph, 'Small', {
      x: 0,
      y: 100,
      width: 100,
      height: 40,
    });
    const opts: ContextOptions = { graph, selection: nodeSelection(new Set()) };
    const producer = new ChromeProducer(makeContext({}, opts), hitMeasure);
    const { aabb } = labelBounds(graph, large);
    const hit = () =>
      producer.hitTestLabel(aabb.x + 2, aabb.y + aabb.height / 2)?.nodeId;
    const names = (dirty: DirtyFlags) =>
      producer
        .build(dirty)
        .labels.filter((label) => label.fitBasedVisibility)
        .map((label) => label.text);
    try {
      expect(names(emptyDirty())).toEqual(['Large']);
      expect(hit()).toBe(large);
      opts.selection = nodeSelection(new Set([small]));
      expect(hit()).toBe(small);
      expect(
        names({ ...emptyDirty(), selection: true, isEmpty: false }),
      ).toEqual(['Small']);
      producer.setWorkingFrames([large]);
      expect(hit()).toBe(large);
      expect(names(emptyDirty())).toEqual(['Large']);
      producer.setWorkingFrames([]);
      expect(hit()).toBe(small);
      expect(names(emptyDirty())).toEqual(['Small']);
    } finally {
      producer.dispose();
    }
  });

  it('restyles a marker-only frame on hover without emitting a blank name', () => {
    const graph = createStandaloneSceneGraph();
    const frame = addFrame(graph, 'Frame', {
      x: 0,
      y: 50,
      width: 9,
      height: 20,
    });
    const opts: ContextOptions = { graph, selection: nodeSelection(new Set()) };
    const producer = new ChromeProducer(makeContext({}, opts), hitMeasure);
    try {
      producer.setWorkingFrames([frame]);
      expect(producer.build(emptyDirty()).labels).toEqual([]);
      expect(producer.readWorkingIndicator(frame)?.opacity).toBe(1);
      opts.selection = {
        ...opts.selection!,
        hoveredTarget: { kind: 'node', nodeId: frame },
      };
      expect(
        producer.build({ ...emptyDirty(), selection: true, isEmpty: false })
          .labels,
      ).toEqual([]);
      expect(producer.readWorkingIndicator(frame)?.opacity).toBe(
        CONTAINER_LABEL_HOVER_ALPHA,
      );
    } finally {
      producer.dispose();
    }
  });

  it('selects the frame when the click lands on its name text', () => {
    const { producer, id, aabb } = producerWithFrame();
    expect(producer.hitTestLabel(aabb.x + 2, aabb.y + aabb.height / 2)?.nodeId).toBe(
      id,
    );
  });

  it('does NOT select past the text — even though the point is inside the frame width', () => {
    const { producer, aabb } = producerWithFrame();
    const x = aabb.x + aabb.width + 30; // past the name's right edge …
    expect(x).toBeLessThan(10 + 300); // … but well inside the 300px-wide frame box
    expect(producer.hitTestLabel(x, aabb.y + aabb.height / 2)).toBeNull();
  });

  it('does NOT select below the label, in the frame body', () => {
    const { producer, aabb } = producerWithFrame();
    // The name sits above the frame's top edge; below its box is the body.
    expect(
      producer.hitTestLabel(aabb.x + 2, aabb.y + aabb.height + 20),
    ).toBeNull();
  });

  it('keeps fitting names hittable while zoom detail is reduced', () => {
    const graph = createStandaloneSceneGraph();
    const id = addFrame(graph, 'Frame 1', {
      x: 10,
      y: 20,
      width: 300,
      height: 150,
    });
    const producer = new ChromeProducer(
      makeContext(
        {},
        { graph, lodFlags: { ...FULL_DETAIL, showContainerLabels: false } },
      ),
      hitMeasure,
    );
    const { aabb } = labelBounds(graph, id);
    expect(producer.hitTestLabel(aabb.x + 2, aabb.y + aabb.height / 2)?.nodeId).toBe(
      id,
    );
  });

  /**
   * A TURNED frame's name is clickable where it is DRAWN — a slanted bar along
   * the frame's visual top edge — and nowhere else.
   *
   * The two kinds of point below are the whole claim. One is inside the
   * oriented quad; the others are inside the upright box that quad fits into,
   * which is what the hit rect used to be whatever the frame was doing
   * (`[anchorX, anchorX + width] × [anchorY - height, anchorY]`). At 40° that
   * upright box is more than twice the area of the name, so it claimed large
   * wedges of empty canvas — and, on the other diagonal, lost the far end of
   * the glyphs it was supposed to cover.
   *
   * A long name is deliberate: the wedge between a slanted bar and its own AABB
   * grows with the bar's length, so this is where the two shapes differ most.
   */
  it('hits a rotated name only inside its oriented quad, not the upright box around it', () => {
    const graph = createStandaloneSceneGraph();
    const id = addFrame(graph, 'A Rather Long Frame Name', {
      x: 10,
      y: 20,
      width: 300,
      height: 150,
      rotation: 40,
    });
    const producer = new ChromeProducer(makeContext({}, { graph }), hitMeasure);
    const { quad, aabb } = labelBounds(graph, id);

    const centre = {
      x: (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4,
      y: (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4,
    };
    expect(producer.hitTestLabel(centre.x, centre.y)?.nodeId).toBe(id);

    // The two AABB corners off the bar's diagonal, pulled 2px inside the box so
    // they are unambiguously points the old upright rect contained. That each
    // is outside the quad by more than the grab padding is asserted, not
    // assumed — otherwise a future placement change could quietly leave this
    // test proving nothing.
    const strays = [
      { x: aabb.x + 2, y: aabb.y + aabb.height - 2 },
      { x: aabb.x + aabb.width - 2, y: aabb.y + 2 },
    ];
    for (const stray of strays) {
      expect(labelQuadContains(quad, stray, GRAB_HIT_PADDING)).toBe(false);
      expect(producer.hitTestLabel(stray.x, stray.y)).toBeNull();
    }
  });
});

/**
 * A frame's NAME and its SIZE BADGE are resolved by different collectors — the
 * name in `layoutContainerLabels`, the badge in `collectSelectionChrome` — and
 * neither can see the other's answer. This producer runs both in one build,
 * which is what makes it the place their two answers can be compared as the
 * product publishes them.
 *
 * REGRESSION. They were not measuring the same box. The badge took the complete
 * effective affine through `effectiveWorldBox`; the name rebuilt one from
 * `getEffectiveWorldTransform` plus the node's own local size — a projection
 * that carries position, rotation and shear but NOT the axis scale that nesting
 * shears composes. MEASURED on the fixture below: the real box is 143 × 216
 * where the rebuild says 320 × 160, and the name's anchor lands ninety-nine
 * world units from the corner it is meant to sit on, with an ellipsis budget
 * taken from an edge the frame does not have.
 *
 * What it did NOT do is put the two on non-opposite edges, though it looks at
 * first as if it must. The edge contest reads only the four edge DIRECTIONS,
 * and those come from rotation and shear alone: both derivations report the
 * same pair, so both always pick the same edge. Opposition is asserted here as
 * the contract it is, not as evidence of this bug — the ANCHOR and the EDGE
 * LENGTH are the evidence, and the second test shows the fixture can produce it.
 */
describe('ChromeProducer — the name and the size badge measure ONE box', () => {
  const measure = (text: string, fontSize: number) => ({
    width: text.length * 8,
    height: fontSize,
  });

  const NULL_PRESENCE: PresenceProvider = {
    getLocalPresence: () => null,
    getRemotePresences: () => new Map(),
    setLocalPresence: () => {},
    subscribe: () => () => {},
  } as unknown as PresenceProvider;

  /**
   * A frame under two sheared ancestors. Two shears at different angles under
   * two different rotations compose a linear map whose axes are scaled by
   * reciprocal amounts — the ancestry the rebuilt box cannot express. The
   * frame's own turn is chosen so the name lands on a long edge and the two
   * derivations are at their furthest apart.
   */
  function nestedShearScene(): { graph: SceneGraph; frameId: string } {
    const graph = createStandaloneSceneGraph();
    const outer = createTestNode('section', {
      transform: {
        x: 0,
        y: 0,
        width: 1400,
        height: 1000,
        rotation: 12,
        skew: 42,
      },
    });
    outer.name = 'Outer section';
    graph.addNode(outer, null);
    const inner = createTestNode('section', {
      transform: {
        x: 120,
        y: 90,
        width: 900,
        height: 700,
        rotation: 27,
        skew: -38,
      },
    });
    inner.name = 'Inner section';
    graph.addNode(inner, outer.id);
    const frame = createTestNode('frame', {
      transform: {
        x: 80,
        y: 60,
        width: 320,
        height: 160,
        rotation: -110,
        skew: 0,
      },
    });
    frame.name = 'Nested frame';
    graph.addNode(frame, inner.id);
    return { graph, frameId: frame.id };
  }

  /** The complete-affine box — the one projection both collectors now share. */
  function sharedBox(graph: SceneGraph, id: string) {
    return effectiveWorldBox(
      graph,
      new WorldTransformCache(),
      NULL_PRESENCE,
      id,
    )!;
  }

  /**
   * The box the name used to be laid out from: the compatibility world
   * projection plus the node's own local size. Restated here ONLY so the tests
   * can show it is a different box and that the name no longer follows it.
   */
  function rebuiltBox(graph: SceneGraph, id: string) {
    const world = getEffectiveWorldTransform(
      graph,
      new WorldTransformCache(),
      NULL_PRESENCE,
      id,
    );
    const size = getEffectiveLocalSize(graph, NULL_PRESENCE, id)!;
    return {
      x: world.x,
      y: world.y,
      width: size.width,
      height: size.height,
      rotation: world.rotation,
      skew: world.skew,
    };
  }

  it('lays the name out on the frame’s real edge under a composed axis scale', () => {
    const { graph, frameId } = nestedShearScene();
    const labels = laidOutContainerLabels({
      graph,
      presence: NULL_PRESENCE,
      worldTransformCache: new WorldTransformCache(),
      viewport: { x: 0, y: 0, scale: 1 },
      selectedIds: new Set<string>(),
      hoveredId: null,
      theme: 'light',
      measure,
    });
    const name = labels.find((label) => label.nodeId === frameId);
    expect(name).toBeDefined();

    // The anchor is a CORNER of the frame as it is actually drawn — one of the
    // four points the complete affine puts on screen — not a corner of a box
    // the same shape but the wrong size.
    const corners = getNodeWorldCorners(graph, frameId)!;
    const toNearestCorner = (point: Point) =>
      Math.min(
        ...corners.map((corner) =>
          Math.hypot(corner.x - point.x, corner.y - point.y),
        ),
      );
    expect(toNearestCorner(name!.placement.anchor)).toBeLessThan(1e-6);

    // And the ellipsis budget is that edge's real length: one of the four
    // distances between adjacent drawn corners.
    const edgeLengths = corners.map((corner, index) => {
      const next = corners[(index + 1) % 4]!;
      return Math.hypot(next.x - corner.x, next.y - corner.y);
    });
    expect(
      Math.min(
        ...edgeLengths.map((length) =>
          Math.abs(length - name!.placement.edgeLength),
        ),
      ),
    ).toBeLessThan(1e-6);
  });

  it('is a scene where the rebuilt box is a different box, so the test above cannot pass vacuously', () => {
    const { graph, frameId } = nestedShearScene();
    const shared = sharedBox(graph, frameId);
    const rebuilt = rebuiltBox(graph, frameId);

    // Nesting the shears composed an axis scale the rebuild does not carry, so
    // the two disagree about the size and about where the box sits …
    expect(shared.width).not.toBeCloseTo(rebuilt.width, 3);
    expect(shared.height).not.toBeCloseTo(rebuilt.height, 3);
    expect(
      Math.hypot(shared.x - rebuilt.x, shared.y - rebuilt.y),
    ).toBeGreaterThan(1);

    // … and the disagreement reaches the answer. A name laid out from the
    // rebuilt box anchors tens of world units off the frame's real corner —
    // which is the placement the test above would have found had the layout
    // kept following it.
    const corners = getNodeWorldCorners(graph, frameId)!;
    const fromRebuilt = resolveBoxLabelPlacement(
      rebuilt,
      CONTAINER_NAME_PLACEMENT,
    )!;
    expect(
      Math.min(
        ...corners.map((corner) =>
          Math.hypot(
            corner.x - fromRebuilt.anchor.x,
            corner.y - fromRebuilt.anchor.y,
          ),
        ),
      ),
    ).toBeGreaterThan(50);

    // The two boxes agree about rotation and shear, which is why the edge
    // contest — and therefore the name/badge opposition — never noticed. This
    // is asserted so nobody reads the test above as evidence about the pair.
    expect(shared.rotation).toBeCloseTo(rebuilt.rotation, 9);
    expect(shared.skew).toBeCloseTo(rebuilt.skew, 9);
  });

  it('still puts the name and the badge on opposite edges of that one box', () => {
    const { graph, frameId } = nestedShearScene();
    const chrome = new ChromeProducer(
      makeContext({}, { graph, selectedIds: new Set([frameId]) }),
      measure,
    ).build();

    const name = chrome.labels.find((label) => label.text === 'Nested frame');
    // The badge is no longer a distinct `kind` — it is drawn as a selected name
    // is — so it is found by the one thing that still separates them, which is
    // that only a badge reads as a pair of dimensions.
    const badge = chrome.labels.find((label) => / × /.test(label.text));
    expect(name).toBeDefined();
    expect(badge).toBeDefined();

    // The outward normals face away from each other, and both read the same way
    // up: the badge is across the box from the name, not beside it.
    expect(
      name!.normalX * badge!.normalX + name!.normalY * badge!.normalY,
    ).toBeCloseTo(-1, 6);
    expect(
      name!.tangentX * badge!.tangentX + name!.tangentY * badge!.tangentY,
    ).toBeCloseTo(1, 6);

    // Both anchors are on the frame as drawn: the name on a corner, the badge on
    // the midpoint of an edge.
    const corners = getNodeWorldCorners(graph, frameId)!;
    const midpoints = corners.map((corner, index) => {
      const next = corners[(index + 1) % 4]!;
      return { x: (corner.x + next.x) / 2, y: (corner.y + next.y) / 2 };
    });
    expect(
      Math.min(
        ...corners.map((c) =>
          Math.hypot(c.x - name!.anchorX, c.y - name!.anchorY),
        ),
      ),
    ).toBeLessThan(1e-6);
    expect(
      Math.min(
        ...midpoints.map((m) =>
          Math.hypot(m.x - badge!.anchorX, m.y - badge!.anchorY),
        ),
      ),
    ).toBeLessThan(1e-6);
  });
});

/**
 * #6: the container-label layout is the ONLY O(scene) collector (it walks
 * `getAllNodes()` + `measureText`s every label). It used to re-run on EVERY awake
 * frame, including every Partial-settle drain frame — a fixed O(scene) per-frame
 * tax. The producer now caches it and recomputes only on a label-relevant
 * `DirtyFlags` change.
 *
 * The cache is asserted BEHAVIOURALLY: a rename that ISN'T signalled in `dirty`
 * stays STALE (proof the scene wasn't re-walked); the same rename WITH its dirty
 * signal rebuilds. Pan / fill-only edits keep the cache; scale / transform /
 * selection rebuild it.
 */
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

describe('ChromeProducer — container-label caching (#6)', () => {
  it('refreshes a renamed label even before dirty flags are consumed', () => {
    const graph = createStandaloneSceneGraph();
    const id = addFrame(graph, 'Frame 1', {
      x: 0,
      y: 0,
      width: 300,
      height: 150,
    });
    const producer = new ChromeProducer(makeContext({}, { graph }));
    expect(producer.build(emptyDirty()).labels.map((l) => l.text)).toEqual([
      'Frame 1',
    ]);
    graph.updateNode(id, { name: 'Renamed' });
    expect(producer.build(emptyDirty()).labels.map((l) => l.text)).toEqual([
      'Renamed',
    ]);
    producer.dispose();
  });

  it('reuses world preparation through pan, zoom and hit testing', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'F', { x: 0, y: 0, width: 300, height: 150 });
    let viewport = { x: 0, y: 0, scale: 1 };
    const componentIndex = {
      ...EMPTY_COMPONENT_INDEX,
      subscribeComponentIndex: () => () => {},
    };
    const context = makeContext(
      {},
      { graph, componentIndex, getViewport: () => viewport },
    );
    // Scene-wide reads happen while preparing; an empty overlay over the
    // graph reads the committed map itself rather than copying it.
    const reads = vi.spyOn(graph, 'getAllNodes');
    const producer = new ChromeProducer(context);
    producer.build(emptyDirty());
    const prepared = reads.mock.calls.length;
    expect(prepared).toBeGreaterThan(0);
    viewport = { x: -500, y: 200, scale: 1 };
    producer.build({ ...emptyDirty(), isEmpty: false, viewport: true });
    viewport = { ...viewport, scale: 0.4 };
    const zoomed = producer.build({
      ...emptyDirty(),
      isEmpty: false,
      viewport: true,
    });
    producer.hitTestLabel(0, 0);
    expect(reads).toHaveBeenCalledTimes(prepared);
    const fresh = new ChromeProducer(context);
    expect(zoomed.labels).toEqual(fresh.build().labels);
    fresh.dispose();
    producer.dispose();
  });

  it.each(['committed', 'overlay'] as const)(
    'reuses the latest %s label position between release hit testing and paint',
    (source) => {
      const graph = createStandaloneSceneGraph();
      const id = addFrame(graph, 'Moving', {
        x: 0,
        y: 0,
        width: 280,
        height: 100,
      });
      const context = makeContext({}, { graph });
      const producer = new ChromeProducer(context);
      const original = producer.build(emptyDirty()).labels;
      const overlay = context.localScene.forOwner('drag');
      const dirty: DirtyFlags = {
        ...emptyDirty(),
        isEmpty: false,
        nodes: new Set([id]),
        ...(source === 'overlay'
          ? { overlayOnlyNodes: new Set([id]) }
          : {
              transformPositionOnly: new Map([[id, true]]),
              nodeTouches: new Map([
                [id, new Set<keyof NodeComponents>(['transform'])],
              ]),
            }),
      };
      if (source === 'overlay') {
        overlay.overrideNode(id, { transform: { x: 180 } });
      } else {
        graph.updateComponent(id, 'transform', { x: 180 });
      }

      const preparation = vi.spyOn(ContainerLabelPreparation.prototype, 'read');
      producer.hitTestLabel(0, 0);
      const hitSource = preparation.mock.results.at(-1)?.value;
      const moved = producer.build(dirty).labels;
      expect(preparation.mock.results.at(-1)?.value).toBe(hitSource);
      preparation.mockRestore();
      expect(moved).not.toEqual(original);
      const fresh = new ChromeProducer(context);
      expect(moved).toEqual(fresh.build().labels);
      fresh.dispose();
      producer.dispose();
    },
  );

  it('rebuilds on a scale change, a transform touch, and a selection change', () => {
    const graph = createStandaloneSceneGraph();
    const id = addFrame(graph, 'F', { x: 0, y: 0, width: 300, height: 150 });
    let viewport = { x: 0, y: 0, scale: 1 };
    const producer = new ChromeProducer(
      makeContext({}, { graph, getViewport: () => viewport }),
    );
    producer.build(emptyDirty());

    // SCALE change (ellipsis + min-width gate + collision scale with zoom) → rebuild.
    graph.updateNode(id, { name: 'S' });
    viewport = { x: 0, y: 0, scale: 2 };
    expect(
      producer
        .build({ ...emptyDirty(), isEmpty: false, viewport: true })
        .labels.map((l) => l.text),
    ).toEqual(['S']);

    // TRANSFORM touch (move / resize) → rebuild.
    graph.updateNode(id, { name: 'T' });
    const move: DirtyFlags = {
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([id]),
      nodeTouches: new Map<string, Set<keyof NodeComponents>>([
        [id, new Set(['transform'])],
      ]),
    };
    expect(producer.build(move).labels.map((l) => l.text)).toEqual(['T']);

    // SELECTION change (label color is selection-aware) → rebuild.
    graph.updateNode(id, { name: 'X' });
    expect(
      producer
        .build({ ...emptyDirty(), isEmpty: false, selection: true })
        .labels.map((l) => l.text),
    ).toEqual(['X']);

    // COMPONENT-marker touch (it recolors the label to the purple component color) →
    // rebuild. Defence-in-depth: in practice the marker co-bundles a structural change.
    graph.updateNode(id, { name: 'C' });
    const comp: DirtyFlags = {
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([id]),
      nodeTouches: new Map<string, Set<keyof NodeComponents>>([
        [id, new Set(['componentVariant'])],
      ]),
    };
    expect(producer.build(comp).labels.map((l) => l.text)).toEqual(['C']);

    // INSTANCE-marker touch can add or remove the light-purple label role.
    graph.updateNode(id, { name: 'I' });
    const instance: DirtyFlags = {
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([id]),
      nodeTouches: new Map<string, Set<keyof NodeComponents>>([
        [id, new Set(['instance'])],
      ]),
    };
    expect(producer.build(instance).labels.map((l) => l.text)).toEqual(['I']);
  });
});

/**
 * #1: `collectLayoutGridsChrome` is the SECOND O(scene) collector — it walks
 * `getAllNodes()` + a per-node `hasComponent('layoutGrids')` check. It used to
 * re-run on EVERY awake frame (a fixed O(scene) tax during any drag, even in a
 * doc with ZERO grids). The producer now caches it like the labels and recomputes
 * only on a grid-relevant `DirtyFlags` change.
 *
 * The cache is asserted BEHAVIOURALLY: a grid mutation that ISN'T signalled in
 * `dirty` stays STALE (proof the scene wasn't re-walked); the signalled mutation
 * rebuilds. Pan / zoom / fill-only edits keep the cache. Presence (a drag)
 * invalidates ONLY when the scene actually has grids — the grid-free-doc drag
 * (the headline case) never re-walks.
 */
function addGridFrame(
  graph: SceneGraph,
  transform: { x: number; y: number; width: number; height: number },
  grid: { count: number; size: number; gutter: number },
): string {
  const node = createTestNode('frame', {
    transform,
    layoutGrids: {
      grids: [
        {
          pattern: 'columns',
          visible: true,
          color: { r: 1, g: 0, b: 0, a: 0.2 },
          count: grid.count,
          size: grid.size,
          gutter: grid.gutter,
          margin: 0,
          alignment: 'min',
        },
      ],
    },
  });
  graph.addNode(node);
  return node.id;
}

describe('ChromeProducer — layout-grid caching (#1)', () => {
  it('reuses the cached bands until a grid-relevant change (STALE proof)', () => {
    const graph = createStandaloneSceneGraph();
    // count 1, size 40 → exactly ONE band.
    const id = addGridFrame(
      graph,
      { x: 0, y: 0, width: 200, height: 100 },
      { count: 1, size: 40, gutter: 0 },
    );
    const producer = new ChromeProducer(makeContext({}, { graph }));

    expect(producer.build(emptyDirty()).layoutGrids).toHaveLength(1);

    // Re-grid to TWO columns WITHOUT signalling: a re-walk would surface 2 bands;
    // the cache must hold at 1 (proof it did not re-walk the scene).
    graph.updateComponent(id, 'layoutGrids', {
      grids: [
        {
          pattern: 'columns',
          visible: true,
          color: { r: 1, g: 0, b: 0, a: 0.2 },
          count: 2,
          size: 40,
          gutter: 20,
          margin: 0,
          alignment: 'min',
        },
      ],
    });
    expect(producer.build(emptyDirty()).layoutGrids).toHaveLength(1);

    // Signal the grid change (a `layoutGrids` touch) → the walk re-runs → 2 bands.
    const gridEdit: DirtyFlags = {
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([id]),
      nodeTouches: new Map<string, Set<keyof NodeComponents>>([
        [id, new Set(['layoutGrids'])],
      ]),
    };
    expect(producer.build(gridEdit).layoutGrids).toHaveLength(2);
  });

  it('keeps the cache on a pure pan/zoom and a fill-only edit (grids are pan/zoom-invariant)', () => {
    const graph = createStandaloneSceneGraph();
    const id = addGridFrame(
      graph,
      { x: 0, y: 0, width: 200, height: 100 },
      { count: 1, size: 40, gutter: 0 },
    );
    let viewport = { x: 0, y: 0, scale: 1 };
    const producer = new ChromeProducer(
      makeContext({}, { graph, getViewport: () => viewport }),
    );
    producer.build(emptyDirty());

    // Re-grid to 2 columns; only a re-walk would surface it.
    graph.updateComponent(id, 'layoutGrids', {
      grids: [
        {
          pattern: 'columns',
          visible: true,
          color: { r: 1, g: 0, b: 0, a: 0.2 },
          count: 2,
          size: 40,
          gutter: 20,
          margin: 0,
          alignment: 'min',
        },
      ],
    });

    // Pure PAN (viewport flag, scale unchanged) → grids are pan-invariant world rects → cache holds.
    viewport = { x: -500, y: 200, scale: 1 };
    expect(
      producer.build({ ...emptyDirty(), isEmpty: false, viewport: true })
        .layoutGrids,
    ).toHaveLength(1);

    // ZOOM (scale change) → grids carry NO scale-dependent layout (unlike labels) → cache holds.
    viewport = { x: -500, y: 200, scale: 2.5 };
    expect(
      producer.build({ ...emptyDirty(), isEmpty: false, viewport: true })
        .layoutGrids,
    ).toHaveLength(1);

    // FILL-only edit → not grid-relevant (DENY-list) → cache holds.
    const fill: DirtyFlags = {
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([id]),
      nodeTouches: new Map<string, Set<keyof NodeComponents>>([
        [id, new Set(['fills'])],
      ]),
    };
    expect(producer.build(fill).layoutGrids).toHaveLength(1);
  });

  it('rebuilds on a transform touch (the world box the bands ride)', () => {
    const graph = createStandaloneSceneGraph();
    const id = addGridFrame(
      graph,
      { x: 0, y: 0, width: 200, height: 100 },
      { count: 1, size: 40, gutter: 0 },
    );
    const producer = new ChromeProducer(makeContext({}, { graph }));
    expect(producer.build(emptyDirty()).layoutGrids[0]).toMatchObject({ x: 0 });

    // Move the frame; a TRANSFORM touch is grid-relevant → the band's world x shifts.
    graph.updateComponent(id, 'transform', { x: 300 });
    const move: DirtyFlags = {
      ...emptyDirty(),
      isEmpty: false,
      nodes: new Set([id]),
      nodeTouches: new Map<string, Set<keyof NodeComponents>>([
        [id, new Set(['transform'])],
      ]),
    };
    expect(producer.build(move).layoutGrids[0]).toMatchObject({ x: 300 });
  });

  it('does NOT re-invoke the grid collector on a presence-only frame when the doc has ZERO grids (headline case)', () => {
    // A grid-free scene: an ordinary frame, no layoutGrids anywhere. (Spy on the
    // grid collector directly — the container-label collector ALSO walks
    // getAllNodes and DOES rebuild on presence, so a getAllNodes count conflates
    // the two; the spy isolates the grid walk. `vi.spyOn` keeps the real impl so
    // the cache still populates from a real result.)
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'plain', { x: 0, y: 0, width: 200, height: 100 });

    const spy = vi.spyOn(layoutGridsChromeModule, 'collectLayoutGridsChrome');
    const producer = new ChromeProducer(makeContext({}, { graph }));
    producer.build(emptyDirty()); // first build populates the cache (one walk)
    expect(spy).toHaveBeenCalledTimes(1);

    // A drag ticks presence every frame with an otherwise-empty dirty. With zero
    // grids emitted, presence must NOT invalidate the grid cache → no re-walk.
    for (let i = 0; i < 5; i++) {
      producer.build({ ...emptyDirty(), isEmpty: false, presence: true });
    }
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('does not walk a grid-free page when nodes without grids arrive, and does when one with a grid does', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'plain', { x: 0, y: 0, width: 200, height: 100 });
    const spy = vi.spyOn(layoutGridsChromeModule, 'collectLayoutGridsChrome');
    const producer = new ChromeProducer(makeContext({}, { graph }));
    producer.build(emptyDirty());
    expect(spy).toHaveBeenCalledTimes(1);

    // A paste: new nodes, reported as whole updates (no touched keys).
    const pasted = ['a', 'b', 'c'].map((name, index) =>
      addFrame(graph, name, { x: index * 300, y: 0, width: 200, height: 100 }),
    );
    producer.build({ ...emptyDirty(), isEmpty: false, nodes: new Set(pasted) });
    expect(spy).toHaveBeenCalledTimes(1);

    // One arriving node carries a grid: the walk runs and finds it.
    const gridded = addGridFrame(
      graph,
      { x: 0, y: 300, width: 200, height: 100 },
      { count: 1, size: 40, gutter: 0 },
    );
    expect(
      producer.build({
        ...emptyDirty(),
        isEmpty: false,
        nodes: new Set([gridded]),
      }).layoutGrids,
    ).toHaveLength(1);
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it('DOES re-invoke the grid collector on a presence frame when the scene has grids (bands follow a drag)', () => {
    const graph = createStandaloneSceneGraph();
    addGridFrame(
      graph,
      { x: 0, y: 0, width: 200, height: 100 },
      { count: 1, size: 40, gutter: 0 },
    );

    const spy = vi.spyOn(layoutGridsChromeModule, 'collectLayoutGridsChrome');
    const producer = new ChromeProducer(makeContext({}, { graph }));
    producer.build(emptyDirty());
    expect(spy).toHaveBeenCalledTimes(1);

    // Grids present → a presence tick invalidates so the bands can follow the drag.
    producer.build({ ...emptyDirty(), isEmpty: false, presence: true });
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});

describe('ContainerLabelPreparation source lifetime', () => {
  it('tracks overlays, committed edits and component notifications and releases subscriptions', () => {
    const graph = createStandaloneSceneGraph();
    const id = addFrame(graph, 'Frame', {
      x: 0,
      y: 0,
      width: 300,
      height: 150,
    });
    let notify: ((change: ComponentIndexChange) => void) | undefined;
    const release = vi.fn();
    const componentIndex = {
      ...EMPTY_COMPONENT_INDEX,
      subscribeComponentIndex: (
        listener: (change: ComponentIndexChange) => void,
      ) => {
        notify = listener;
        return release;
      },
    };
    const context = makeContext({}, { graph, componentIndex });
    const preparation = new ContainerLabelPreparation(context);
    const initial = preparation.read();
    expect(preparation.read()).toBe(initial);
    const owner = context.localScene.forOwner('label-preview');
    owner.overrideNode(id, { appearance: { visible: false } });
    expect(preparation.read().labels).toHaveLength(0);
    owner.addGhost(
      { ...graph.getNode(id)!, id: 'preview', name: 'Preview' },
      null,
    );
    expect(preparation.read().labels.map((label) => label.node.name)).toEqual([
      'Preview',
    ]);
    owner.reparent('preview', id);
    expect(preparation.read().labels).toHaveLength(0);
    owner.clear();
    expect(preparation.read().labels).toHaveLength(1);
    graph.updateNode(id, { name: 'Renamed' });
    const renamed = preparation.read();
    expect(renamed.labels[0]?.node.name).toBe('Renamed');
    // A set on another page that nothing here draws from changes no label.
    notify?.({ pageId: 'foreign', componentSetIds: new Set(['source']) });
    expect(preparation.read()).toBe(renamed);
    // A change of this page's index that names no nodes may change any.
    notify?.({ pageId: 'page', componentSetIds: new Set() });
    expect(preparation.read()).not.toBe(renamed);
    preparation.dispose();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('prepares a frame ghost replacing a committed shape in its original position', () => {
    const graph = createStandaloneSceneGraph();
    const shape = createTestNode('rect');
    graph.addNode(shape);
    const context = makeContext({}, { graph });
    const owner = context.localScene.forOwner('label-preview');
    const preparation = new ContainerLabelPreparation(context);
    expect(preparation.read().labels).toHaveLength(0);
    owner.addGhost({ ...createTestNode('frame'), id: shape.id, name: 'Preview' }, null);
    expect(preparation.read().labels.map(({ node }) => node.name)).toEqual(['Preview']);
    owner.clear();
    expect(preparation.read().labels).toHaveLength(0);
    preparation.dispose();
  });

  it('rebinds component subscriptions and page identity before reusing preparation', () => {
    const releases = [vi.fn(), vi.fn()];
    const sources = releases.map((release) => ({
      ...EMPTY_COMPONENT_INDEX,
      subscribeComponentIndex: () => release,
    }));
    const opts: ContextOptions = { componentIndex: sources[0] };
    const context = makeContext({}, opts);
    let pageId = 'first';
    context.state.getActivePageId = () => pageId;
    const preparation = new ContainerLabelPreparation(context);
    const first = preparation.read();
    pageId = 'second';
    const second = preparation.read();
    expect(second).not.toBe(first);
    opts.componentIndex = sources[1];
    expect(preparation.read()).not.toBe(second);
    expect(releases[0]).toHaveBeenCalledTimes(1);
    preparation.dispose();
    expect(releases[1]).toHaveBeenCalledTimes(1);
  });

  it('refreshes a presence preview without changing the committed graph', () => {
    const graph = createStandaloneSceneGraph();
    const id = addFrame(graph, 'Frame', {
      x: 0,
      y: 0,
      width: 300,
      height: 150,
    });
    const opts: ContextOptions = {
      graph,
      componentIndex: {
        ...EMPTY_COMPONENT_INDEX,
        ...{ subscribeComponentIndex: () => () => {} },
      },
    };
    const preparation = new ContainerLabelPreparation(makeContext({}, opts));
    const initial = preparation.read();
    opts.localPresence = dragPresence(graph, id, 100, 50);
    const moved = preparation.read();
    expect(moved.labels[0]?.placement).not.toEqual(
      initial.labels[0]?.placement,
    );
    opts.localPresence = null;
    expect(preparation.read().labels).toEqual(initial.labels);
    preparation.dispose();
  });
});

describe('ChromeProducer — contextual Auto Layout', () => {
  it('reads live pointer chrome and removes it after pointer leave', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { width: 240, height: 120 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      },
    });
    graph.addNode(frame);
    let pointer: AutoLayoutPointer | null = {
      worldPoint: { x: 120, y: 5 },
      target: null,
    };
    const context = makeContext(
      {},
      { graph, selectedIds: new Set([frame.id]) },
    );
    const original = context.getPlugin;
    context.getPlugin = <T>(name: string): T | undefined =>
      name === 'selection'
        ? ({
            get autoLayoutPointer() {
              return pointer;
            },
          } as T)
        : original<T>(name);
    const producer = new ChromeProducer(context);
    expect(
      producer
        .build()
        .autoLayoutMarks.filter((mark) => mark.kind === 'padding-handle'),
    ).toHaveLength(4);
    // An explicit null target means spacing lost hover arbitration, so the
    // quiet controls have no number. Publish the real winning hit next, just
    // as SelectionHandler does, before expecting the hovered padding label.
    expect(
      producer.build().autoLayoutMarks.every((mark) => mark.state === 'quiet'),
    ).toBe(true);
    expect(producer.build().labels.some((label) => label.text === '10')).toBe(
      false,
    );
    pointer = {
      ...pointer,
      target:
        resolveAutoLayoutCanvasState(context, pointer.worldPoint)?.hit ?? null,
      visualTarget: null,
    };
    expect(pointer.target?.handle.id).toBe('padding:top');
    expect(
      producer.build().autoLayoutMarks.every((mark) => mark.state === 'quiet'),
    ).toBe(true);
    expect(producer.build().labels.some((label) => label.text === '10')).toBe(
      false,
    );
    pointer = { ...pointer, visualTarget: pointer.target };
    expect(producer.build().labels.some((label) => label.text === '10')).toBe(
      true,
    );
    pointer = { ...pointer, visualTarget: null, activeHit: pointer.target };
    expect(producer.build().labels.some((label) => label.text === '10')).toBe(
      true,
    );
    pointer = null;
    expect(producer.build().autoLayoutMarks).toEqual([]);
  });
});

describe('ChromeProducer — remote collaboration', () => {
  it('filters by active page, emits selection geometry, and settles cursor animation', () => {
    const graph = createStandaloneSceneGraph();
    const node = {
      ...createTestNode('rect', {
        transform: { x: 20, y: 30, width: 50, height: 40, rotation: 30 },
      }),
      id: 'remote-node',
    };
    graph.addNode(node);
    const ctx = makeContext({}, { graph });
    let cursor = { x: 100, y: 200 };
    let pageId = 'page';
    ctx.presence.getRemoteCollaborators = () => [
      {
        id: 'view',
        connectionId: 'connection',
        viewId: 'view',
        userId: 'user',
        name: 'Remote',
        color: 0xff00ffff,
        pageId,
        cursor,
        selectedNodeIds: ['remote-node'],
      },
    ];
    let time = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => time);
    const producer = new ChromeProducer(ctx);
    expect(producer.build().cursors).toEqual([
      { ...cursor, color: 0xff00ffff, name: 'Remote' },
    ]);
    expect(producer.build().remoteSelections[0]!.rotation).toBeCloseTo(
      Math.PI / 6,
    );
    cursor = { x: 300, y: 400 };
    time = 16;
    expect(producer.build().cursors[0]!.x).toBe(100);
    expect(producer.isAnimating()).toBe(true);
    time = 32;
    expect(producer.build().cursors[0]!.x).toBeGreaterThan(100);
    time = 2000;
    expect(producer.build().cursors[0]!.x).toBe(300);
    expect(producer.isAnimating()).toBe(false);
    pageId = 'another';
    expect(producer.build().cursors).toEqual([]);
    expect(producer.build().remoteSelections).toEqual([]);
    producer.dispose();
    clock.mockRestore();
  });
});

it('wakes once when a remote text layout becomes available and releases the listener', async () => {
  const { setActiveTextLayoutSource, notifyTextLayoutSnapshotGeneration } =
    await import('../../../src/render-core/readback/activeTextLayoutSource');
  setActiveTextLayoutSource(null);
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('text');
  graph.addNode(node);
  const ctx = makeContext({}, { graph });
  const wake = vi.fn();
  ctx.requestRender = wake;
  ctx.presence.getRemoteCollaborators = () => [
    {
      id: 'view',
      connectionId: 'connection',
      viewId: 'view',
      userId: 'user',
      name: 'Peer',
      color: 0x112233ff,
      pageId: 'page',
      cursor: null,
      selectedNodeIds: [],
      textSelection: { nodeId: node.id, from: 1, to: 1 },
    },
  ];
  const producer = new ChromeProducer(ctx);
  expect(producer.build().remoteSelections).toEqual([]);
  setActiveTextLayoutSource({
    getLayoutSnapshot: () => ({
      lines: [],
      truncated: false,
      writingMode: 'horizontal-tb',
      inlineSize: 0,
      blockSize: 19,
    }),
  });
  expect(wake).toHaveBeenCalledTimes(1);
  expect(producer.build().remoteSelections).toHaveLength(1);
  notifyTextLayoutSnapshotGeneration();
  expect(wake).toHaveBeenCalledTimes(1);
  producer.dispose();
  notifyTextLayoutSnapshotGeneration();
  expect(wake).toHaveBeenCalledTimes(1);
  setActiveTextLayoutSource(null);
});

it('renders a sheared remote selection as four exact affine edges', () => {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('rect', {
    transform: { x: 20, y: 40, width: 100, height: 80, rotation: 30, skew: 25 },
  });
  graph.addNode(node);
  const ctx = makeContext({}, { graph });
  ctx.presence.getRemoteCollaborators = () => [
    {
      id: 'view',
      connectionId: 'connection',
      viewId: 'view',
      userId: 'user',
      name: 'Peer',
      color: 0x112233ff,
      pageId: 'page',
      cursor: null,
      selectedNodeIds: [node.id],
    },
  ];
  const producer = new ChromeProducer(ctx);
  const edges = producer.build().remoteSelections;
  expect(edges).toHaveLength(4);
  const corners = getNodeWorldCorners(graph, node.id)!;
  edges.forEach((edge, index) => {
    const centerX = edge.x + edge.w / 2;
    expect(centerX - (Math.cos(edge.rotation) * edge.w) / 2).toBeCloseTo(
      corners[index]!.x,
      8,
    );
    expect(edge.y - (Math.sin(edge.rotation) * edge.w) / 2).toBeCloseTo(
      corners[index]!.y,
      8,
    );
    expect(edge.color).toBe(0x112233ff);
  });
  producer.dispose();
});

describe('ChromeProducer — unchanged selection preparation', () => {
  it('measures the held selection once while hover, destination and snap chrome stay live', () => {
    const graph = createStandaloneSceneGraph();
    for (const id of ['first', 'second', 'hover']) {
      graph.addNode({ ...createTestNode('rect'), id });
    }
    graph.addNode({ ...createTestNode('frame'), id: 'destination' });
    const plugins: Plugins = {};
    const options: ContextOptions = {
      graph,
      selection: nodeSelection(new Set(['first', 'second'])),
    };
    const producer = new ChromeProducer(makeContext(plugins, options));
    const scopes = vi.spyOn(scopeBoxesModule, 'selectionScopeBoxes');
    try {
      const initial = producer.build();
      producer.build();
      options.selection = {
        ...options.selection!,
        hoveredTarget: nodeSceneTarget('hover'),
      };
      const hover = producer.build();
      expect(hover.selection).toEqual(initial.selection);
      expect(hover.hover).not.toBeNull();
      options.selection = {
        ...options.selection!,
        dropTargetFrameId: 'destination',
      };
      const destination = producer.build();
      expect(
        destination.selection.filter((entry) => !entry.isDropTarget),
      ).toEqual(initial.selection);
      expect(destination.selection.some((entry) => entry.isDropTarget)).toBe(
        true,
      );
      plugins.snapGuides = [
        {
          axis: 'x',
          value: 20,
          from: 0,
          to: 100,
          sourceId: 'destination',
          contacts: [],
        },
      ];
      const snap = producer.build();
      expect(snap.snapLines.length).toBeGreaterThan(0);
      // A destination-only collector may run too; no call is allowed to
      // resolve the nonempty held selection again without a source change.
      const selectedCalls = scopes.mock.calls.filter(
        ([input]) => input.selectedIds.size > 0,
      );
      expect(selectedCalls).toHaveLength(1);
      graph.updateComponent('first', 'transform', { x: 150 });
      expect(producer.build().selection).not.toEqual(initial.selection);
      expect(
        scopes.mock.calls.filter(([input]) => input.selectedIds.size > 0),
      ).toHaveLength(2);
    } finally {
      producer.dispose();
      scopes.mockRestore();
    }
  });
});

/** Source presence must not be inferred from the current grid-band geometry. */
function gridSourceDefinition(overrides: Partial<LayoutGrid> = {}): LayoutGrid {
  return {
    pattern: 'grid',
    visible: true,
    color: { r: 1, g: 0, b: 0, a: 0.2 },
    count: 1,
    size: 8,
    gutter: 0,
    margin: 0,
    alignment: 'min',
    ...overrides,
  };
}

function gridSourceDirty(
  id: string,
  keys?: readonly (keyof NodeComponents)[],
): DirtyFlags {
  return {
    ...emptyDirty(),
    isEmpty: false,
    nodes: new Set([id]),
    nodeTouches:
      keys === undefined ? new Map() : new Map([[id, new Set(keys)]]),
  };
}

describe('ChromeProducer — layout-grid source presence', () => {
  it('draws cells after a presence-only resize expands a collapsed grid frame', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('frame', {
      transform: { x: 20, y: 30, width: 0, height: 16, rotation: 0 },
      layoutGrids: { grids: [gridSourceDefinition()] },
    });
    graph.addNode(node);
    const opts: ContextOptions = {
      graph,
      localPresence: boxGesturePresence('resize', node.id, {
        x: 20,
        y: 30,
        width: 0,
        height: 16,
        rotation: 0,
      }),
    };
    const producer = new ChromeProducer(makeContext({}, opts));
    const version = graph.getVersion();
    try {
      expect(producer.build(emptyDirty()).layoutGrids).toEqual([]);
      opts.localPresence = boxGesturePresence('resize', node.id, {
        x: 20,
        y: 30,
        width: 100,
        height: 16,
        rotation: 0,
      });
      const expanded = producer.build({
        ...emptyDirty(),
        isEmpty: false,
        presence: true,
      });
      expect(expanded.layoutGrids).toHaveLength(26);
      expect(expanded.layoutGrids[0]).toEqual({
        x: 20,
        y: 30,
        w: 8,
        h: 8,
        color: 0xff000033,
      });
      expect(expanded.layoutGrids[25]).toEqual({
        x: 116,
        y: 38,
        w: 4,
        h: 8,
        color: 0xff000033,
      });
      expect(graph.getVersion()).toBe(version);
      expect(graph.getNode(node.id)!.components.transform.width).toBe(0);

      // Cancellation removes only presence; the committed collapsed frame stays.
      opts.localPresence = null;
      expect(
        producer.build({
          ...emptyDirty(),
          isEmpty: false,
          presence: true,
        }).layoutGrids,
      ).toEqual([]);
    } finally {
      producer.dispose();
    }
  });

  it('does not rescan a confirmed grid-free doc after ordinary transform edits', () => {
    const graph = createStandaloneSceneGraph();
    const id = addFrame(graph, 'plain', { x: 0, y: 0, width: 100, height: 16 });
    const spy = vi.spyOn(layoutGridsChromeModule, 'collectLayoutGridsChrome');
    const producer = new ChromeProducer(makeContext({}, { graph }));
    try {
      const initial = producer.build(emptyDirty()).layoutGrids;
      expect(initial).toEqual([]);
      expect(spy).toHaveBeenCalledTimes(1);
      for (let x = 1; x <= 5; x++) {
        graph.updateComponent(id, 'transform', { x });
        expect(
          producer.build(gridSourceDirty(id, ['transform'])).layoutGrids,
        ).toEqual([]);
      }
      producer.build({ ...emptyDirty(), isEmpty: false, presence: true });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      producer.dispose();
      spy.mockRestore();
    }
  });

  it('rechecks legal grid visibility changes and retains source-free transform reuse', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('frame', {
      transform: { width: 16, height: 16 },
      layoutGrids: { grids: [gridSourceDefinition({ visible: false })] },
    });
    graph.addNode(node);
    const spy = vi.spyOn(layoutGridsChromeModule, 'collectLayoutGridsChrome');
    const producer = new ChromeProducer(makeContext({}, { graph }));
    try {
      expect(producer.build(emptyDirty()).layoutGrids).toEqual([]);
      graph.updateComponent(node.id, 'layoutGrids', {
        grids: [gridSourceDefinition()],
      });
      expect(
        producer.build(gridSourceDirty(node.id, ['layoutGrids'])).layoutGrids,
      ).toHaveLength(4);
      graph.updateComponent(node.id, 'transform', { x: 100 });
      expect(
        producer.build(gridSourceDirty(node.id, ['transform'])).layoutGrids[0],
      ).toMatchObject({ x: 100 });
      graph.updateComponent(node.id, 'layoutGrids', {
        grids: [gridSourceDefinition({ visible: false })],
      });
      expect(
        producer.build(gridSourceDirty(node.id, ['layoutGrids'])).layoutGrids,
      ).toEqual([]);
      expect(spy).toHaveBeenCalledTimes(4);
      graph.updateComponent(node.id, 'transform', { x: 200 });
      producer.build(gridSourceDirty(node.id, ['transform']));
      producer.build({ ...emptyDirty(), isEmpty: false, presence: true });
      expect(spy).toHaveBeenCalledTimes(4);
    } finally {
      producer.dispose();
      spy.mockRestore();
    }
  });

  it('rebuilds source-free results on structural add/remove and unknown dirty records', () => {
    const graph = createStandaloneSceneGraph();
    const spy = vi.spyOn(layoutGridsChromeModule, 'collectLayoutGridsChrome');
    const producer = new ChromeProducer(makeContext({}, { graph }));
    try {
      expect(producer.build(emptyDirty()).layoutGrids).toEqual([]);
      const node = createTestNode('frame', {
        transform: { width: 16, height: 16 },
        layoutGrids: { grids: [gridSourceDefinition()] },
      });
      graph.addNode(node);
      expect(producer.build(gridSourceDirty(node.id)).layoutGrids).toHaveLength(
        4,
      );
      graph.removeNode(node.id);
      expect(producer.build(gridSourceDirty(node.id)).layoutGrids).toEqual([]);

      // On a page with no grid, a record for a node that carries none cannot
      // produce one: it is not a reason to walk the page.
      producer.build(gridSourceDirty('unknown', []));
      expect(spy).toHaveBeenCalledTimes(3);
      // A whole-scene resync and an unknown dirty set still rebuild.
      producer.build(gridSourceDirty(ALL_SENTINEL, ['fills']));
      producer.build();
      expect(spy).toHaveBeenCalledTimes(5);
    } finally {
      producer.dispose();
      spy.mockRestore();
    }
  });

  it.each([
    {
      pattern: 'columns' as const,
      alignment: 'min' as const,
      count: 0,
      size: 8,
    },
    {
      pattern: 'rows' as const,
      alignment: 'stretch' as const,
      count: 0,
      size: 8,
    },
    {
      pattern: 'columns' as const,
      alignment: 'min' as const,
      count: 1,
      size: 0,
    },
    { pattern: 'grid' as const, alignment: 'min' as const, count: 1, size: 0 },
  ])(
    'does not rescan visible metadata-only empty $pattern definitions',
    (definition) => {
      const graph = createStandaloneSceneGraph();
      const node = createTestNode('frame', {
        transform: { width: 16, height: 16 },
        layoutGrids: { grids: [gridSourceDefinition(definition)] },
      });
      graph.addNode(node);
      const spy = vi.spyOn(layoutGridsChromeModule, 'collectLayoutGridsChrome');
      const opts: ContextOptions = { graph };
      const producer = new ChromeProducer(makeContext({}, opts));
      try {
        const initial = producer.build(emptyDirty()).layoutGrids;
        expect(initial).toEqual([]);
        expect(spy).toHaveBeenCalledTimes(1);
        for (let tick = 0; tick < 5; tick++) {
          opts.localPresence = boxGesturePresence('resize', node.id, {
            x: tick,
            y: 0,
            width: 40 + tick,
            height: 16,
            rotation: 0,
          });
          expect(
            producer.build({
              ...emptyDirty(),
              isEmpty: false,
              presence: true,
            }).layoutGrids,
          ).toEqual(initial);
        }
        // Preserve the old no-op presence behavior AND avoid a transform-only walk.
        expect(spy).toHaveBeenCalledTimes(1);
        opts.localPresence = null;
        graph.updateComponent(node.id, 'transform', { x: 100, width: 100 });
        expect(
          producer.build(gridSourceDirty(node.id, ['transform'])).layoutGrids,
        ).toEqual(initial);
        expect(spy).toHaveBeenCalledTimes(1);

        // A legal metadata edit can make the definition renderable and must wake.
        graph.updateComponent(node.id, 'layoutGrids', {
          grids: [gridSourceDefinition()],
        });
        expect(
          producer.build(gridSourceDirty(node.id, ['layoutGrids'])).layoutGrids,
        ).toHaveLength(26);
        expect(spy).toHaveBeenCalledTimes(2);
      } finally {
        producer.dispose();
        spy.mockRestore();
      }
    },
  );
});

describe('ChromeProducer terminal cleanup', () => {
  it.each(['none', 'all', 'label', 'font', 'undefined', 'detach'] as const)(
    'releases every owner and cached value after %s failure',
    (failure) => {
      const first = new Error('selected-unsubscribe');
      const second = new Error('label-unsubscribe');
      const third = new Error('font-remove');
      const detachError = new Error('reader-detach');
      const order: string[] = [];
      const stops = [
        'selected-local',
        'selected-component',
        'label-local',
        'label-component',
        'label-feed',
      ].map((label, index) =>
        vi.fn(() => {
          order.push(label);
          if (failure === 'all') throw index === 0 ? first : second;
          if (failure === 'undefined') throw index === 0 ? undefined : second;
          if (failure === 'label' && index >= 2) throw second;
        }),
      );
      let componentSubscriptions = 0;
      const components = {
        ...EMPTY_COMPONENT_INDEX,
        subscribeComponentIndex: () =>
          stops[componentSubscriptions++ === 0 ? 1 : 3]!,
      };
      const graph = createStandaloneSceneGraph();
      addGridFrame(
        graph,
        { x: 0, y: 0, width: 100, height: 16 },
        { count: 1, size: 8, gutter: 0 },
      );
      const context = makeContext({}, { graph, componentIndex: components });
      let localSubscriptions = 0;
      const subscription = vi
        .spyOn(context.localScene, 'subscribe')
        .mockImplementation(() => stops[[0, 2, 4][localSubscriptions++]!]!);
      const producer = new ChromeProducer(context);
      const fontStop = vi.fn(() => {
        order.push('font');
        if (['all', 'label', 'font'].includes(failure)) throw third;
      });
      Reflect.set(producer, 'disposeFontListener', fontStop);
      try {
        expect(producer.build(emptyDirty()).layoutGrids).toHaveLength(1);
        expect(Reflect.get(producer, 'cachedGrids')).not.toBeNull();
        const savedSummary = context.readSelectionWorldSummary!;
        const selected = Reflect.get(producer, 'selectionPreparation');
        const labels = Reflect.get(producer, 'labelPreparation');
        if (failure === 'detach')
          Object.defineProperty(context, 'readSelectionWorldSummary', {
            configurable: true,
            get() {
              throw detachError;
            },
          });
        let caught = false;
        let thrown: unknown;
        try {
          producer.dispose();
        } catch (error) {
          caught = true;
          thrown = error;
        }
        expect(caught).toBe(failure !== 'none');
        expect(thrown).toBe(
          failure === 'all'
            ? first
            : failure === 'label'
              ? second
              : failure === 'font'
                ? third
                : failure === 'detach'
                  ? detachError
                  : undefined,
        );
        expect(order).toEqual([
          'selected-local',
          'selected-component',
          'label-local',
          'label-component',
          'label-feed',
          'font',
        ]);
        for (const stop of stops) expect(stop).toHaveBeenCalledTimes(1);
        expect(fontStop).toHaveBeenCalledTimes(1);
        expect(Reflect.get(selected, 'scope').disposed).toBe(true);
        expect(Reflect.get(labels, 'scope').disposed).toBe(true);
        expect(Reflect.get(producer, 'cacheScope').disposed).toBe(true);
        expect(
          Reflect.get(producer, 'worldSummaryReaderOwner').current,
        ).toBeNull();
        for (const slot of [
          'disconnectCanonicalFold',
          'disposeFontListener',
          'cachedGrids',
        ])
          expect(Reflect.get(producer, slot)).toBeNull();
        if (failure === 'detach') delete context.readSelectionWorldSummary;
        expect(context.readSelectionWorldSummary).toBeUndefined();
        expect(() => savedSummary()).toThrow('Disposed selected chrome owner');
        expect(() => producer.dispose()).not.toThrow();
        for (const stop of stops) expect(stop).toHaveBeenCalledTimes(1);
        expect(fontStop).toHaveBeenCalledTimes(1);
      } finally {
        if (failure === 'detach') delete context.readSelectionWorldSummary;
        subscription.mockRestore();
        context.worldTransformCache.dispose();
        context.localScene.clearAll();
        graph.destroy();
      }
    },
  );
});

describe('ChromeProducer — ordinary canvas chrome', () => {
  it('keeps selection, hover and other frame labels when an older provider carries a retired overlay getter', () => {
    const graph = createStandaloneSceneGraph();
    const home = addFrame(graph, 'Home', {
      x: 0,
      y: 0,
      width: 300,
      height: 150,
    });
    addFrame(graph, 'Settings', { x: 400, y: 0, width: 300, height: 150 });
    const context = makeContext(
      {},
      { graph, selectedIds: new Set([home]), hoveredId: home },
    );
    const retiredGetter = vi.fn(() => home);
    Object.assign(context.state, { getFocusFrameId: retiredGetter });
    const producer = new ChromeProducer(context, (text, fontSize) => ({
      width: text.length * 8,
      height: fontSize,
    }));
    const chrome = producer.build(emptyDirty());
    expect(chrome.selection.length).toBeGreaterThan(0);
    expect(chrome.hover).not.toBeNull();
    expect(chrome.labels.map((label) => label.text)).toContain('Settings');
    expect(retiredGetter).not.toHaveBeenCalled();
    producer.dispose();
  });
});

describe('ChromeProducer — one visible scene for body-aligned chrome', () => {
  it.each(['cancel', 'commit'] as const)(
    'follows LocalScene wrapper and grid previews before %s',
    (ending) => {
      const graph = createStandaloneSceneGraph();
      const set = createTestNode('frame', {
        transform: { x: 500, y: 0, width: 200, height: 100 },
        componentSet: { defaultVariantId: 'preview-first', variantAxes: [] },
      });
      graph.addNode(set);
      for (const id of ['preview-first', 'preview-second']) {
        const variant = {
          ...createTestNode('frame', {
            componentVariant: { coordinates: {} },
          }),
          id,
        };
        graph.addNode(variant, set.id);
      }
      const gridFrame = createTestNode('frame', {
        transform: { x: 0, y: 200, width: 100, height: 100 },
        layoutGrids: {
          grids: [
            {
              pattern: 'columns',
              visible: true,
              color: { r: 1, g: 0, b: 0, a: 0.2 },
              count: 1,
              size: 0,
              gutter: 0,
              margin: 0,
              alignment: 'stretch',
            },
          ],
        },
      });
      graph.addNode(gridFrame);
      const context = makeContext({}, { graph });
      const producer = new ChromeProducer(context);
      const owner = context.localScene.forOwner(Symbol('geometry-preview'));
      const initial = producer.build();
      owner.overrideNode(set.id, { transform: { x: 700, width: 300 } });
      owner.overrideNode(gridFrame.id, {
        transform: { x: 50, width: 160, height: 300 },
      });
      const live = producer.build();
      expect
        .soft(live.componentSetOutlines)
        .toEqual([{ x: 700, y: 0, w: 300, h: 100 }]);
      expect
        .soft(live.layoutGrids)
        .toMatchObject([{ x: 50, y: 200, w: 160, h: 300 }]);
      expect(graph.getNode(set.id)!.components.transform.x).toBe(500);
      if (ending === 'commit') {
        graph.updateComponent(set.id, 'transform', { x: 700, width: 300 });
        graph.updateComponent(gridFrame.id, 'transform', {
          x: 50,
          width: 160,
          height: 300,
        });
      }
      owner.clear();
      const final = producer.build();
      expect(final.componentSetOutlines).toEqual(
        (ending === 'commit' ? live : initial).componentSetOutlines,
      );
      expect(final.layoutGrids).toEqual(
        (ending === 'commit' ? live : initial).layoutGrids,
      );
      producer.dispose();
      graph.destroy();
    },
  );

  it.each(['LocalScene', 'Presence'] as const)(
    'pairs %s source previews with the instance reader for selection and labels',
    (channel) => {
      const graph = createStandaloneSceneGraph();
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'preview-variant', variantAxes: [] },
      });
      const variant = {
        ...createTestNode('frame', {
          transform: { width: 100, height: 60 },
          componentVariant: { coordinates: {} },
        }),
        id: 'preview-variant',
      };
      const instance = createTestNode('frame', {
        transform: { x: 500, width: 100, height: 60 },
        instance: { componentSetId: set.id, variantId: variant.id },
        instanceOverrides: { properties: [] },
      });
      graph.addNode(set);
      graph.addNode(variant, set.id);
      graph.addNode(instance);
      const opts: ContextOptions = {
        graph,
        componentIndex: {
          ...createTestComponentIndex(graph, 'page'),
          ...{ subscribeComponentIndex: () => () => {} },
        },
        selectedIds: new Set([instance.id]),
      };
      const context = makeContext({}, opts);
      const producer = new ChromeProducer(context);
      expect(
        producer.build().selection.find((box) => box.isPrimary)?.bbox.w,
      ).toBe(100);
      const owner = context.localScene.forOwner(Symbol('source-preview'));
      if (channel === 'LocalScene') {
        owner.overrideNode(variant.id, { transform: { width: 330 } });
      } else {
        opts.localPresence = boxGesturePresence('resize', variant.id, {
          ...variant.components.transform,
          width: 330,
        });
      }
      expect(
        producer.build().selection.find((box) => box.isPrimary)?.bbox.w,
      ).toBe(330);
      expect(
        producer.readContainerLabel(instance.id)?.worldPlacement.edgeLength,
      ).toBe(330);
      owner.clear();
      opts.localPresence = null;
      expect(
        producer.build().selection.find((box) => box.isPrimary)?.bbox.w,
      ).toBe(100);
      expect(
        producer.readContainerLabel(instance.id)?.worldPlacement.edgeLength,
      ).toBe(100);
      producer.dispose();
      graph.destroy();
    },
  );
});

it('publishes source-leaf reflow to the variant and matches instance body, selection and name before release', () => {
  const graph = createStandaloneSceneGraph();
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: 'leaf-reflow-variant', variantAxes: [] },
  });
  const variant = {
    ...createTestNode('frame', {
      transform: { x: 20, y: 20, width: 100, height: 60 },
      componentVariant: { coordinates: {} },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          distribution: { mode: 'packed', gap: 0 },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    }),
    id: 'leaf-reflow-variant',
  };
  const leaf = createTestNode('rect', {
    transform: { width: 100, height: 60 },
    componentLayer: { id: componentLayerId('leaf-reflow-content') },
    layoutChild: {
      ...DEFAULT_FLEX_ITEM_LAYOUT,
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
    },
  });
  const instance = createTestNode('frame', {
    transform: { x: 500, width: 100, height: 60 },
    instance: { componentSetId: set.id, variantId: variant.id },
    instanceOverrides: { properties: [] },
  });
  graph.addNode(set);
  graph.addNode(variant, set.id);
  graph.addNode(leaf, variant.id);
  graph.addNode(instance);
  materializeSceneGeometry(graph, [set.id, variant.id]);
  const components = {
    ...createTestComponentIndex(graph, 'page'),
    ...{ subscribeComponentIndex: () => () => {} },
  };
  const context = makeContext(
    {},
    {
      graph,
      componentIndex: components,
      selectedIds: new Set([instance.id]),
    },
  );
  context.state.isEditable = () => true;
  const producer = new ChromeProducer(context);
  const wire = new DeltaSerializerV2(graph, context.localScene, {
    pageId: 'page',
    components,
  });
  const pool = new DecodedPoolV2();
  const session = new SceneLiveEditSession({
    state: context.state,
    preview: {
      kind: 'local-scene',
      scene: context.localScene.forOwner(Symbol('source-leaf-reflow')),
      presence: context.presence,
      publishAuthoredEdit: true,
    },
  });
  const assertPresentation = (width: number) => {
    applyDeltaV2ToPool(pool, wire.serializeBulk());
    expect(pool.get(wire.internedId(instance.id)!)?.w).toBe(width);
    expect(
      producer.build().selection.find((box) => box.isPrimary)?.bbox.w,
    ).toBe(width);
    expect(
      producer.readContainerLabel(instance.id)?.worldPlacement.edgeLength,
    ).toBe(width);
  };
  try {
    assertPresentation(100);
    session.begin();
    session.preview([
      createSetPropertyIntent(
        nodeSceneTarget(leaf.id),
        componentFieldTarget('transform', ['width'] as const),
        330,
      ),
    ]);
    expect(
      context.localScene.getEffectiveNode(variant.id)?.components.transform
        .width,
    ).toBe(330);
    expect(
      getActiveAuthoredEditProjection(context.presence)?.overrides.get(
        variant.id,
      )?.transform?.width,
    ).toBe(330);
    expect(graph.getNode(leaf.id)?.components.transform.width).toBe(100);
    expect(graph.getNode(variant.id)?.components.transform.width).toBe(100);
    assertPresentation(330);
    session.cancel();
    assertPresentation(100);
  } finally {
    session.cancel();
    producer.dispose();
    wire.dispose();
    graph.destroy();
  }
});
