/**
 * The engine side of instance occurrence text past one wire batch: the
 * serializer defers what a batch could not measure, and the graph binding must
 * wake the loop for it — an agent's one-update design has no further input to
 * wake it. Driven through the real engine frame loop over a recording host.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import { RenderCoreCanvasEngine } from '../../src/render-core/RenderCoreCanvasEngine';
import type { RenderCoreHost } from '../../src/render-core/RenderCoreHost';
import {
  TEXT_LAYOUT_METRICS_BYTES,
  TEXT_LAYOUT_METRICS_VERSION,
  type TextLayoutMetricsTransport,
} from '../../src/render-core/readback/TextLayoutMetricsChannel';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import type { EngineSystem } from '../../src/systems/SystemLayer';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { setPlainTextOnYFragment } from '@repo/engine/nodes';
import {
  SceneGeometryProjection,
  SceneGeometrySystem,
  LayoutLiveEditSession,
} from '../../src/systems/SceneGeometryProjection';
import {
  nodeSceneTarget,
  componentLayerId,
  resolveSceneTarget,
  resolveSceneTargets,
  hitTest,
} from '@repo/engine/scene';
import { visibleSceneRead } from '../../src/rendering/helpers/visibleSceneRead';
import { instanceEffectiveHitBox } from '../../src/selection/projectSceneSelection';
import { SpatialIndexSystem } from '../../src/systems/SpatialIndexSystem';
import { MarqueeSceneQuery } from '../../src/interactions/helpers/MarqueeSceneQuery';
import { clearTextIntrinsicMetricsCache } from '../../src/systems/sceneGeometry/textIntrinsicSize';
import { AutoLayoutSpacingInteraction } from '../../src/interactions/gestures/AutoLayoutSpacingInteraction';
import {
  resolveAutoLayoutCanvasState,
  type AutoLayoutCanvasHit,
} from '../../src/render-core/chrome/autoLayoutCanvasState';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import type {
  GesturePresence,
  PresenceProvider,
} from '../../src/core/PresenceProvider';
import type { CanvasStateProvider } from '../../src/types';
import { setActiveTextLayoutMetricsProvider } from '../../src/text-metrics';
import { nodeSelection } from '../_sceneSelection';
import {
  BoxMirror,
  cardDesign,
  overrideProvider,
} from './delta/_instanceTextDesign';

let rafQueue: FrameRequestCallback[] = [];

beforeEach(() => {
  rafQueue = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafQueue.push(cb);
    return rafQueue.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  setActiveTextLayoutMetricsProvider(null);
});

/** Run frames until the loop goes back to sleep; the count it took. */
function runUntilIdle(): number {
  let frames = 0;
  while (rafQueue.length > 0) {
    const queued = rafQueue;
    rafQueue = [];
    for (const cb of queued) cb(performance.now());
    frames += 1;
    if (frames > 100) throw new Error('never went back to sleep');
  }
  return frames;
}

function recordingHost(mirror: BoxMirror): RenderCoreHost {
  return {
    applyDeltas: (buffer) => {
      mirror.apply(buffer);
      return 0;
    },
    setViewport: () => {},
    setChrome: () => {},
    setBackground: () => {},
    resizeSurface: () => {},
    setModifier: () => {},
    setModifierBox: () => {},
    setModifierCorner: () => {},
    registerFont: () => {},
    registerAnimationClip: () => {},
    registerAsset: () => {},
    cleanModifiers: () => {},
    render: () => 0,
    isContextLost: () => false,
    layoutSnapshot: () => null,
    samplePixel: () => null,
    teardown: () => {},
  };
}

/** The state reads the engine makes; every other member is an inert stub. */
function stateOver(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  selection = new Set<string>(),
): {
  provider: CanvasStateProvider;
  fire: () => void;
} {
  const subscribers = new Set<() => void>();
  const components = createTestComponentIndex(graph);
  const reads: Partial<CanvasStateProvider> = {
    isEditable: () => true,
    getScene: () => ({
      nodes: graph.getAllNodes(),
      rootIds: graph.getRootIds(),
    }),
    getGraph: () => graph,
    getSelection: () => nodeSelection(selection),
    getComponentIndex: () => components,
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getTheme: () => ({
      theme: 'light' as const,
      dotColor: 0xcccccc,
      background: 0xf5f5f5,
      selectionColor: 0x0d99ff,
      backgroundPattern: 'dots' as const,
      canvasColor: '#f5f5f5',
    }),
    getEditingPathId: () => null,
    getPages: () => [{ id: 'page', name: 'Page' }],
    getActivePageId: () => 'page',
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    getTokenStore: () => null,
    commitEphemeral: (fn: () => void) => fn(),
    commit: async (_label, action) => {
      await action(graph, { getPageIds: () => ['page'], scene: () => graph });
    },
    subscribe: (cb: () => void) => {
      subscribers.add(cb);
      return () => {
        subscribers.delete(cb);
      };
    },
  } as Partial<CanvasStateProvider>;
  const provider = new Proxy(reads, {
    get: (target, key) =>
      key in target ? Reflect.get(target, key) : () => undefined,
  }) as CanvasStateProvider;
  return { provider, fire: () => subscribers.forEach((cb) => cb()) };
}

const presence = new Proxy(
  {
    getLocalPresence: () => null,
    getRemotePresences: () => new Map(),
    getKeyedPresences: () => new Map(),
    subscribe: () => () => {},
    subscribeKeyed: () => () => {},
  },
  {
    get: (target, key) =>
      key in target ? Reflect.get(target, key) : () => undefined,
  },
) as unknown as PresenceProvider;

function metricsTransport(width: number): TextLayoutMetricsTransport {
  return (document, _boxWidth, _boxHeight, revision) => {
    const overridden = new TextDecoder().decode(document).includes('override');
    const bytes = new Uint8Array(TEXT_LAYOUT_METRICS_BYTES);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, TEXT_LAYOUT_METRICS_VERSION, true);
    view.setUint32(4, revision, true);
    view.setFloat32(8, overridden ? width : 20, true);
    view.setFloat32(12, overridden ? 20 : 10, true);
    view.setUint32(16, 1, true);
    view.setFloat32(20, 20, true);
    view.setFloat32(24, 15, true);
    return bytes;
  };
}

function liveTextView(width: number | null, publishLegacyTextSources: boolean) {
  const graph = createStandaloneSceneGraph();
  const frame = createTestNode('frame', {
    transform: { x: 0, y: 0, width: 240, height: 40 },
    children: {
      clipContent: false,
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        sizing: { horizontal: 'fixed', vertical: 'hug' },
        wrap: true,
        distribution: { mode: 'packed', gap: 0 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    },
  });
  frame.id = 'frame';
  graph.addNode(frame);
  const text = createTestNode('text', { transform: { width: 20, height: 10 } });
  text.id = 'label';
  text.components.text!.autoResize = 'auto-both';
  setPlainTextOnYFragment(text.components.text!.doc, 'override');
  graph.addNode(text, frame.id);
  const rect = createTestNode('rect', { transform: { width: 50, height: 20 } });
  rect.id = 'rect';
  graph.addNode(rect, frame.id);
  const mirror = new BoxMirror();
  const engine = new RenderCoreCanvasEngine(
    {
      ...recordingHost(mirror),
      textLayoutMetrics: width === null ? undefined : metricsTransport(width),
    },
    document.createElement('canvas'),
    { publishLegacyTextSources },
  );
  engine.systems.register(
    new SceneGeometrySystem(
      new SceneGeometryProjection({
        getTextLayoutMetrics: () => engine.getTextLayoutMetricsProvider(),
      }),
    ),
  );
  let context!: SharedEngineContext;
  const captureSystem: EngineSystem = {
    name: 'capture-context',
    init: (ctx) => {
      context = ctx;
    },
    update: () => {},
    destroy: () => {},
  };
  engine.systems.register(captureSystem);
  let currentPresence: GesturePresence | null = null;
  const mutablePresence = new Proxy(presence, {
    get: (target, key) =>
      key === 'getLocalPresence'
        ? () => currentPresence
        : key === 'setLocalPresence'
          ? (next: GesturePresence | null) => {
              currentPresence = next;
            }
          : Reflect.get(target, key),
  });
  engine.init(
    document.createElement('div'),
    stateOver(graph, new Set([frame.id])).provider,
    mutablePresence,
  );
  return { engine, graph, context, getPresence: () => currentPresence };
}

function transformPointer(type: string, x: number, y: number): PointerEvent {
  return {
    type,
    clientX: x,
    clientY: y,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ctrlKey: type === 'pointermove',
  } as PointerEvent;
}

describe('RenderCoreCanvasEngine — instance text past one wire batch', () => {
  it.each([
    [2, false],
    [60, false],
    [2, true],
  ] as const)(
    'keeps the effective hugging column aligned with painted overridden instances (%s cards, delayed metrics %s)',
    (count, delayedMetrics) => {
      let metricsReady = !delayedMetrics;
      const { graph, columnId, instanceIds } = cardDesign(count, {
        inColumn: true,
      });
      const mirror = new BoxMirror();
      let measureTextLayout = metricsTransport(120);
      const engine = new RenderCoreCanvasEngine(
        {
          ...recordingHost(mirror),
          textLayoutMetrics: (...args) => measureTextLayout(...args),
        },
        document.createElement('canvas'),
        { publishLegacyTextSources: false },
      );
      engine.systems.register(
        new SceneGeometrySystem(
          new SceneGeometryProjection({
            getTextLayoutMetrics: () =>
              metricsReady ? engine.getTextLayoutMetricsProvider() : null,
          }),
        ),
      );
      engine.systems.register(new SpatialIndexSystem());
      let context!: SharedEngineContext;
      const capture: EngineSystem = {
        name: 'capture-instance-geometry',
        init: (ctx) => {
          context = ctx;
        },
        update: () => {},
        destroy: () => {},
      };
      engine.systems.register(capture);
      engine.init(
        document.createElement('div'),
        stateOver(graph).provider,
        presence,
      );
      try {
        metricsReady = true;
        overrideProvider();
        runUntilIdle();
        if (count === 60) {
          const wireBox = (id: string) =>
            mirror.get(engine['graphBinding'].internedId(id));
          const expectPaintedColumn = (width: number) => {
            expect(wireBox(columnId!)).toEqual({ w: width, h: count * 30 });
            expect(instanceIds.map(wireBox)).toEqual(
              instanceIds.map(() => ({ w: width, h: 30 })),
            );
          };
          expectPaintedColumn(130);

          // A font/resource change invalidates all occurrence answers together.
          // Change the host metrics so old mirror entries cannot pass the hot check.
          measureTextLayout = metricsTransport(140);
          clearTextIntrinsicMetricsCache(
            engine.getTextLayoutMetricsProvider()!,
          );
          for (const id of instanceIds)
            context.dirtyTracker.markNodeComponents!(id, ['instanceOverrides']);
          context.requestRender();
          expect(runUntilIdle()).toBeLessThanOrEqual(8);
          expectPaintedColumn(150);
        }
        const cardWidth = count === 60 ? 150 : 130;
        const textWidth = count === 60 ? 140 : 120;
        const effective = context.localScene.getEffectiveNode(columnId!)!
          .components.transform;
        expect(effective).toMatchObject({
          width: cardWidth,
          height: count * 30,
        });
        const bounds = { x: 100, y: 25, width: 1, height: 1 };
        expect(context.spatialIndex.search(bounds)).toContain(instanceIds[0]);
        const marquee = new MarqueeSceneQuery(context);
        marquee.begin();
        const query = marquee.query(bounds);
        expect(query.candidateIds).toContain(instanceIds[0]);
        expect(query.nodeBounds(instanceIds[0]!)).toMatchObject({
          width: cardWidth,
          height: 30,
        });
        expect(query.nodeCorners(instanceIds[0]!)?.[2]).toMatchObject({
          x: cardWidth,
          y: 30,
        });
        marquee.destroy();
        const read = visibleSceneRead(context);
        expect(
          instanceEffectiveHitBox(read)(instanceIds[0]!)?.node.components
            .transform,
        ).toMatchObject({ width: cardWidth, height: 30 });
        expect(
          hitTest(
            read.graph,
            { x: 100, y: 25 },
            0,
            undefined,
            new Set([instanceIds[0]!]),
            0,
            instanceEffectiveHitBox(read),
          ),
        ).toBe(instanceIds[0]);
        const rootTarget = nodeSceneTarget(instanceIds[0]!);
        const textTarget = {
          kind: 'instance-layer' as const,
          instanceId: instanceIds[0]!,
          layerPath: [componentLayerId('label')],
        };
        expect(
          resolveSceneTarget({ ...read, target: rootTarget })?.node.components
            .transform,
        ).toMatchObject({ width: cardWidth, height: 30 });
        expect(
          resolveSceneTarget({ ...read, target: textTarget })?.node.components
            .transform,
        ).toMatchObject({ width: textWidth, height: 20 });
        expect(
          resolveSceneTargets({
            ...read,
            targets: [rootTarget, textTarget],
          }).map(({ node }) => node.components.transform.height),
        ).toEqual([30, 20]);
        expect(mirror.all()).toContainEqual({
          w: effective.width,
          h: effective.height,
        });
        expect(graph.getNode(columnId!)!.components.transform).toMatchObject({
          width: 10,
          height: 10,
        });
      } finally {
        engine.destroy();
        graph.destroy();
      }
    },
  );

  it('uses Side metrics throughout a canvas spacing drag and commit while Main publishes legacy metrics', async () => {
    const side = liveTextView(120, false);
    const main = liveTextView(180, true);
    const interaction = new AutoLayoutSpacingInteraction(
      side.context,
      () => {},
    );
    try {
      runUntilIdle();
      const state = resolveAutoLayoutCanvasState(side.context, { x: 0, y: 10 });
      expect(state).not.toBeNull();
      const editHit: AutoLayoutCanvasHit = {
        frameId: 'frame',
        target: nodeSceneTarget('frame'),
        distancePx: 0,
        knobDistancePx: 0,
        handle: {
          id: 'padding:left',
          side: 'left' as const,
          value: 0,
          position: { x: 0, y: 10 },
          segment: [
            { x: 0, y: 10 },
            { x: 0, y: 10 },
          ] as const,
        },
      };
      expect(
        interaction.onResolvedPointerDown(
          transformPointer('pointerdown', 0, 10),
          { x: 0, y: 10 },
          { ...state!, editHit },
        ),
      ).toBe(true);
      interaction.onPointerMove(transformPointer('pointermove', 20, 10), {
        x: 20,
        y: 10,
      });
      expect(
        side.context.localScene.getEffectiveNode('label')!.components.transform
          .width,
      ).toBe(120);
      await interaction.onPointerUp(transformPointer('pointerup', 20, 10));
      expect(side.context.localScene.isEmpty()).toBe(true);
      expect(side.graph.getNode('label')!.components.transform.width).toBe(120);
      expect(
        side.graph.getNode('frame')!.components.children!.flexLayout!.padding
          .left,
      ).toBe(20);
      expect(
        main.context.localScene.getEffectiveNode('label')!.components.transform
          .width,
      ).toBe(180);
      expect(main.graph.getNode('label')!.components.transform.width).toBe(20);
    } finally {
      interaction.destroy();
      side.engine.destroy();
      main.engine.destroy();
    }
  });

  it('uses Side metrics throughout transform preview and commit while Main publishes legacy metrics', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Macintosh');
    const side = liveTextView(120, false);
    const main = liveTextView(180, true);
    const interaction = new TransformInteraction(side.context);
    try {
      runUntilIdle();
      expect(
        side.context.localScene.getEffectiveNode('label')!.components.transform
          .width,
      ).toBe(120);
      expect(side.graph.getNode('label')!.components.transform.width).toBe(20);
      expect(
        main.context.localScene.getEffectiveNode('label')!.components.transform
          .width,
      ).toBe(180);
      expect(main.graph.getNode('label')!.components.transform.width).toBe(20);
      interaction.onPointerDown(
        transformPointer('pointerdown', 240, 20),
        { x: 240, y: 20 },
        { left: 0, top: 0 } as DOMRect,
      );
      interaction.onPointerMove(
        transformPointer('pointermove', 140, 20),
        { x: 140, y: 20 },
        { left: 0, top: 0 } as DOMRect,
      );
      expect(interaction.isActive).toBe(true);
      expect(
        side.getPresence()!.overrides.get('label')?.transform?.width ?? 120,
      ).toBe(120);
      expect(side.getPresence()!.overrides.get('rect')?.transform?.y).toBe(20);
      await interaction.onPointerUp(transformPointer('pointerup', 140, 20));
      side.engine.markDirty();
      runUntilIdle();
      expect(
        side.context.localScene.getEffectiveNode('label')!.components.transform
          .width,
      ).toBe(120);
      expect(side.graph.getNode('label')!.components.transform.width).toBe(20);
      expect(side.graph.getNode('frame')!.components.transform.width).toBe(140);
      expect(
        side.context.localScene.getEffectiveNode('rect')!.components.transform
          .y,
      ).toBe(20);
      expect(side.graph.getNode('rect')!.components.transform.y).toBe(0);
      expect(
        main.context.localScene.getEffectiveNode('label')!.components.transform
          .width,
      ).toBe(180);
      expect(main.graph.getNode('label')!.components.transform.width).toBe(20);
    } finally {
      interaction.destroy();
      side.engine.destroy();
      main.engine.destroy();
      vi.restoreAllMocks();
    }
  });

  it.each([120, null])(
    'uses Side metrics (%s) throughout a live layout preview and commit while Main publishes legacy metrics',
    async (width) => {
      const expectedWidth = width ?? 20;
      const side = liveTextView(width, false);
      const main = liveTextView(180, true);
      const session = new LayoutLiveEditSession({
        state: side.context.state,
        localScene: side.context.localScene,
        projection: new SceneGeometryProjection({
          getTextLayoutMetrics: side.context.getTextLayoutMetricsProvider,
        }),
      });
      try {
        runUntilIdle();
        session.begin();
        session.preview([
          createSetPropertyIntent(
            { kind: 'node', nodeId: 'frame' },
            {
              kind: 'component-field',
              component: 'children',
              path: ['flexLayout'],
            },
            {
              ...side.graph.getNode('frame')!.components.children!.flexLayout!,
              padding: { top: 0, right: 0, bottom: 0, left: 10 },
            },
          ),
        ]);
        expect(
          side.context.localScene.getEffectiveNode('label')!.components
            .transform.width,
        ).toBe(expectedWidth);
        expect(side.graph.getNode('label')!.components.transform.width).toBe(
          20,
        );
        await session.commit('Edit padding');
        expect(side.context.localScene.isEmpty()).toBe(true);
        expect(side.graph.getNode('label')!.components.transform.width).toBe(
          expectedWidth,
        );
        expect(
          main.context.localScene.getEffectiveNode('label')!.components
            .transform.width,
        ).toBe(180);
        expect(main.graph.getNode('label')!.components.transform.width).toBe(
          20,
        );
      } finally {
        session.cancel();
        side.engine.destroy();
        main.engine.destroy();
      }
    },
  );

  it('sizes split canvases through their own metrics transport across deferred batches', () => {
    const views = [120, 180].map((width) => {
      const { graph, instanceIds } = cardDesign(60);
      const mirror = new BoxMirror();
      const core = recordingHost(mirror);
      core.textLayoutMetrics = metricsTransport(width);
      const engine = new RenderCoreCanvasEngine(
        core,
        document.createElement('canvas'),
        {
          publishLegacyTextSources: false,
        },
      );
      engine.init(
        document.createElement('div'),
        stateOver(graph).provider,
        presence,
      );
      return { engine, mirror, instanceIds, width };
    });
    try {
      // An unrelated legacy canvas has a third answer. Neither split view
      // may borrow it or its font-id space.
      overrideProvider();
      runUntilIdle();
      for (const { mirror, instanceIds, width } of views) {
        expect(
          mirror.all().filter(({ w, h }) => w === width + 10 && h === 30),
        ).toHaveLength(instanceIds.length);
      }
    } finally {
      for (const { engine } of views) engine.destroy();
    }
  });

  it('keeps committed boxes when this canvas has no synchronous metrics transport', () => {
    const { graph } = cardDesign(1);
    const mirror = new BoxMirror();
    const engine = new RenderCoreCanvasEngine(
      recordingHost(mirror),
      document.createElement('canvas'),
      {
        publishLegacyTextSources: false,
      },
    );
    engine.init(
      document.createElement('div'),
      stateOver(graph).provider,
      presence,
    );
    try {
      overrideProvider();
      runUntilIdle();
      expect(
        mirror.all().filter(({ w, h }) => w === 130 && h === 30),
      ).toHaveLength(0);
      expect(mirror.all().some(({ w, h }) => w === 30 && h === 20)).toBe(true);
    } finally {
      engine.destroy();
    }
  });

  it('keeps waking until every instance of a one-update design is sized', () => {
    const { graph, instanceIds, addInstances } = cardDesign(60, {
      deferInstances: true,
    });
    const mirror = new BoxMirror();
    const engine = new RenderCoreCanvasEngine(
      { ...recordingHost(mirror), textLayoutMetrics: metricsTransport(120) },
      document.createElement('canvas'),
    );
    const state = stateOver(graph);
    engine.init(document.createElement('div'), state.provider, presence);
    runUntilIdle();

    // The bound host's metrics authority is live before the design arrives.
    addInstances!();
    state.fire();
    runUntilIdle();

    // Every card hugs its measured override (120 × 20 plus 5 px padding); an
    // unmeasured one would still show its source box, 30 × 20.
    expect(
      mirror.all().filter(({ w, h }) => w === 130 && h === 30),
    ).toHaveLength(instanceIds.length);
    engine.destroy();
  });
});
