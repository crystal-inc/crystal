import { measureDevWork, startDevWorkTiming } from '@repo/shared';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { getNodeRotatedVisualBounds } from '@repo/engine/geometry';
// packages/renderer/__tests__/render-core/RenderCoreCanvasEngine.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { redPixelPng, createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  buildTextDocFragment,
  createNode,
  createInstanceNode,
  setPlainTextOnYFragment,
} from '@repo/engine/nodes';
import type {
  SceneGraph,
  ComponentIndexReader,
  ComponentIndexChangeSource,
  ComponentIndexChange,
} from '@repo/engine/scene';
import { cssToRgb24, type ProgramDefinition } from '@repo/paint';
import * as Y from 'yjs';
import { YjsProgramRegistry } from '@repo/engine/programs';
import { encodeProgramDefinition } from '../../src/render-core/channels/programDefinitionCodec';
import { CANVAS_BACKGROUND_GESTURE_SLOT } from '../../src/core/PresenceProvider';
import {
  LIVE_FRAME_BUDGET_MS,
  MIN_RENDER_SLICE_MS,
  RenderCoreCanvasEngine,
  liveRenderBudgetMs,
  type FrameMetricsSample,
  type ReloadRequiredInfo,
} from '../../src/render-core/RenderCoreCanvasEngine';
import type { RenderCoreHost } from '../../src/render-core/RenderCoreHost';
import { DeltaSerializerV2 } from '../../src/render-core/delta/DeltaSerializerV2';
import { InputLatencyProbe, installInputLatencyProbe } from '../../src/render-core/latency';
import { clip as animationClip } from './animations/_fixture';
import type { FrameMetricsSnapshot } from '../../src/render-core/readback/FrameMetricsSnapshot';
import { subscribeTextLayoutSnapshots } from '../../src/render-core/readback/activeTextLayoutSource';
import {
  EXPORT_FORMAT_CODE,
  DEFAULT_JPEG_QUALITY,
  NativeExportTransport,
  type ExportRequest,
  type RenderCoreExportExports,
} from '../../src/render-core/readback/ExportChannel';
import { DirtyTracker } from '../../src/core/DirtyTracker';
import { LodSystem } from '../../src/systems/LodSystem';
import { ViewportManager } from '../../src/systems/ViewportManager';
import { SpatialIndexSystem } from '../../src/systems/SpatialIndexSystem';
import {
  SceneGeometryProjection,
  SceneGeometrySystem,
} from '../../src/systems/SceneGeometryProjection';
import { MarqueeInteraction } from '../../src/interactions/gestures/MarqueeInteraction';
import {
  ANIMATION_FRAME_GROWTH_TRACK_OFFSET_ELAPSED_MS,
  ANIMATION_FRAME_GROWTH_TRACK_SIZE,
  OPS,
  HEADER_SIZE,
  CHROME_HEADER_FLAGS,
  CHROME_HEADER_OFFSETS,
} from '../../src/render-core/generated/deltaLayoutV2';
import type { EngineSystem } from '../../src/systems/SystemLayer';
import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import type { CanvasStateProvider, DirtyFlags } from '../../src/types';
import { NavigationHandler } from '../../src/interactions/handlers/NavigationHandler';
import type {
  GesturePresence,
  PresenceProvider,
} from '../../src/core/PresenceProvider';
import { DecodedPoolV2, applyDeltaV2ToPool } from './delta/_deltaDecodeV2';
import { emptyComponentIndex, nodeSelection } from '../_sceneSelection';
import { isInteractionCostRecording } from '../../src/interactions/interactionCost';
import { canvasStateFixture } from '../_canvasStateFixture';
import { FixtureTextLayoutMetricsProvider } from '../text-metrics/FixtureTextLayoutMetricsProvider';
import { clearTextIntrinsicMetricsCache } from '../../src/systems/sceneGeometry/textIntrinsicSize';

/**
 * A recording {@link RenderCoreHost}: every wasm-bound call is logged so the
 * test can assert the per-frame drive order (apply_deltas → set_viewport →
 * set_chrome → set_background → render) without a real render-core module.
 * `applyDeltas` records whether the buffer was a BULK (header flag) so the
 * page-switch re-bulk handshake is testable.
 */
type CoreCall =
  | { kind: 'applyDeltas'; bulk: boolean; byteLength: number }
  | { kind: 'setViewport'; x: number; y: number; scale: number }
  | { kind: 'setChrome'; len: number }
  | { kind: 'setBackground'; bg: number; dot: number; pattern: number }
  | { kind: 'resizeSurface'; width: number; height: number }
  | { kind: 'render'; budget: number }
  | { kind: 'setModifier' }
  | { kind: 'cleanModifiers' };

/**
 * Read the delta v2 header BULK bit. Header layout (`writeHeaderV2`): magic
 * u8[4], version u16 @4, count u32 @6, flags u16 @10 (LE). BULK = bit 0
 * (`HEADER_FLAGS.BULK`).
 */
function isBulkBuffer(buf: ArrayBuffer): boolean {
  const flags = new DataView(buf).getUint16(10, true);
  return (flags & 0x01) === 0x01;
}

function decodeDeltas(buffers: readonly ArrayBuffer[]): DecodedPoolV2 {
  const pool = new DecodedPoolV2();
  for (const buffer of buffers) applyDeltaV2ToPool(pool, buffer);
  return pool;
}

/**
 * @param renderCodes optional script of `render` return codes consumed in order;
 *   once exhausted (or omitted) `render` returns 0 (Full). Lets a test stage a
 *   timesliced drain (e.g. `[1, 1, 0]` = Partial, Partial, then Full) so the
 *   `settleToFull` drive loop is exercised deterministically without a real core.
 */
function recordingCore(
  renderCodes?: number[],
  applyDeltaCodes?: number[],
): {
  core: RenderCoreHost;
  calls: CoreCall[];
  lost: { value: boolean };
} {
  const calls: CoreCall[] = [];
  const lost = { value: false };
  const codes = renderCodes ? [...renderCodes] : [];
  // `applyDeltaCodes` scripts a sequence of `apply_deltas` status codes (P0
  // #19) so a test can stage a rejection ladder deterministically, mirroring
  // `renderCodes`. Once exhausted (or omitted entirely) every call returns
  // `0` (success) — the pre-existing behavior every other test here assumes.
  const applyCodes = applyDeltaCodes ? [...applyDeltaCodes] : [];
  const core: RenderCoreHost = {
    applyDeltas: (buf) => {
      calls.push({
        kind: 'applyDeltas',
        bulk: isBulkBuffer(buf),
        byteLength: buf.byteLength,
      });
      return applyCodes.length > 0 ? applyCodes.shift()! : 0;
    },
    setViewport: (x, y, scale) =>
      calls.push({ kind: 'setViewport', x, y, scale }),
    setChrome: (bytes) => calls.push({ kind: 'setChrome', len: bytes.length }),
    setBackground: (bg, dot, pattern) =>
      calls.push({ kind: 'setBackground', bg, dot, pattern }),
    resizeSurface: (width, height) => {
      calls.push({ kind: 'resizeSurface', width, height });
    },
    setModifier: () => calls.push({ kind: 'setModifier' }),
    setModifierBox: () => {},
    setModifierCorner: () => {},
    registerFont: () => {},
    registerAnimationClip: () => {},
    registerAsset: () => {},
    cleanModifiers: () => calls.push({ kind: 'cleanModifiers' }),
    render: (_now, budget) => {
      calls.push({ kind: 'render', budget });
      return codes.length > 0 ? codes.shift()! : 0; // default Full
    },
    isContextLost: () => lost.value,
    layoutSnapshot: () => null,
    samplePixel: () => null,
    teardown: () => {},
  };
  return { core, calls, lost };
}

/** Minimal in-memory presence provider. `keyed` seeds the keyed-awareness map
 *  (e.g. a live `gesture/canvasBackground` override) for one local user. */
function makePresence(keyed?: Record<string, unknown>): PresenceProvider {
  let local: GesturePresence | null = null;
  const keyedState: Record<string, unknown> = { ...keyed };
  const subs = new Set<() => void>();
  const keyedSubs = new Set<{
    pattern: string;
    cb: (userId: string, key: string, value: unknown) => void;
  }>();
  return {
    getLocalPresence: () => local,
    setLocalPresence: (next: GesturePresence | null) => {
      local = next;
      subs.forEach((c) => c());
    },
    getRemotePresences: () => new Map(),
    subscribe: (cb: () => void) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    setLocalKey: (key: string, value: unknown) => {
      if (value === null) delete keyedState[key];
      else keyedState[key] = value;
      for (const sub of keyedSubs) {
        const matches = sub.pattern.endsWith('*')
          ? key.startsWith(sub.pattern.slice(0, -1))
          : key === sub.pattern;
        if (matches) sub.cb('local', key, value);
      }
    },
    setSharedKey: () => {},
    getKeyedPresences: () =>
      Object.keys(keyedState).length > 0
        ? new Map([['local', { ...keyedState }]])
        : new Map(),
    subscribeKeyed: (
      pattern: string,
      cb: (userId: string, key: string, value: unknown) => void,
    ) => {
      const sub = { pattern, cb };
      keyedSubs.add(sub);
      return () => keyedSubs.delete(sub);
    },
  } as unknown as PresenceProvider;
}

/**
 * A state provider over a real `SceneGraph`. `setGraph` swaps the active graph
 * (the page-switch the scene-store shim performs in production) so the engine's
 * graph-ref change detection + re-bulk can be exercised.
 */
function makeStateProvider(initial: SceneGraph): {
  provider: CanvasStateProvider;
  setGraph: (g: SceneGraph) => void;
  fire: () => void;
} {
  let graph = initial;
  const subs = new Set<() => void>();
  let viewport = { x: 0, y: 0, scale: 1 };
  const provider = {
    isEditable: () => true,
    getScene: () => ({
      nodes: graph.getAllNodes(),
      rootIds: graph.getRootIds(),
    }),
    getGraph: () => graph,
    getSelection: () => nodeSelection(),
    getComponentIndex: () => emptyComponentIndex,
    getViewport: () => viewport,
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
    getPages: () => [{ id: 'p1', name: 'Page 1' }],
    getActivePageId: () => 'p1',
    getLocks: () => ({
      isEscapeLocked: () => false,
      isEnterLocked: () => false,
    }),
    addNode: vi.fn(),
    removeNode: vi.fn(),
    moveNode: vi.fn(),
    reorderChildren: vi.fn(),
    updateNode: vi.fn(),
    updateComponent: vi.fn(),
    updateCollectionItem: vi.fn(),
    insertCollectionItem: vi.fn(),
    removeCollectionItem: vi.fn(),
    commit: (_l: string, fn: () => void) => Promise.resolve(fn()),
    commitEphemeral: (fn: () => void) => fn(),
    select: vi.fn(),
    deselect: vi.fn(),
    toggleSelect: vi.fn(),
    clearSelection: vi.fn(),
    setHovered: vi.fn(),
    setDropTargetFrame: vi.fn(),
    setViewport: (v: Partial<typeof viewport>) => {
      viewport = { ...viewport, ...v };
    },
    setActiveTool: vi.fn(),
    setActiveSubTool: vi.fn(),
    setCursor: vi.fn(),
    setActivePage: vi.fn(),
    setLock: vi.fn(),
    clearLock: vi.fn(),
    tryReleaseLock: vi.fn(),
    tryReleaseLocks: vi.fn(),
    setEditingPathId: vi.fn(),
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    enterEditing: vi.fn(),
    exitEditing: vi.fn(),
    updateEditingCursor: vi.fn(),
    createComponentFromSelection: vi.fn(),
    createInstance: vi.fn().mockReturnValue(null),
    removeComponent: vi.fn(),
    toggleAutoLayoutOnSelection: vi.fn(),
    nudgeSelection: vi.fn(),
    subscribe: (cb: () => void) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    getTokenStore: () => null,
  } as unknown as CanvasStateProvider;
  return {
    provider,
    setGraph: (g) => {
      graph = g;
    },
    fire: () => subs.forEach((c) => c()),
  };
}

/** The wasm render return codes (the boundary contract): 0 = Full, 1 = Partial. */
const RENDER_FULL = 0;
const RENDER_PARTIAL = 1;

/** Capture rAF callbacks so the test drives frames deterministically. */
let rafQueue: FrameRequestCallback[] = [];
let resizeObserverCallback: ResizeObserverCallback | null = null;

function flushFrames(n = 1): void {
  for (let i = 0; i < n; i++) {
    const queued = rafQueue;
    rafQueue = [];
    for (const cb of queued) cb(performance.now());
  }
}

beforeEach(() => {
  rafQueue = [];
  resizeObserverCallback = null;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafQueue.push(cb);
    return rafQueue.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  // jsdom lacks ResizeObserver — capture its callback so sizing tests can drive
  // an unchanged notification deterministically.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resizeObserverCallback = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function seedGraph(): SceneGraph {
  const g = createStandaloneSceneGraph();
  g.addNode(
    createNode('rect', {
      transform: { x: 10, y: 20, width: 100, height: 50, rotation: 0 },
    }),
    null,
  );
  g.addNode(
    createNode('frame', {
      transform: { x: 200, y: 0, width: 300, height: 300, rotation: 0 },
    }),
    null,
  );
  return g;
}

function makeCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 800;
  c.height = 600;
  // jsdom canvas methods used by pointer capture are stubbed lazily.
  c.setPointerCapture = () => {};
  c.releasePointerCapture = () => {};
  c.hasPointerCapture = () => false;
  return c;
}

describe('viewport LOD transitions', () => {
  it('updates label and agent indicator visibility without scheduling document work', () => {
    const { core, calls } = recordingCore();
    const labelCounts: number[] = [];
    const setChrome = core.setChrome;
    core.setChrome = (bytes) => {
      const view = new DataView(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength,
      );
      labelCounts.push(view.getUint16(CHROME_HEADER_OFFSETS.labelCount, true));
      setChrome(bytes);
    };
    const graph = seedGraph();
    const frame = [...graph.getAllNodes().values()].find(
      (node) => node.type === 'frame',
    )!;
    const sp = makeStateProvider(graph);
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    const seen: DirtyFlags[] = [];
    engine.systems.register(new LodSystem());
    engine.systems.register(new SpatialIndexSystem());
    engine.systems.register(new SceneGeometrySystem());
    const observeDirty: EngineSystem = {
      name: 'observe-dirty',
      init() {},
      destroy() {},
      update(dirty?: DirtyFlags) {
        if (dirty) seen.push(dirty);
      },
    };
    engine.systems.register(observeDirty);
    engine.init(document.createElement('div'), sp.provider, makePresence());
    flushFrames(4);
    expect(labelCounts.at(-1)).toBeGreaterThan(0);

    for (const scale of [0.3, 0.22, 0.15, 0.08, 0.15, 0.22, 0.3, 1]) {
      seen.length = 0;
      calls.length = 0;
      sp.provider.setViewport({ scale });
      sp.fire();
      flushFrames(4);
      expect(seen.length).toBeGreaterThan(0);
      expect(
        seen.every(
          (dirty) => dirty.nodes.size === 0 && !dirty.tokens && !dirty.editing,
        ),
        `zoom ${scale} must not invalidate document geometry or tokens`,
      ).toBe(true);
      expect(calls.some((call) => call.kind === 'applyDeltas')).toBe(false);
      expect(labelCounts.at(-1)).toBeGreaterThan(0);
    }
    calls.length = 0;
    engine.containerLabels.setWorkingFrames([frame.id]);
    flushFrames(4);
    expect(engine.containerLabels.readWorkingIndicator(frame.id)).not.toBeNull();
    engine.containerLabels.setWorkingFrames([]);
    flushFrames(4);
    expect(engine.containerLabels.readWorkingIndicator(frame.id)).toBeNull();
    expect(calls.some((call) => call.kind === 'applyDeltas')).toBe(false);
    engine.destroy();
  });
});

describe('text editor presentation frames', () => {
  it('keeps authored blank-line geometry when cursor capture changes the typing fallback', () => {
    const { core, calls } = recordingCore();
    const graph = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 300, y: 100, width: 190, height: 64, rotation: 0 },
      text: {
        autoResize: 'auto-height',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        leadingTrim: 'none',
        hangingPunctuation: false,
        hangingList: false,
        doc: buildTextDocFragment([
          {
            runs: [
              {
                text: 'A',
                marks: [{ type: 'fontSize', attrs: { value: 40 } }],
              },
            ],
          },
          { runs: [] },
          {
            runs: [
              {
                text: 'B',
                marks: [{ type: 'fontSize', attrs: { value: 18 } }],
              },
            ],
          },
        ]),
      },
    });
    graph.addNode(text);
    const metrics = new FixtureTextLayoutMetricsProvider();
    metrics.register(text.id, 0, {
      revision: 0,
      logicalSize: { width: 30, height: 120 },
      firstLine: { blockSize: 48, baselineFromTop: 38 },
    });
    metrics.register(text.id, 1, {
      revision: 1,
      logicalSize: { width: 40, height: 140 },
      firstLine: { blockSize: 48, baselineFromTop: 38 },
    });
    const sp = makeStateProvider(graph);
    // Product's scene adapter forwards graph writes to the provider. Derived
    // sizing must settle through that same wake before a presentation gesture.
    const stopGraph = graph.subscribeAll(sp.fire);
    let typingSize = 40;
    let editing: ReturnType<CanvasStateProvider['getEditingState']> = {
      nodeId: text.id,
      cursorPos: 2,
      selectionStart: null,
      selectionEnd: null,
    };
    sp.provider.getEditingState = () => editing;
    const authoredOrigin = {};
    // The document layer's role: classify the authored origin it owns.
    graph.setChangeSourceClassifier(({ local, origin }) => ({
      kind: !local
        ? 'remote'
        : origin === authoredOrigin
          ? 'local-authored'
          : 'local-derived',
    }));
    sp.provider.getGeometryPublicationPermit = (source) =>
      source.kind === 'local-authored' ? () => true : null;
    const creationProperties = canvasStateFixture().getCreationProperties;
    sp.provider.getCreationProperties = (type) => {
      const properties = creationProperties(type);
      return type === 'text' && properties !== null
        ? { ...properties, fontSize: typingSize }
        : properties;
    };
    const projection = new SceneGeometryProjection({
      textLayoutMetrics: metrics,
    });
    const project = vi.spyOn(projection, 'project');
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(new SceneGeometrySystem(projection));
    try {
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(8);
      expect(metrics.requests).toHaveLength(1);
      const requestBefore = metrics.requests[0]!.document.slice();
      const local = engine.getLocalScene()!;
      const boxBefore = {
        ...local.getEffectiveNode(text.id)!.components.transform,
      };
      const canonicalBefore = {
        ...graph.getNode(text.id)!.components.transform,
      };
      expect(boxBefore.height).toBe(120);
      expect(canonicalBefore.height).toBe(64);
      const fragment = graph.getNode(text.id)!.components.text!.doc;
      const documentBefore = fragment.toJSON();
      const versionBefore = graph.getVersion();

      typingSize = 18;
      editing = { ...editing, cursorPos: 7 };
      calls.length = 0;
      project.mockClear();
      sp.fire();
      flushFrames(8);
      expect(calls.some((call) => call.kind === 'render')).toBe(true);
      expect(local.getEffectiveNode(text.id)!.components.transform).toEqual(
        boxBefore,
      );
      expect(graph.getNode(text.id)!.components.transform).toEqual(
        canonicalBefore,
      );
      expect(metrics.requests).toHaveLength(1);
      expect(project).not.toHaveBeenCalled();
      expect(calls.filter((call) => call.kind === 'applyDeltas')).toHaveLength(
        0,
      );
      expect(fragment.toJSON()).toBe(documentBefore);
      expect(graph.getVersion()).toBe(versionBefore);
      expect(sp.provider.getCreationProperties('text').fontSize).toBe(18);

      fragment.doc!.transact(
        () => setPlainTextOnYFragment(fragment, 'Authored edit'),
        authoredOrigin,
      );
      calls.length = 0;
      project.mockClear();
      engine.markDirty();
      flushFrames(8);
      expect(metrics.requests).toHaveLength(2);
      expect(metrics.requests[1]!.document).not.toEqual(requestBefore);
      expect(project).toHaveBeenCalled();
      expect(calls.some((call) => call.kind === 'applyDeltas')).toBe(true);
      expect(graph.getNode(text.id)!.components.transform).toEqual({
        ...boxBefore,
        height: 140,
      });
    } finally {
      stopGraph();
      project.mockRestore();
      engine.destroy();
      graph.destroy();
    }
  });

  it('keeps cursor and range frames out of scene deltas and geometry projection', () => {
    const { core, calls } = recordingCore();
    const deltas: ArrayBuffer[] = [];
    const applyDeltas = core.applyDeltas;
    core.applyDeltas = (buffer) => {
      deltas.push(buffer.slice(0));
      return applyDeltas(buffer);
    };
    const graph = seedGraph();
    const text = createNode('text', {
      transform: { x: 300, y: 100, width: 190, height: 64, rotation: 0 },
      text: {
        autoResize: 'fixed',
        verticalAlign: 'top',
        textTruncation: 'none',
        maxLines: null,
        leadingTrim: 'none',
        hangingPunctuation: false,
        hangingList: false,
        doc: buildTextDocFragment([
          {
            runs: [
              {
                text: 'ABC',
                marks: [{ type: 'fontSize', attrs: { value: 40 } }],
              },
              {
                text: 'DEF',
                marks: [{ type: 'fontSize', attrs: { value: 18 } }],
              },
            ],
          },
        ]),
      },
    });
    graph.addNode(text);
    const sp = makeStateProvider(graph);
    let editing: ReturnType<CanvasStateProvider['getEditingState']> = {
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    };
    sp.provider.getEditingState = () => editing;
    sp.provider.getCreationProperties =
      canvasStateFixture().getCreationProperties;
    const projection = new SceneGeometryProjection();
    const project = vi.spyOn(projection, 'project');
    const geometry = new SceneGeometrySystem(projection);
    const frames: DirtyFlags[] = [];
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(geometry);
    const observe: EngineSystem = {
      name: 'observe-editing-frame',
      init() {},
      update(dirty) {
        if (dirty) frames.push(dirty);
      },
      destroy() {},
    };
    engine.systems.register(observe);
    try {
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(4);

      editing = { ...editing, nodeId: text.id };
      calls.length = 0;
      sp.fire();
      flushFrames(4);
      expect(calls.filter((call) => call.kind === 'applyDeltas')).toHaveLength(
        1,
      );
      expect(frames.at(-1)?.nodes.has(text.id)).toBe(true);
      const entryPayload = new Uint8Array(deltas.at(-1)!).slice(HEADER_SIZE);
      const version = graph.getVersion();
      const fragment = graph.getNode(text.id)!.components.text!.doc;
      const content = fragment.toJSON();

      for (const selection of [
        { cursorPos: 6, selectionStart: null, selectionEnd: null },
        { cursorPos: 1, selectionStart: 1, selectionEnd: 6 },
        { cursorPos: 3, selectionStart: 3, selectionEnd: 6 },
      ]) {
        editing = { ...editing, ...selection };
        calls.length = 0;
        frames.length = 0;
        project.mockClear();
        sp.fire();
        flushFrames(4);

        expect(graph.getVersion()).toBe(version);
        expect(fragment.toJSON()).toBe(content);
        expect(new Uint8Array(deltas.at(-1)!).slice(HEADER_SIZE)).toEqual(
          entryPayload,
        );
        expect(calls.some((call) => call.kind === 'render')).toBe(true);
        expect(frames.some((dirty) => dirty.editing)).toBe(true);
        // APPLY_DELTAS invalidates native text snapshots, even for an unchanged
        // payload. Presentation must not enter that host boundary.
        expect(
          calls.filter((call) => call.kind === 'applyDeltas'),
        ).toHaveLength(0);
        expect(project).not.toHaveBeenCalled();
      }

      editing = {
        nodeId: null,
        cursorPos: 0,
        selectionStart: null,
        selectionEnd: null,
      };
      calls.length = 0;
      sp.fire();
      flushFrames(4);
      expect(calls.filter((call) => call.kind === 'applyDeltas')).toHaveLength(
        1,
      );
      expect(frames.at(-1)?.nodes.has(text.id)).toBe(true);

      editing = { ...editing, nodeId: text.id, cursorPos: 1 };
      calls.length = 0;
      sp.fire();
      flushFrames(4);
      expect(calls.filter((call) => call.kind === 'applyDeltas')).toHaveLength(
        1,
      );
      expect(frames.at(-1)?.nodes.has(text.id)).toBe(true);

      setPlainTextOnYFragment(fragment, 'Changed');
      graph.updateComponent(text.id, 'transform', { width: 230 });
      calls.length = 0;
      project.mockClear();
      engine.markDirty();
      flushFrames(4);
      expect(calls.some((call) => call.kind === 'applyDeltas')).toBe(true);
      expect(project).toHaveBeenCalled();
      const pool = decodeDeltas(deltas);
      const emitted = pool
        .sortedIds()
        .map((id) => pool.get(id))
        .find((shape) => shape?.kind === 'text');
      expect(emitted?.w).toBe(230);
      expect(
        emitted?.text?.paragraphs
          .flatMap((paragraph) => paragraph.spans.map((span) => span.text))
          .join(''),
      ).toBe('Changed');
    } finally {
      project.mockRestore();
      engine.destroy();
      graph.destroy();
    }
  });
});

describe('initial render-surface size', () => {
  it('retries a failed asynchronous resize on the next unchanged size notification', async () => {
    vi.stubGlobal('devicePixelRatio', 1);
    const { core } = recordingCore();
    const resize = vi.fn().mockResolvedValueOnce(3).mockResolvedValue(0);
    core.resizeSurface = resize;
    const graph = seedGraph();
    const sp = makeStateProvider(graph);
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    const container = document.createElement('div');
    Object.defineProperty(container, 'clientWidth', { value: 800 });
    Object.defineProperty(container, 'clientHeight', { value: 600 });
    engine.init(container, sp.provider, makePresence());
    resizeObserverCallback?.([], {} as ResizeObserver);
    expect(resize).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    resizeObserverCallback?.([], {} as ResizeObserver);
    await Promise.resolve();
    expect(resize.mock.calls).toEqual([
      [800, 600],
      [800, 600],
    ]);
    resizeObserverCallback?.([], {} as ResizeObserver);
    expect(resize).toHaveBeenCalledTimes(2);
    engine.destroy();
  });

  it('keeps the latest successful size when an older resize fails late', async () => {
    vi.stubGlobal('devicePixelRatio', 1);
    const { core } = recordingCore();
    let failFirst!: (status: number) => void;
    const first = new Promise<number>((resolve) => {
      failFirst = resolve;
    });
    const resize = vi.fn().mockReturnValueOnce(first).mockResolvedValue(0);
    core.resizeSurface = resize;
    const graph = seedGraph();
    const sp = makeStateProvider(graph);
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    const container = document.createElement('div');
    let width = 800;
    Object.defineProperty(container, 'clientWidth', { get: () => width });
    Object.defineProperty(container, 'clientHeight', { value: 600 });
    engine.init(container, sp.provider, makePresence());
    width = 900;
    resizeObserverCallback?.([], {} as ResizeObserver);
    await Promise.resolve();
    failFirst(3);
    await Promise.resolve();
    resizeObserverCallback?.([], {} as ResizeObserver);
    expect(resize.mock.calls).toEqual([
      [800, 600],
      [900, 600],
    ]);
    engine.destroy();
  });

  it('synchronizes the surface once when the DOM canvas already has the expected size', () => {
    vi.stubGlobal('devicePixelRatio', 1);
    const { core, calls } = recordingCore();
    const graph = seedGraph();
    const sp = makeStateProvider(graph);
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);
    const container = document.createElement('div');
    Object.defineProperty(container, 'clientWidth', { value: 800 });
    Object.defineProperty(container, 'clientHeight', { value: 600 });

    engine.init(container, sp.provider, makePresence());

    expect(calls.filter((call) => call.kind === 'resizeSurface')).toEqual([
      { kind: 'resizeSurface', width: 800, height: 600 },
    ]);

    resizeObserverCallback?.([], {} as ResizeObserver);

    expect(calls.filter((call) => call.kind === 'resizeSurface')).toEqual([
      { kind: 'resizeSurface', width: 800, height: 600 },
    ]);

    engine.destroy();
  });
});

describe('device-pixel-ratio change without a container resize (monitor move)', () => {
  it('resizes the backing store when dpr changes even though the CSS size did not', () => {
    // A window dragged between displays of different density (or a browser-zoom
    // step) changes devicePixelRatio WITHOUT changing the container's CSS size —
    // ResizeObserver never fires, so the once-per-resize dpr re-read misses it.
    // The engine must watch the dpr itself (resolution media query); otherwise
    // the canvas keeps the old density and the browser upscales the whole frame:
    // uniform blur on EVERY node kind (the reported "jakość okropna" class).
    const mqListeners: Array<() => void> = [];
    vi.stubGlobal('devicePixelRatio', 1);
    vi.stubGlobal('matchMedia', (query: string) => ({
      media: query,
      matches: true,
      addEventListener: (_type: string, cb: () => void) => {
        mqListeners.push(cb);
      },
      removeEventListener: (_type: string, cb: () => void) => {
        const i = mqListeners.indexOf(cb);
        if (i >= 0) mqListeners.splice(i, 1);
      },
    }));

    const { core, calls } = recordingCore();
    const graph = seedGraph();
    const sp = makeStateProvider(graph);
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);
    engine.systems.register(new SpatialIndexSystem());
    const container = document.createElement('div');
    Object.defineProperty(container, 'clientWidth', { value: 800 });
    Object.defineProperty(container, 'clientHeight', { value: 600 });
    engine.init(container, sp.provider, makePresence());
    expect(
      mqListeners.length,
      'the engine arms a dpr media-query watch',
    ).toBeGreaterThan(0);

    // The monitor move: dpr flips to 2, CSS size unchanged, NO ResizeObserver.
    vi.stubGlobal('devicePixelRatio', 2);
    for (const cb of [...mqListeners]) cb();

    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(1200);
    expect(
      calls.filter((call) => call.kind === 'resizeSurface'),
      'the Skia surface synchronizes initially and re-wraps at the new density',
    ).toEqual([
      { kind: 'resizeSurface', width: 800, height: 600 },
      { kind: 'resizeSurface', width: 1600, height: 1200 },
    ]);

    engine.destroy();
  });
});

describe('RenderCoreCanvasEngine', () => {
  it('exposes frame growth only while a supporting core owns the reveal port', () => {
    const { core } = recordingCore();
    const legacy = new RenderCoreCanvasEngine(core, makeCanvas());
    expect(legacy.sceneReveal.supportsFrameGrowth).toBe(false);
    expect(() => legacy.sceneReveal.set([{
      nodeId: 'frame', clip: 1, opacity: 1,
      heightTransition: { generation: 1, fromHeight: 10, toHeight: 20, elapsedMs: 0, durationMs: 300 },
    }])).toThrow('Renderer does not support frame growth');
    legacy.destroy();

    const engine = new RenderCoreCanvasEngine(
      { ...core, supportsFrameGrowth: true },
      makeCanvas(),
    );
    const port = engine.sceneReveal;
    expect(port.supportsFrameGrowth).toBe(true);
    engine.destroy();
    expect(port.supportsFrameGrowth).toBe(false);
  });

  it('routes wheel input from a canvas-local DOM overlay through navigation', () => {
    const { core } = recordingCore();
    const graph = seedGraph();
    const { provider } = makeStateProvider(graph);
    const canvas = makeCanvas();
    const container = document.createElement('div');
    const textEditorOverlay = document.createElement('div');
    container.append(canvas, textEditorOverlay);
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 50,
      left: 100,
      top: 50,
      right: 900,
      bottom: 650,
      width: 800,
      height: 600,
      toJSON: () => ({}),
    });
    const engine = new RenderCoreCanvasEngine(core, canvas);
    engine.interactions.register(new NavigationHandler());
    engine.init(container, provider, makePresence());

    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const uninstall = installInputLatencyProbe(canvas, probe);

    const wheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      clientX: 110,
      clientY: 70,
      deltaY: -25,
    });
    textEditorOverlay.dispatchEvent(wheel);

    expect(wheel.defaultPrevented).toBe(true);
    const identity = probe.claimLatestPendingIdentity();
    expect(identity).toMatchObject({
      sceneRevision: graph.getVersion(), viewportRevision: 1, inputSeq: 1,
    });
    probe.onCommit(identity!, false);
    expect(provider.getViewport()).toEqual({
      x: expect.closeTo(-4.142_136),
      y: expect.closeTo(-8.284_271),
      scale: expect.closeTo(1.414_214),
    });

    // Neither a wheel outside the interaction surface nor a zero camera move
    // should acquire a visual identity.
    document.body.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 40 }));
    textEditorOverlay.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
    expect(probe.claimLatestPendingIdentity()).toBeNull();
    uninstall();
    engine.destroy();
  });

  it('registers the shared systems + interaction handlers (no rendering layer)', () => {
    const { core } = recordingCore();
    const graph = seedGraph();
    const { provider } = makeStateProvider(graph);
    const presence = makePresence();
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);

    engine.systems.register(new ViewportManager(engine.viewportSink));
    engine.systems.register(new SpatialIndexSystem());
    engine.interactions.register(new SelectionHandler());

    engine.init(document.createElement('div'), provider, presence);

    const systemNames = engine.systems.getPlugins().map((p) => p.name);
    const handlerNames = engine.interactions.getPlugins().map((p) => p.name);
    expect(systemNames).toContain('viewportManager');
    expect(systemNames).toContain('spatialIndex');
    expect(handlerNames).toContain('selection');

    engine.destroy();
  });

  it('drives one frame: apply_deltas (bulk first) + set_viewport + set_chrome + set_background + render', () => {
    const { core, calls } = recordingCore();
    const graph = seedGraph();
    const { provider } = makeStateProvider(graph);
    const presence = makePresence();
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);
    engine.systems.register(new ViewportManager(engine.viewportSink));
    engine.systems.register(new SpatialIndexSystem());

    engine.init(document.createElement('div'), provider, presence);
    flushFrames(1);

    const kinds = calls.map((c) => c.kind);
    expect(kinds).toContain('applyDeltas');
    expect(kinds).toContain('setViewport');
    expect(kinds).toContain('setChrome');
    expect(kinds).toContain('setBackground');
    expect(kinds).toContain('render');

    // The FIRST applyDeltas is a BULK seed.
    const firstApply = calls.find((c) => c.kind === 'applyDeltas');
    expect(firstApply).toMatchObject({ kind: 'applyDeltas', bulk: true });

    // Drive order: apply_deltas before render.
    const applyIdx = kinds.indexOf('applyDeltas');
    const backgroundIdx = kinds.indexOf('setBackground');
    const renderIdx = kinds.indexOf('render');
    expect(applyIdx).toBeLessThan(renderIdx);
    expect(backgroundIdx).toBeLessThan(renderIdx);

    engine.destroy();
  });

  it('does not publish false snapshot readiness at an async-cache frame boundary', () => {
    const { core } = recordingCore();
    const asyncCore: RenderCoreHost = {
      ...core,
      textLayoutSnapshotAvailability: 'async-cache',
    };
    const graph = seedGraph();
    const { provider } = makeStateProvider(graph);
    const engine = new RenderCoreCanvasEngine(asyncCore, makeCanvas());
    const seen: number[] = [];
    const unsubscribe = subscribeTextLayoutSnapshots((generation) => {
      seen.push(generation);
    });

    engine.init(document.createElement('div'), provider, makePresence());
    const beforeFrame = seen.length;
    flushFrames(1);

    expect(seen).toHaveLength(beforeFrame);
    unsubscribe();
    engine.destroy();
  });

  describe('program definitions across a WebGL context loss and restore', () => {
    const WAVE: ProgramDefinition = {
      id: 'wave',
      name: 'Wave',
      role: 'fill',
      source: 'half4 main(float2 p) { return half4(1); }',
      inputs: [
        { name: 'speed', label: 'Speed', type: 'number', min: 0, max: 10, default: 1 },
      ],
    };

    type ProgramEvent =
      | { kind: 'registerProgram'; wireId: number; bytes: number[] }
      | { kind: 'unregisterProgram'; wireId: number }
      | { kind: 'applyDeltas'; bulk: boolean; buffer: ArrayBuffer }
      | { kind: 'render' };

    function programHost() {
      const { core, lost } = recordingCore();
      const events: ProgramEvent[] = [];
      const host: RenderCoreHost = {
        ...core,
        applyDeltas: (buffer) => {
          events.push({ kind: 'applyDeltas', bulk: isBulkBuffer(buffer), buffer });
          return core.applyDeltas(buffer);
        },
        render: (now, budget) => {
          events.push({ kind: 'render' });
          return core.render(now, budget);
        },
        registerProgram: (bytes) =>
          events.push({
            kind: 'registerProgram',
            wireId: new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true),
            bytes: [...bytes],
          }),
        unregisterProgram: (wireId) =>
          events.push({ kind: 'unregisterProgram', wireId }),
      };
      return { host, events, lost };
    }

    function programScene() {
      const graph = createStandaloneSceneGraph();
      graph.addNode(
        createNode('rect', {
          transform: { x: 0, y: 0, width: 100, height: 60, rotation: 0 },
          fills: {
            fills: [
              {
                paint: { type: 'program', programId: 'wave', inputs: { speed: 2 } },
                opacity: 1,
                visible: true,
              },
            ],
          },
        }),
        null,
      );
      const ydoc = new Y.Doc();
      const programs = new YjsProgramRegistry(ydoc, ydoc.getMap('programs'), 'test');
      programs.upsert(WAVE);
      return { graph, programs };
    }

    /** The program wire id the (first) program fill in `buffers` names. */
    function usedWireId(buffers: readonly ArrayBuffer[]): number | undefined {
      const pool = decodeDeltas(buffers);
      for (const id of pool.sortedIds()) {
        const fill = pool.get(id)!.fills[0] as
          | { paint?: { program?: { wireId: number } } }
          | undefined;
        if (fill?.paint?.program) return fill.paint.program.wireId;
      }
      return undefined;
    }

    it('re-registers every definition before the restore bulk, and the programs paint again', () => {
      const { host, events, lost } = programHost();
      const { graph, programs } = programScene();
      const { provider } = makeStateProvider(graph);
      const withPrograms = {
        ...provider,
        getProgramDefinitions: () => programs,
      } as CanvasStateProvider;
      const engine = new RenderCoreCanvasEngine(host, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), withPrograms, makePresence());
      flushFrames(1);

      // The definition reached render-core before the first delta naming it.
      const firstRegister = events.findIndex((e) => e.kind === 'registerProgram');
      const firstBulk = events.findIndex((e) => e.kind === 'applyDeltas' && e.bulk);
      expect(firstRegister).toBeGreaterThanOrEqual(0);
      expect(firstRegister).toBeLessThan(firstBulk);
      const wireId = usedWireId([
        (events[firstBulk] as { buffer: ArrayBuffer }).buffer,
      ]);
      expect(wireId).toBeDefined();
      expect(events[firstRegister]).toMatchObject({ wireId });

      // The context is lost; the definition is edited meanwhile.
      lost.value = true;
      const edited = { ...WAVE, source: 'half4 main(float2 p) { return half4(0.25); }' };
      programs.upsert(edited);
      flushFrames(2);

      // Restored: render-core's program table is empty again.
      lost.value = false;
      events.length = 0;
      engine.reapplyAfterRestore();
      flushFrames(1);

      const registers = events.filter((e) => e.kind === 'registerProgram');
      // Exactly the current definition, once — no stale payload from before the loss.
      expect(registers).toEqual([
        {
          kind: 'registerProgram',
          wireId,
          bytes: [...encodeProgramDefinition(edited, wireId!)],
        },
      ]);
      expect(events.some((e) => e.kind === 'unregisterProgram')).toBe(false);
      const restoreBulk = events.findIndex((e) => e.kind === 'applyDeltas' && e.bulk);
      expect(restoreBulk).toBeGreaterThan(
        events.findIndex((e) => e.kind === 'registerProgram'),
      );
      // The re-seeded mirror names the same wire id, so the program paints again.
      expect(
        usedWireId([(events[restoreBulk] as { buffer: ArrayBuffer }).buffer]),
      ).toBe(wireId);
      expect(events.at(-1)).toEqual({ kind: 'render' });

      engine.destroy();
      programs.destroy();
    });

    it('draws no programs on a host without program registration, without throwing', () => {
      const { core } = recordingCore();
      const { graph, programs } = programScene();
      const { provider } = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(
        document.createElement('div'),
        { ...provider, getProgramDefinitions: () => programs } as CanvasStateProvider,
        makePresence(),
      );
      expect(() => {
        flushFrames(1);
        programs.upsert({ ...WAVE, source: 's' });
        engine.reapplyAfterRestore();
        flushFrames(1);
      }).not.toThrow();
      engine.destroy();
      programs.destroy();
    });
  });

  it('pushes the current background before the first render after context restore', () => {
    const { core, calls } = recordingCore();
    const graph = seedGraph();
    const { provider } = makeStateProvider(graph);
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(new SpatialIndexSystem());

    engine.init(document.createElement('div'), provider, makePresence());
    flushFrames(1);
    calls.length = 0;

    engine.reapplyAfterRestore();
    flushFrames(1);

    const kinds = calls.map((call) => call.kind);
    expect(kinds.indexOf('setBackground')).toBeLessThan(
      kinds.indexOf('render'),
    );

    engine.destroy();
  });

  it('a live canvas-background gesture override wins over the committed theme for set_background', () => {
    const { core, calls } = recordingCore();
    const graph = seedGraph();
    const { provider } = makeStateProvider(graph);
    // Committed theme is 0xf5f5f5 / dots; the gesture keyed slot (written by a
    // panel background scrub) overrides it live for the duration of the drag.
    const presence = makePresence({
      [CANVAS_BACKGROUND_GESTURE_SLOT]: { color: '#ff0000', pattern: 'plain' },
    });
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);
    engine.systems.register(new ViewportManager(engine.viewportSink));
    engine.systems.register(new SpatialIndexSystem());

    engine.init(document.createElement('div'), provider, presence);
    flushFrames(1);

    const bg = [...calls].reverse().find((c) => c.kind === 'setBackground') as
      | { kind: 'setBackground'; bg: number; dot: number; pattern: number }
      | undefined;
    expect(bg).toBeDefined();
    expect(bg!.bg).toBe(cssToRgb24('#ff0000')); // the override, NOT committed 0xf5f5f5
    expect(bg!.pattern).toBe(1); // 'plain'
    expect(bg!.dot).toBe(0xcccccc); // dot colour stays from the committed theme

    engine.destroy();
  });

  it('a canvas-background keyed-presence update wakes the sleeping engine and pushes the live color', () => {
    const { core, calls } = recordingCore();
    const graph = seedGraph();
    const { provider } = makeStateProvider(graph);
    const presence = makePresence();
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(new ViewportManager(engine.viewportSink));
    engine.systems.register(new SpatialIndexSystem());

    engine.init(document.createElement('div'), provider, presence);
    flushFrames(1);
    calls.length = 0;

    presence.setLocalKey(CANVAS_BACKGROUND_GESTURE_SLOT, {
      color: '#ff0000',
      pattern: 'plain',
    });
    flushFrames(1);

    expect(calls.find((call) => call.kind === 'setBackground')).toEqual({
      kind: 'setBackground',
      bg: 0xff0000,
      dot: 0xcccccc,
      pattern: 1,
    });

    engine.destroy();
  });

  it('a committed canvas-background change wakes the sleeping engine and pushes the new theme', () => {
    const { core, calls } = recordingCore();
    const graph = seedGraph();
    const sp = makeStateProvider(graph);
    let background = 0xf5f5f5;
    sp.provider.getTheme = () => ({
      theme: 'light',
      dotColor: 0xcccccc,
      background,
      selectionColor: 0x0d99ff,
      backgroundPattern: 'plain',
      canvasColor: `#${background.toString(16).padStart(6, '0')}`,
    });
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(new ViewportManager(engine.viewportSink));
    engine.systems.register(new SpatialIndexSystem());

    engine.init(document.createElement('div'), sp.provider, makePresence());
    flushFrames(1);
    calls.length = 0;

    background = 0x336699;
    sp.fire();
    flushFrames(1);

    expect(calls.find((call) => call.kind === 'setBackground')).toEqual({
      kind: 'setBackground',
      bg: 0x336699,
      dot: 0xcccccc,
      pattern: 1,
    });

    engine.destroy();
  });

  it('emits an INCREMENTAL delta on a subsequent frame (not a per-frame re-bulk)', () => {
    const { core, calls } = recordingCore();
    const graph = seedGraph();
    const sp = makeStateProvider(graph);
    const presence = makePresence();
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);
    engine.systems.register(new SpatialIndexSystem());

    engine.init(document.createElement('div'), sp.provider, presence);
    flushFrames(1); // bulk frame
    calls.length = 0;

    // A node edit + a wake → second frame is an incremental dirty-pull.
    graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 999 });
    engine.markDirty();
    flushFrames(1);

    const applies = calls.filter((c) => c.kind === 'applyDeltas');
    expect(applies.length).toBeGreaterThan(0);
    expect(
      applies.every((c) => c.kind === 'applyDeltas' && c.bulk === false),
    ).toBe(true);

    engine.destroy();
  });

  it('renders a page with nested Hug/Fill layout and continues updating its viewport', () => {
    const nextGraph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 300, height: 100, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      },
    });
    const child = createNode('frame', {
      transform: { x: 0, y: 0, width: 50, height: 20, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'hug', vertical: 'fixed' },
        },
      },
      layoutChild: {
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        bounds: { horizontal: {}, vertical: {} },
      },
    });
    nextGraph.addNode(parent);
    nextGraph.addNode(child, parent.id);
    nextGraph.addNode(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 50, height: 20, rotation: 0 },
      }),
      child.id,
    );

    const { core, calls } = recordingCore();
    const state = makeStateProvider(seedGraph());
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(new SceneGeometrySystem());
    engine.init(document.createElement('div'), state.provider, makePresence());
    flushFrames(2);
    calls.length = 0;

    state.setGraph(nextGraph);
    state.fire();
    expect(() => flushFrames(2)).not.toThrow();
    expect(calls).toContainEqual(
      expect.objectContaining({ kind: 'applyDeltas', bulk: true }),
    );
    expect(calls).toContainEqual(expect.objectContaining({ kind: 'render' }));
    expect(rafQueue).toHaveLength(0);

    calls.length = 0;
    state.provider.setViewport({ scale: 2 });
    state.fire();
    flushFrames(2);
    expect(calls).toContainEqual(
      expect.objectContaining({ kind: 'setViewport', scale: 2 }),
    );
    expect(calls).toContainEqual(expect.objectContaining({ kind: 'render' }));
    expect(rafQueue).toHaveLength(0);
    engine.destroy();
  });

  it('renders with what the live frame left of its budget', () => {
    let clock = 1_000;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
    let systemMs = 0;
    const { core, calls } = recordingCore();
    const state = makeStateProvider(seedGraph());
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    // Stands for this frame's geometry/index work before the render.
    const slowSystem: EngineSystem = {
      name: 'slow-test-system',
      init: () => {},
      update: () => {
        clock += systemMs;
      },
      destroy: () => {},
    };
    engine.systems.register(slowSystem);
    try {
      engine.init(
        document.createElement('div'),
        state.provider,
        makePresence(),
      );
      flushFrames(2);
      const budgets = () =>
        calls.flatMap((call) => (call.kind === 'render' ? [call.budget] : []));
      for (const [ms, expected] of [
        [7, LIVE_FRAME_BUDGET_MS - 7],
        [20, MIN_RENDER_SLICE_MS],
      ] as const) {
        calls.length = 0;
        systemMs = ms;
        state.provider.setViewport({ scale: 1 + ms / 100 });
        state.fire();
        flushFrames(1);
        expect(budgets()).toEqual([expected]);
      }
      expect(liveRenderBudgetMs(0)).toBe(LIVE_FRAME_BUDGET_MS);
    } finally {
      engine.destroy();
      now.mockRestore();
    }
  });

  it('page-switch handshake: a new graph reference triggers a BULK re-seed', () => {
    const { core, calls } = recordingCore();
    const graph1 = seedGraph();
    const sp = makeStateProvider(graph1);
    const presence = makePresence();
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);
    engine.systems.register(new SpatialIndexSystem());

    engine.init(document.createElement('div'), sp.provider, presence);
    flushFrames(1); // page-1 bulk
    calls.length = 0;
    const previousTextSource = engine.getTextLayoutSource();
    const invalidated = vi.fn(() => {
      expect(engine.getTextLayoutSource()).not.toBe(previousTextSource);
    });
    const offInvalidation =
      engine.canvasAnimations.subscribeInvalidation(invalidated);

    // Swap the active graph (page switch): the scene-store shim re-points.
    const graph2 = createStandaloneSceneGraph();
    graph2.addNode(
      createNode('ellipse', {
        transform: { x: 0, y: 0, width: 80, height: 80, rotation: 0 },
      }),
      null,
    );
    sp.setGraph(graph2);
    engine.markDirty();
    flushFrames(1);

    const firstApply = calls.find((c) => c.kind === 'applyDeltas');
    expect(firstApply).toMatchObject({ kind: 'applyDeltas', bulk: true });
    expect(invalidated).toHaveBeenCalledTimes(1);
    offInvalidation();

    engine.destroy();
  });

  it('ViewportManager forwards viewport state to render-core', () => {
    const { core, calls } = recordingCore();
    const graph = seedGraph();
    const sp = makeStateProvider(graph);
    const presence = makePresence();
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);
    engine.systems.register(new ViewportManager(engine.viewportSink));

    engine.init(document.createElement('div'), sp.provider, presence);
    flushFrames(1);
    calls.length = 0;

    // Pan/zoom the viewport + wake → ViewportManager pushes set_viewport. The
    // viewport's SCREEN-CSS pan (x: -150, y: 75) is converted to render-core's
    // WORLD-space pan by dividing by the scale (÷2 → -75, 37.5), so the on-screen
    // device translation is tx·scale·dpr in render-core screen space.
    sp.provider.setViewport({ x: -150, y: 75, scale: 2 });
    engine.markDirty();
    flushFrames(1);

    const viewports = calls.filter((c) => c.kind === 'setViewport');
    expect(viewports.length).toBeGreaterThan(0);
    expect(
      viewports.some(
        (c) =>
          c.kind === 'setViewport' &&
          c.x === -75 &&
          c.y === 37.5 &&
          c.scale === 2,
      ),
    ).toBe(true);

    engine.destroy();
  });

  it('skips the whole frame while the WebGL context is lost (no apply/render spin)', () => {
    const { core, calls, lost } = recordingCore();
    const graph = seedGraph();
    const sp = makeStateProvider(graph);
    const presence = makePresence();
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);
    engine.systems.register(new SpatialIndexSystem());

    engine.init(document.createElement('div'), sp.provider, presence);
    flushFrames(1);
    calls.length = 0;

    lost.value = true;
    engine.markDirty();
    flushFrames(1);

    expect(calls.filter((c) => c.kind === 'render')).toHaveLength(0);
    expect(calls.filter((c) => c.kind === 'applyDeltas')).toHaveLength(0);

    engine.destroy();
  });

  it('reapplies an unchanged live preview after an internal recovery bulk resets the host', () => {
    const { core, calls } = recordingCore(undefined, [0, -5, 0]);
    const graph = seedGraph();
    const { provider } = makeStateProvider(graph);
    const presence = makePresence();
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.init(document.createElement('div'), provider, presence);
    flushFrames(1);
    const selected = graph.getRootIds()[0]!;
    presence.setLocalPresence({
      gestureId: 'retained-drag',
      kind: 'drag',
      nodeIds: [selected],
      overrides: new Map([
        [
          selected,
          {
            transform: {
              ...graph.getNode(selected)!.components.transform,
              x: 30.173,
              y: 40.173,
            },
          },
        ],
      ]),
    });
    flushFrames(1);
    expect(calls.filter((c) => c.kind === 'setModifier')).toHaveLength(1);
    calls.length = 0;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    graph.updateComponent(graph.getRootIds()[1]!, 'transform', { x: 201 });
    engine.markDirty();
    flushFrames(1);
    expect(calls.filter((c) => c.kind === 'applyDeltas')).toHaveLength(2);
    expect(calls.filter((c) => c.kind === 'setModifier')).toHaveLength(1);
    errorSpy.mockRestore();
    engine.destroy();
    graph.destroy();
  });

  describe('apply_deltas status-code recovery ladder (render-core-audit P0 #19)', () => {
    /**
     * Drive the engine past its init BULK frame with a `recordingCore` whose
     * FIRST scripted `applyDeltas` code is consumed there — every test below
     * scripts `[0, ...]` so the init frame succeeds normally and the scripted
     * failure codes land on the frame the test actually drives.
     */
    function initPastBulk(
      core: RenderCoreHost,
      calls: CoreCall[],
      graph: SceneGraph,
    ) {
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(1); // init BULK — consumes the scripted `0`.
      calls.length = 0;
      return { engine, sp };
    }

    it('a rejected incremental delta logs with full context and performs exactly ONE re-BULK recovery', () => {
      // codes: [init bulk OK, incremental REJECTED (Truncated), recovery bulk OK].
      const { core, calls } = recordingCore(undefined, [0, -5, 0]);
      const graph = seedGraph();
      const { engine } = initPastBulk(core, calls, graph);

      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 999 });
      engine.markDirty();
      flushFrames(1);

      const applies = calls.filter((c) => c.kind === 'applyDeltas');
      expect(applies).toHaveLength(2);
      expect(applies[0]).toMatchObject({ kind: 'applyDeltas', bulk: false });
      expect(applies[1]).toMatchObject({ kind: 'applyDeltas', bulk: true });

      // Full-context log: code, variant name, buffer length, BULK-ness.
      expect(errorSpy).toHaveBeenCalledTimes(1);
      const message = errorSpy.mock.calls[0]![0] as string;
      expect(message).toContain('code=-5');
      expect(message).toContain('Truncated');
      expect(message).toContain('bufLen=');
      expect(message).toContain('wasBulk=false');

      errorSpy.mockRestore();
      engine.destroy();
    });

    it.each([0, 75])('restores a growing node after in-frame BULK recovery at +%i ms', (delay) => {
      const { core, calls } = recordingCore(undefined, [0, -5, 0]);
      const graph = createStandaloneSceneGraph();
      const node = createNode('rect');
      graph.addNode(node, null);
      const setChrome = vi.fn(core.setChrome);
      const { engine } = initPastBulk({ ...core, supportsFrameGrowth: true, setChrome }, calls, graph);
      const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        engine.sceneReveal.set([{
          nodeId: node.id, clip: 1, opacity: 1,
          heightTransition: { generation: 1, fromHeight: 20, toHeight: 60, durationMs: 300, elapsedMs: 8 },
        }]);
        flushFrames(1);
        setChrome.mockClear();
        clock.mockReturnValue(100 + delay);
        graph.updateComponent(node.id, 'transform', { x: 44 });
        engine.markDirty();
        flushFrames(1);
        expect(calls.filter(event => event.kind === 'applyDeltas').map(event => event.bulk)).toEqual([false, true]);
        expect(setChrome).toHaveBeenCalledTimes(1);
        const [bytes] = setChrome.mock.calls[0]!;
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        // A single unlabelled node with one growth track has no trailing text or placements.
        const track = bytes.byteLength - ANIMATION_FRAME_GROWTH_TRACK_SIZE;
        expect(view.getFloat64(track + ANIMATION_FRAME_GROWTH_TRACK_OFFSET_ELAPSED_MS, true)).toBe(8 + delay);
      } finally {
        log.mockRestore();
        clock.mockRestore();
        engine.destroy();
        graph.destroy();
      }
    });

    it('a recovery re-BULK that also fails on Version fires the reload-required signal exactly once, then stops pushing further deltas', () => {
      // codes: [init bulk OK, incremental REJECTED, recovery bulk REJECTED (Version)].
      const { core, calls } = recordingCore(undefined, [0, -5, -2]);
      const graph = seedGraph();
      const { engine } = initPastBulk(core, calls, graph);

      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const reloadInfos: ReloadRequiredInfo[] = [];
      engine.setReloadRequiredSink((info) => reloadInfos.push(info));

      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 999 });
      engine.markDirty();
      flushFrames(1);

      // Exactly two attempts this call — the rejected incremental, then ONE
      // re-BULK — never a second re-BULK (the guard against looping).
      const applies = calls.filter((c) => c.kind === 'applyDeltas');
      expect(applies).toHaveLength(2);
      expect(errorSpy).toHaveBeenCalledTimes(2);
      expect(reloadInfos).toEqual([{ code: -2, reason: 'Version' }]);

      // Sticky hard stop: a LATER frame never pushes another delta (or
      // re-fires the sink) — the guard holds across frames, not just within
      // the one triggering call.
      calls.length = 0;
      reloadInfos.length = 0;
      errorSpy.mockClear();
      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 1234 });
      engine.markDirty();
      flushFrames(1);
      expect(calls.filter((c) => c.kind === 'applyDeltas')).toHaveLength(0);
      expect(reloadInfos).toHaveLength(0);

      errorSpy.mockRestore();
      engine.destroy();
    });

    it('status 0 does no extra work: no log, no retry, no reload signal', () => {
      const { core, calls } = recordingCore(); // every applyDeltas call returns 0.
      const graph = seedGraph();
      const { engine } = initPastBulk(core, calls, graph);

      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      let reloadFired = 0;
      engine.setReloadRequiredSink(() => {
        reloadFired += 1;
      });

      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 999 });
      engine.markDirty();
      flushFrames(1);

      const applies = calls.filter((c) => c.kind === 'applyDeltas');
      expect(applies).toHaveLength(1);
      expect(applies[0]).toMatchObject({ kind: 'applyDeltas', bulk: false });
      expect(errorSpy).not.toHaveBeenCalled();
      expect(reloadFired).toBe(0);

      errorSpy.mockRestore();
      engine.destroy();
    });
  });

  describe('wake-loop in the JS shell (7f.2)', () => {
    it.each(['pointerup', 'destroy'] as const)(
      'publishes a cleared marquee after %s without a document/selection change',
      (ending) => {
        const { core, calls } = recordingCore();
        const chromeBuffers: Uint8Array[] = [];
        vi.spyOn(core, 'setChrome').mockImplementation((bytes) => {
          chromeBuffers.push(bytes.slice());
        });
        const sp = makeStateProvider(seedGraph());
        const canvas = makeCanvas();
        const engine = new RenderCoreCanvasEngine(core, canvas);
        let marquee!: MarqueeInteraction;
        engine.systems.register(new SpatialIndexSystem());
        const selectionPlugin: EngineSystem &
          Pick<SelectionHandler, 'marquee'> = {
          name: 'selection',
          init(context) {
            marquee = new MarqueeInteraction(context);
          },
          get marquee() {
            return marquee.getState();
          },
          update() {},
          destroy() {
            marquee.destroy();
          },
        };
        engine.systems.register(selectionPlugin);
        engine.init(document.createElement('div'), sp.provider, makePresence());
        flushFrames(5);
        const event = { shiftKey: false } as PointerEvent;
        const rect = canvas.getBoundingClientRect();
        marquee.onPointerDown(event, { x: 600, y: 400 }, rect);
        marquee.onPointerMove(event, { x: 650, y: 450 }, rect);
        // Reproduce the selection subscription that hid the missing overlay
        // notification during the actual drag, then let the loop sleep.
        sp.fire();
        flushFrames(5);
        const hasMarquee = () => {
          const bytes = chromeBuffers.at(-1)!;
          return (
            (new DataView(bytes.buffer, bytes.byteOffset).getUint16(
              CHROME_HEADER_OFFSETS.flags,
              true,
            ) &
              CHROME_HEADER_FLAGS.HAS_MARQUEE) !==
            0
          );
        };
        expect(hasMarquee()).toBe(true);
        const before = chromeBuffers.length;
        calls.length = 0;
        if (ending === 'pointerup') marquee.onPointerUp(event);
        else marquee.destroy();
        flushFrames(5);
        expect(marquee.getState()).toBeNull();
        expect(chromeBuffers.length).toBeGreaterThan(before);
        expect(hasMarquee()).toBe(false);
        expect(
          calls.filter((call) => call.kind === 'applyDeltas'),
        ).toHaveLength(0);
        expect(rafQueue).toHaveLength(0);
        engine.destroy();
      },
    );

    it('sleeps when idle — a frame with no change queues no further rAF', () => {
      const { core } = recordingCore();
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());

      // Drive the init-armed frame(s) to quiescence: keep flushing until the
      // loop stops re-arming (sleeps). A bounded loop guards a runaway.
      for (let i = 0; i < 10 && rafQueue.length > 0; i++) flushFrames(1);

      // Idle: the loop is asleep (no rAF queued) and produces zero further frames.
      expect(rafQueue.length).toBe(0);

      engine.destroy();
    });

    it('wakes on a state change (the JS shell push) and runs a frame', () => {
      const { core, calls } = recordingCore();
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      for (let i = 0; i < 10 && rafQueue.length > 0; i++) flushFrames(1);
      calls.length = 0;

      // A state-subscription wake (the JS shell push) re-arms the loop.
      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 321 });
      sp.fire();
      expect(rafQueue.length).toBeGreaterThan(0); // woken
      flushFrames(1);

      expect(calls.some((c) => c.kind === 'render')).toBe(true);

      engine.destroy();
    });

    it('drops the per-frame poll-diff on a drain frame (no provider re-read)', () => {
      // The 7f.2 win: a frame that wakes purely to drain a timesliced (Partial)
      // core render — nothing in the provider changed — must SKIP the poll-diff.
      // The first frame is Partial (re-arms the loop); the second is the drain.
      // Spy on DirtyTracker.poll directly — it's the per-frame diff we drop on a
      // drain frame (provider reads aren't a clean signal: ChromeProducer reads
      // getSelection on every render, drain included).
      const pollSpy = vi.spyOn(DirtyTracker.prototype, 'poll');
      const { core } = recordingCore([RENDER_PARTIAL, RENDER_FULL]);
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());

      // Frame 1: signaled (init markAll) → polls. render() returns Partial →
      // corePartialPending re-arms the loop for a drain frame.
      flushFrames(1);
      const pollsAfterFirst = pollSpy.mock.calls.length;
      expect(pollsAfterFirst).toBeGreaterThan(0); // polled

      // Frame 2 is the DRAIN: no wake fired, so stateDirtySignaled is false →
      // poll() is SKIPPED. The render still runs (drains the Partial), but the
      // redundant full-state diff does not.
      flushFrames(1);
      expect(pollSpy.mock.calls.length).toBe(pollsAfterFirst);

      pollSpy.mockRestore();
      engine.destroy();
    });
  });

  describe('settleToFull (deterministic drain-to-Full capture affordance)', () => {
    it('drives K Partial frames then a Full one and reports drained', () => {
      // render() returns Partial twice then Full → settleToFull loops 3 times
      // (K+1, K = 2) and reports drained.
      const { core, calls } = recordingCore([
        RENDER_PARTIAL,
        RENDER_PARTIAL,
        RENDER_FULL,
      ]);
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      calls.length = 0;

      const drained = engine.settleToFull();

      expect(drained).toBe(true);
      // Exactly K+1 = 3 render calls (2 Partial + the terminating Full).
      expect(calls.filter((c) => c.kind === 'render')).toHaveLength(3);
      // Each drive pushes the full per-frame work (delta + viewport + bg).
      expect(calls.some((c) => c.kind === 'applyDeltas')).toBe(true);
      expect(calls.some((c) => c.kind === 'setViewport')).toBe(true);
      expect(calls.some((c) => c.kind === 'setBackground')).toBe(true);

      engine.destroy();
    });

    it('binds a switched page before it polls, as a live frame does', () => {
      const { core, calls } = recordingCore([RENDER_FULL]);
      const sp = makeStateProvider(seedGraph());
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(1);
      const graph2 = createStandaloneSceneGraph();
      graph2.addNode(
        createNode('ellipse', {
          transform: { x: 0, y: 0, width: 80, height: 80, rotation: 0 },
        }),
        null,
      );
      sp.setGraph(graph2);
      calls.length = 0;

      expect(engine.settleToFull()).toBe(true);

      const firstApply = calls.find((c) => c.kind === 'applyDeltas');
      expect(firstApply).toMatchObject({ kind: 'applyDeltas', bulk: true });
      engine.destroy();
    });

    it('returns true immediately when the first frame is Full (one render)', () => {
      const { core, calls } = recordingCore([RENDER_FULL]);
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      calls.length = 0;

      const drained = engine.settleToFull();

      expect(drained).toBe(true);
      expect(calls.filter((c) => c.kind === 'render')).toHaveLength(1);

      engine.destroy();
    });

    it('respects maxFrames: a never-Full core caps the loop and reports NOT drained', () => {
      // render() always returns Partial → settleToFull never reaches Full and is
      // bounded by maxFrames (proving the cap, not an infinite loop).
      const { core, calls } = recordingCore();
      // Force every render to Partial by exhausting nothing — override directly.
      core.render = (_now: number, _budget: number) => {
        calls.push({ kind: 'render', budget: _budget });
        return RENDER_PARTIAL;
      };
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      calls.length = 0;

      const drained = engine.settleToFull(5);

      expect(drained).toBe(false);
      // Capped at exactly maxFrames render calls — no overrun, no infinite loop.
      expect(calls.filter((c) => c.kind === 'render')).toHaveLength(5);

      engine.destroy();
    });

    it('reports NOT drained while the WebGL context is lost (no render spin)', () => {
      const { core, calls, lost } = recordingCore();
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      calls.length = 0;

      lost.value = true;
      const drained = engine.settleToFull();

      expect(drained).toBe(false);
      expect(calls.filter((c) => c.kind === 'render')).toHaveLength(0);

      engine.destroy();
    });

    it('does NOT touch the rAF loop (the natural frame-pacing axis is unaffected)', () => {
      // settleToFull must not enqueue rAF frames — it's a synchronous capture
      // step, orthogonal to the render-on-demand loop the flip gate's 9d measures.
      const { core } = recordingCore([RENDER_PARTIAL, RENDER_FULL]);
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      // Drain the init-armed frame so the queue is empty before we measure.
      flushFrames(1);
      const queuedBefore = rafQueue.length;

      engine.settleToFull();

      expect(rafQueue.length).toBe(queuedBefore);

      engine.destroy();
    });
  });

  describe('committed-edit incremental delta — double-drain regression guard (9d.4)', () => {
    /**
     * A recording core that retains the actual delta `ArrayBuffer`s (not just
     * the bulk flag), so a committed edit can be decoded through the v2 reader
     * mirror and asserted to UPSERT the changed node. The shared `recordingCore`
     * above only logs the bulk bit / byteLength — this variant keeps the bytes.
     */
    function bufferRecordingCore(): {
      core: RenderCoreHost;
      deltas: ArrayBuffer[];
    } {
      const deltas: ArrayBuffer[] = [];
      const core: RenderCoreHost = {
        applyDeltas: (buf) => {
          deltas.push(buf);
          return 0;
        },
        setViewport: () => {},
        setChrome: () => {},
        setBackground: () => {},
        setModifier: () => {},
        setModifierBox: () => {},
        setModifierCorner: () => {},
        registerFont: () => {},
        registerAnimationClip: () => {},
        registerAsset: () => {},
        cleanModifiers: () => {},
        render: () => 0, // always Full
        isContextLost: () => false,
        layoutSnapshot: () => null,
        samplePixel: () => null,
        teardown: () => {},
      };
      return { core, deltas };
    }

    it('a committed transform edit UPSERTs the changed node in the incremental delta', () => {
      const { core, deltas } = bufferRecordingCore();
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());

      // Drive the init bulk frame, then build the Rust-mirror pool from it so
      // the subsequent incremental's effect is observable against a real mirror.
      flushFrames(1);
      const pool = new DecodedPoolV2();
      for (const buf of deltas) applyDeltaV2ToPool(pool, buf);
      deltas.length = 0;

      // The node whose transform we edit, and its committed x BEFORE the edit.
      const editedId = graph.getRootIds()[0]!;
      const beforeX = graph.getNode(editedId)!.components.transform.x;

      // COMMITTED scene edit (NOT a presence gesture) on the active graph.
      graph.updateComponent(editedId, 'transform', { x: 999 });
      engine.markDirty();
      flushFrames(1);

      // The incremental delta(s) this frame emitted must be NON-EMPTY and carry
      // an UPSERT for the edited node. Apply them onto the bulk-seeded pool: if
      // the double-drain regression were present, the serializer would have
      // pulled an EMPTY changed set, emitted no UPSERT, and the mirror's x would
      // stay at `beforeX` (this assertion goes red).
      expect(deltas.length).toBeGreaterThan(0);
      let interned = -1;
      for (const buf of deltas) applyDeltaV2ToPool(pool, buf);

      // Resolve the edited node's interned id by scanning the pool for the one
      // shape whose x is now 999 (the bulk had two distinct x's: 10 and 200).
      for (const id of pool.sortedIds()) {
        const shape = pool.get(id);
        if (shape && shape.x === 999) {
          interned = id;
          break;
        }
      }
      expect(beforeX).not.toBe(999); // sanity: the edit actually moved x
      expect(interned).toBeGreaterThan(0); // the edited node reached the mirror
      expect(pool.get(interned)!.x).toBe(999);

      engine.destroy();
    });

    it('drains the engine graph changed-ids exactly ONCE per frame (shared-drain invariant)', () => {
      // The fix hands the DirtyTracker's already-flushed node-id set to the
      // serializer instead of letting the serializer re-pull
      // `getRecentNodeChanges()` independently. Spying the engine graph's
      // drain accumulator proves the single-drain: a committed-edit frame calls
      // it EXACTLY once (the DirtyTracker.poll), never twice (no independent
      // re-drain inside serializeIncremental). A reintroduced double-drain would
      // bump this to 2 AND zero out the second pull — exactly the silent drop.
      const { core } = bufferRecordingCore();
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());

      // Drive past the init bulk frame to a quiescent state.
      for (let i = 0; i < 10 && rafQueue.length > 0; i++) flushFrames(1);

      const drainSpy = vi.spyOn(graph, 'getRecentNodeChanges');

      // One committed-edit frame: poll drains once; the serializer consumes the
      // handed-down set without touching the graph accumulator again.
      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 42 });
      engine.markDirty();
      flushFrames(1);

      expect(drainSpy.mock.calls.length).toBe(1);

      drainSpy.mockRestore();
      engine.destroy();
    });
  });

  describe('asset push + re-register on context restore (A#1 / A#3)', () => {
    /** A core recording every registerFont / registerAsset id (the push channels). */
    function pushRecordingCore(): {
      core: RenderCoreHost;
      fonts: number[];
      assets: { id: number; len: number }[];
      deltas: ArrayBuffer[];
    } {
      const fonts: number[] = [];
      const assets: { id: number; len: number }[] = [];
      const deltas: ArrayBuffer[] = [];
      const core: RenderCoreHost = {
        applyDeltas: (buffer) => {
          deltas.push(buffer);
          return 0;
        },
        setViewport: () => {},
        setChrome: () => {},
        setBackground: () => {},
        setModifier: () => {},
        setModifierBox: () => {},
        setModifierCorner: () => {},
        registerFont: (id) => fonts.push(id),
        registerAnimationClip: () => {},
        registerAsset: (id, bytes) => assets.push({ id, len: bytes.length }),
        cleanModifiers: () => {},
        render: () => 0,
        isContextLost: () => false,
        layoutSnapshot: () => null,
        samplePixel: () => null,
        teardown: () => {},
      };
      return { core, fonts, assets, deltas };
    }

    /** A graph seeded with one image node carrying `src`. */
    function imageGraph(src: string): SceneGraph {
      const g = createStandaloneSceneGraph();
      g.addNode(
        createNode('image', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
          image: { src, fit: 'fill' },
        }),
        null,
      );
      return g;
    }

    it('retains the original bytes of a painted URL for export until the engine is destroyed', async () => {
      const src = 'blob:https://editor.test/picture';
      const bytes = redPixelPng();
      const fetch = vi.fn().mockResolvedValue(new Response(bytes));
      vi.stubGlobal('fetch', fetch);
      const { core, assets } = pushRecordingCore();
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      try {
        engine.systems.register(new SpatialIndexSystem());
        engine.init(document.createElement('div'), makeStateProvider(imageGraph(src)).provider, makePresence());
        flushFrames(1);
        await vi.waitFor(() => expect(assets.some((asset) => asset.len === bytes.length)).toBe(true));
        const original = engine.getLoadedImageBytes(src);
        expect(original).toEqual(bytes);
        original!.fill(0);
        expect(engine.getLoadedImageBytes(src)).toEqual(bytes);
        expect(fetch).toHaveBeenCalledTimes(1);
      } finally {
        engine.destroy();
        vi.unstubAllGlobals();
      }
      expect(engine.getLoadedImageBytes(src)).toBeUndefined();
    });

    it('pushes an already-registered asset to the core, keyed by the serializer assetId', () => {
      const src = 'img-already-loaded';
      // Bytes land in the registry BEFORE the engine binds (the common case once
      // the data-URL/fetch decode resolved).
      const { core, assets, deltas } = pushRecordingCore();
      const sp = makeStateProvider(imageGraph(src));
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.registerAsset(src, new Uint8Array([1, 2, 3, 4, 5]));
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(1);

      // Exactly one asset pushed, with the bytes we registered.
      expect(assets.length).toBeGreaterThanOrEqual(1);
      const five = assets.find((a) => a.len === 5);
      expect(five).toBeDefined();
      // The resource channel and scene delta must agree on the image's wire id.
      const pool = decodeDeltas(deltas);
      const imageShape = pool
        .sortedIds()
        .map((id) => pool.get(id))
        .find((shape) => shape?.kind === 'image');
      expect(imageShape?.image).not.toBeNull();
      expect(five!.id).toBe(imageShape!.image!.assetId);

      engine.destroy();
    });

    it('pushes a newly-registered asset through the registry subscription and re-paints', () => {
      const src = 'img-lands-late';
      const { core, assets } = pushRecordingCore();
      const sp = makeStateProvider(imageGraph(src));
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(1);
      const before = assets.length;

      // The decode/fetch resolves LATER — bytes register after init.
      engine.registerAsset(src, new Uint8Array([9, 9, 9]));

      const three = assets.find((a) => a.len === 3);
      expect(three).toBeDefined();
      expect(assets.length).toBeGreaterThan(before);
      // The registration re-painted (markDirty wakes the loop).
      expect(rafQueue.length).toBeGreaterThan(0);

      engine.destroy();
    });

    it('does not echo geometry-refed LocalScene writes into the next frame', () => {
      const { core } = pushRecordingCore();
      const sp = makeStateProvider(imageGraph('echo-probe'));
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      const geometry = new SceneGeometrySystem();
      const refeeds = vi.spyOn(geometry, 'refeedsLocalSceneChange');
      engine.systems.register(geometry);
      const seen: string[][] = [];
      const probe: EngineSystem = {
        name: 'dirty-probe',
        init() {},
        destroy() {},
        update(dirty) {
          if (dirty?.nodes.size) seen.push([...dirty.nodes]);
        },
      };
      engine.systems.register(probe);
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(5);
      seen.length = 0;
      const change = {
        revision: 1,
        owner: 'derived',
        kind: 'batch' as const,
        affectedIds: ['echoed'],
      };

      refeeds.mockReturnValue(true);
      engine.invalidateLocalSceneChange(change);
      flushFrames(2);
      expect(seen.flat()).not.toContain('echoed');

      refeeds.mockReturnValue(false);
      engine.invalidateLocalSceneChange(change);
      flushFrames(2);
      expect(seen.flat()).toContain('echoed');

      engine.destroy();
    });

    it('repaints a late asset without resyncing the whole scene', () => {
      const src = 'img-lands-late-no-resync';
      const { core } = pushRecordingCore();
      let renders = 0;
      const countingCore: RenderCoreHost = {
        ...core,
        render: () => {
          renders += 1;
          return 0;
        },
      };
      const sp = makeStateProvider(imageGraph(src));
      const engine = new RenderCoreCanvasEngine(countingCore, makeCanvas());
      const wholeSceneFrames: boolean[] = [];
      const probe: EngineSystem = {
        name: 'whole-scene-probe',
        init() {},
        destroy() {},
        update(dirty) {
          wholeSceneFrames.push(dirty?.nodes.has('__all__') ?? false);
        },
      };
      engine.systems.register(probe);
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(5);
      wholeSceneFrames.length = 0;
      const rendersBefore = renders;

      // The core invalidates the asset's own users; nothing in the scene, its
      // geometry or its derived state changed when the bytes arrived.
      engine.registerAsset(src, new Uint8Array([7, 7, 7]));
      flushFrames(2);

      expect(renders).toBeGreaterThan(rendersBefore);
      expect(wholeSceneFrames).not.toContain(true);

      engine.destroy();
    });

    /**
     * A core that ALSO implements the off-thread-decode RGBA channel. Records
     * encoded `registerAsset` pushes AND raw-RGBA `registerAssetRgba` pushes
     * separately so a test can assert which channel an asset took.
     */
    function rgbaRecordingCore(): {
      core: RenderCoreHost;
      encoded: { id: number; len: number }[];
      rgba: { id: number; len: number; w: number; h: number }[];
      deltas: ArrayBuffer[];
    } {
      const encoded: { id: number; len: number }[] = [];
      const rgba: { id: number; len: number; w: number; h: number }[] = [];
      const deltas: ArrayBuffer[] = [];
      const core: RenderCoreHost = {
        applyDeltas: (buffer) => {
          deltas.push(buffer);
          return 0;
        },
        setViewport: () => {},
        setChrome: () => {},
        setBackground: () => {},
        setModifier: () => {},
        setModifierBox: () => {},
        setModifierCorner: () => {},
        registerFont: () => {},
        registerAnimationClip: () => {},
        registerAsset: (id, bytes) => encoded.push({ id, len: bytes.length }),
        registerAssetRgba: (id, px, w, h) =>
          rgba.push({ id, len: px.length, w, h }),
        cleanModifiers: () => {},
        render: () => 0,
        isContextLost: () => false,
        layoutSnapshot: () => null,
        samplePixel: () => null,
        teardown: () => {},
      };
      return { core, encoded, rgba, deltas };
    }

    /** Stub `createImageBitmap` + `OffscreenCanvas` to decode to a `w×h` bitmap. */
    function stubOffThreadDecode(w: number, h: number): void {
      vi.stubGlobal(
        'createImageBitmap',
        vi.fn().mockResolvedValue({ width: w, height: h, close: () => {} }),
      );
      const data = new Uint8ClampedArray(w * h * 4).fill(200);
      class FakeOffscreenCanvas {
        constructor(
          public width: number,
          public height: number,
        ) {}
        getContext() {
          return {
            drawImage: () => {},
            getImageData: () => ({ data, width: w, height: h }),
          };
        }
      }
      vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    }

    it('decodes OFF-THREAD and pushes RAW RGBA (no encoded push) when the core supports it', async () => {
      // The web fast path: the encoded bytes are decoded off the render thread
      // (createImageBitmap) and handed to render-core as raw RGBA — so the core
      // NEVER runs its on-render-thread `from_encoded` decode (decodeUs ≈ 0).
      stubOffThreadDecode(3, 2);
      const src = 'img-rgba';
      const { core, encoded, rgba, deltas } = rgbaRecordingCore();
      const sp = makeStateProvider(imageGraph(src));
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.registerAsset(src, new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(1);

      // The off-thread decode is async — let the microtask chain settle.
      await vi.waitFor(() => expect(rgba.length).toBeGreaterThanOrEqual(1));

      // Pushed as RGBA, w·h·4 bytes, with the decoded dims — NOT the encoded channel.
      const pushed = rgba.find((a) => a.w === 3 && a.h === 2);
      expect(pushed).toBeDefined();
      expect(pushed!.len).toBe(3 * 2 * 4);
      expect(encoded.length).toBe(0); // the C.5 render-thread decode is bypassed
      const pool = decodeDeltas(deltas);
      const imageShape = pool
        .sortedIds()
        .map((id) => pool.get(id))
        .find((shape) => shape?.kind === 'image');
      expect(imageShape?.image).not.toBeNull();
      expect(pushed!.id).toBe(imageShape!.image!.assetId);

      engine.destroy();
    });

    it('falls back to the ENCODED push when off-thread decode fails', async () => {
      // A malformed/unsupported image: createImageBitmap rejects → the engine
      // falls back to the encoded push so render-core still gets a chance to paint.
      vi.stubGlobal(
        'createImageBitmap',
        vi.fn().mockRejectedValue(new Error('bad')),
      );
      class FakeOffscreenCanvas {
        getContext() {
          return {
            drawImage: () => {},
            getImageData: () => ({ data: new Uint8ClampedArray(4) }),
          };
        }
      }
      vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);

      const src = 'img-bad';
      const { core, encoded, rgba } = rgbaRecordingCore();
      const sp = makeStateProvider(imageGraph(src));
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.registerAsset(src, new Uint8Array([1, 2, 3, 4, 5]));
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(1);

      await vi.waitFor(() => expect(encoded.length).toBeGreaterThanOrEqual(1));
      expect(encoded.some((a) => a.len === 5)).toBe(true);
      expect(rgba.length).toBe(0); // decode failed → no RGBA push

      engine.destroy();
    });

    it('reapplyAfterRestore re-pushes ALL fonts AND assets (empty pools after reinit_gl)', () => {
      const src = 'img-restore';
      const { core, assets } = pushRecordingCore();
      const registerAssetSpy = vi.spyOn(core, 'registerAsset');
      const sp = makeStateProvider(imageGraph(src));
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.registerAsset(src, new Uint8Array([7, 7]));
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(1);

      const assetPushesBefore = assets.length;
      registerAssetSpy.mockClear();

      // The GL context was lost + restored — the fresh RenderState has empty
      // font/asset pools, so the re-push must fire synchronously here.
      engine.reapplyAfterRestore();

      expect(registerAssetSpy.mock.calls.length).toBeGreaterThan(0);
      // The re-push covers the loaded asset (the [7,7] bytes).
      expect(assets.length).toBeGreaterThan(assetPushesBefore);
      expect(assets.some((a) => a.len === 2)).toBe(true);

      engine.destroy();
    });
  });

  describe('frame-metrics sink (dev-tools profiler feed)', () => {
    /** A zero-valued snapshot with the one field a test wants set, for assertions. */
    function snapshotWith(
      over: Partial<FrameMetricsSnapshot>,
    ): FrameMetricsSnapshot {
      const zero = {
        frameType: 0,
        tilesPainted: 0,
        tilesPendingRemaining: 0,
        cacheHits: 0,
        cacheMisses: 0,
        tilesRerastered: 0,
        evictions: 0,
        saveLayers: 0,
        effectRebakes: 0,
        instanceRebakes: 0,
        paintWalkNodes: 0,
        reindexActive: 0,
        imageDecodes: 0,
        deltaApplyUs: 0,
        vramResourceCount: 0,
        vramResourceBytes: 0,
        vramPurgeableBytes: 0,
        vramTileEst: 0,
        vramInstanceEst: 0,
        vramImageEst: 0,
        vramTextAtlasResidual: 0,
        reindexUs: 0,
        decodeUs: 0,
        instanceSnapshotUs: 0,
        textLayoutUs: 0,
        overrideTextUs: 0,
        tilePaintUs: 0,
        blitVisibleUs: 0,
        blitChromeUs: 0,
        flushSubmitUs: 0,
        assetUpgradeUs: 0,
        housekeepingUs: 0,
        evictionUs: 0,
        stalenessUs: 0,
        totalFrameUs: 0,
        unattributedFrameUs: 0,
        programLiveVisible: 0,
        programCompiles: 0,
        programEffectBakes: 0,
        programEffectDensityReductions: 0,
        programPointerLiveVisible: 0,
        imageUploads: 0,
        blankVisibleTiles: 0,
        blitStretchMilli: 1000,
        snapshotVariantCount: 0,
        effectNodeCount: 0,
        tilesBlitted: 0,
        staleTilesBlitted: 0,
        ghostsPruned: 0,
        bakeScaleMilli: 0,
        liveScaleMilli: 0,
        staleContentTiles: 0,
        visibleCachedTiles: 0,
        phantomPixels: 0,
        phantomChecked: 0,
        phantomUs: 0,
        textNodesScanned: 0,
        textNodesLaidOut: 0,
        retainedTiles: 0,
        paint: {
          rect: 0,
          frame: 0,
          ellipse: 0,
          line: 0,
          arrow: 0,
          path: 0,
          slice: 0,
          section: 0,
          image: 0,
          instance: 0,
          text: 0,
          solidFills: 0,
          gradientFills: 0,
          strokes: 0,
          glyphRuns: 0,
          imageDraws: 0,
          clips: 0,
          dropShadows: 0,
          innerShadows: 0,
          blurLayers: 0,
        },
      } satisfies FrameMetricsSnapshot;
      return { ...zero, ...over };
    }

    /** A recording core whose `readFrameMetrics` returns a per-frame counter. */
    function metricsCore(): { core: RenderCoreHost; reads: { n: number } } {
      const reads = { n: 0 };
      const core: RenderCoreHost = {
        applyDeltas: () => 0,
        setViewport: () => {},
        setChrome: () => {},
        setBackground: () => {},
        setModifier: () => {},
        setModifierBox: () => {},
        setModifierCorner: () => {},
        registerFont: () => {},
        registerAnimationClip: () => {},
        registerAsset: () => {},
        cleanModifiers: () => {},
        render: () => 0,
        isContextLost: () => false,
        readFrameMetrics: () => snapshotWith({ tilePaintUs: ++reads.n }),
        layoutSnapshot: () => null,
        samplePixel: () => null,
        teardown: () => {},
      };
      return { core, reads };
    }

    it.each([false, true])(
      'only enables interaction counts from a development metrics sink (DEV=%s)',
      (development) => {
        vi.stubEnv('DEV', development);
        const { core } = metricsCore();
        const engine = new RenderCoreCanvasEngine(core, makeCanvas());
        try {
          engine.setFrameMetricsSink(() => {});
          expect(isInteractionCostRecording()).toBe(development);
          engine.setFrameMetricsSink(null);
          expect(isInteractionCostRecording()).toBe(false);
        } finally {
          engine.setFrameMetricsSink(null);
          engine.destroy();
          vi.unstubAllEnvs();
        }
      },
    );

    it.each([false, true])(
      'owns DEV work timing through sink replacement and teardown (DEV=%s)',
      (development) => {
        vi.stubEnv('DEV', development);
        const { core } = metricsCore();
        const graph = seedGraph();
        const sp = makeStateProvider(graph);
        const engine = new RenderCoreCanvasEngine(core, makeCanvas());
        engine.init(document.createElement('div'), sp.provider, makePresence());
        const samples: FrameMetricsSample[] = [];
        try {
          engine.setFrameMetricsSink((sample) => samples.push(sample));
          measureDevWork('test.first', () => 42);
          engine.markDirty();
          flushFrames(1);
          expect(
            samples.some((sample) =>
              sample.workTiming?.spans.some(
                (span) => span.stage === 'test.first',
              ),
            ),
          ).toBe(development);
          const late = startDevWorkTiming('test.old-session');
          engine.setFrameMetricsSink(null);
          engine.setFrameMetricsSink((sample) => samples.push(sample));
          late();
          engine.markDirty();
          flushFrames(1);
          expect(
            samples.some((sample) =>
              sample.workTiming?.spans.some(
                (span) => span.stage === 'test.old-session',
              ),
            ),
          ).toBe(false);
          engine.destroy();
          const now = vi.spyOn(performance, 'now');
          measureDevWork('test.after-destroy', () => 0);
          expect(now).not.toHaveBeenCalled();
          now.mockRestore();
        } finally {
          engine.destroy();
          vi.unstubAllEnvs();
        }
      },
    );

    it('emits one sample per rendered frame to a registered sink', () => {
      const { core } = metricsCore();
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());

      const samples: FrameMetricsSample[] = [];
      engine.setFrameMetricsSink((s) => samples.push(s));

      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 1 });
      engine.markDirty();
      flushFrames(1);

      expect(samples.length).toBeGreaterThan(0);
      expect(samples[0]!.snapshot.tilePaintUs).toBeGreaterThan(0);
      expect(typeof samples[0]!.timestampMs).toBe('number');
      // First sample after (re)register has a 0 delta baseline.
      expect(samples[0]!.deltaMs).toBe(0);

      engine.destroy();
    });

    it('carries the geometry fixpoint counters, and reports nothing written on a settled scene', () => {
      // The decisive reading behind the profiler work: a scene nobody is
      // touching must not keep producing geometry patches. Each patch is a
      // write, each write bumps the graph version, and the next poll reads that
      // version as a change — so a non-zero count here is a loop, not a frame.
      const { core } = metricsCore();
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.systems.register(new SceneGeometrySystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());

      const samples: FrameMetricsSample[] = [];
      engine.setFrameMetricsSink((s) => samples.push(s));

      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 1 });
      engine.markDirty();
      flushFrames(3);
      const settledFrom = samples.length;
      expect(settledFrom).toBeGreaterThan(0);

      // Wake the loop with no scene edit at all — the whole-scene invalidation
      // a payload-free signal produces. The fixpoint re-derives everything and
      // must still find nothing to write.
      engine.markDirty();
      flushFrames(2);

      const settled = samples.slice(settledFrom);
      expect(settled.length).toBeGreaterThan(0);
      for (const sample of settled) {
        expect(sample.tsCounters.geometryPatches).toBe(0);
        expect(sample.tsCounters.geometryNonConvergence).toBe(0);
      }

      engine.destroy();
    });

    it('times the WHOLE ts frame — the pre-push phases and every system by name', () => {
      // The defect this closes: `totalMs` used to cover the push sequence only,
      // so the dirty poll, the systems pass and the geometry fixpoint landed in
      // a remainder the overlay attributed to the browser.
      const { core } = metricsCore();
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.systems.register(new SceneGeometrySystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());

      const samples: FrameMetricsSample[] = [];
      engine.setFrameMetricsSink((s) => samples.push(s));

      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 1 });
      engine.markDirty();
      flushFrames(1);

      const ts = samples[0]!.tsEngine;
      // Every system that ran is named — the list comes from the registry, so a
      // system added tomorrow appears without anyone editing a type.
      expect(ts.systems.map((s) => s.name)).toEqual([
        'spatialIndex',
        'sceneGeometry',
      ]);
      // The phase covers the whole pass; the per-system brackets sum to a
      // little less, because the loop and the clock reads belong to the frame
      // and to no system.
      expect(ts.systems.reduce((sum, s) => sum + s.ms, 0)).toBeLessThanOrEqual(
        ts.systemsMs + 1e-6,
      );
      // `totalMs` spans the frame: the four pre-push phases plus the push
      // sequence, and nothing else.
      expect(ts.totalMs).toBeCloseTo(
        ts.graphBindMs +
          ts.pollMs +
          ts.flushMs +
          ts.systemsMs +
          ts.serializeMs +
          ts.viewportMs +
          ts.chromeMs +
          ts.presenceMs +
          ts.backgroundMs,
        10,
      );
      // The fixpoint's stages are a SPLIT of its entry in `systems`, never an
      // addition to it.
      const geometryMs = ts.systems.find((s) => s.name === 'sceneGeometry')!.ms;
      const stagesMs = ts.geometryStages.reduce((sum, s) => sum + s.ms, 0);
      expect(ts.geometryStages.length).toBeGreaterThan(0);
      expect(stagesMs).toBeLessThanOrEqual(geometryMs + 1e-6);

      engine.destroy();
    });

    it('takes no clock reading for the ts frame when no sink is registered', () => {
      const { core } = metricsCore();
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.systems.register(new SceneGeometrySystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());

      const nowSpy = vi.spyOn(performance, 'now');
      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 3 });
      engine.markDirty();
      flushFrames(1);
      const callsWithoutSink = nowSpy.mock.calls.length;

      engine.setFrameMetricsSink(() => {});
      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 4 });
      engine.markDirty();
      flushFrames(1);
      const callsWithSink = nowSpy.mock.calls.length - callsWithoutSink;
      nowSpy.mockRestore();

      // Not "zero readings" — the drive pass stamps one `now` for `core.render`
      // either way. The claim is that profiling is what adds the rest.
      expect(callsWithSink).toBeGreaterThan(callsWithoutSink);

      engine.destroy();
    });

    it('a frame after the loop slept reports deltaMs 0 — an idle pause is not a stall', () => {
      // Render-on-demand: the loop sleeps when drained. Without a baseline
      // reset at the sleep point, the FIRST frame after wake reported
      // deltaMs = the whole idle gap — a phantom "multi-second stall" on the
      // HUD / bench aggregates (totalFrameUs single-digit ms, deltaMs ≈ the
      // pause length). The wake frame must report 0, like the (re)register path.
      const { core } = metricsCore();
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());

      const samples: FrameMetricsSample[] = [];
      engine.setFrameMetricsSink((s) => samples.push(s));

      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 1 });
      engine.markDirty();
      flushFrames(3); // render + drain → the loop goes to sleep
      const before = samples.length;
      expect(before).toBeGreaterThan(0);

      // Simulate a long idle pause: performance.now jumps far ahead.
      const nowSpy = vi.spyOn(performance, 'now').mockReturnValue(1e9);
      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 2 });
      engine.markDirty();
      flushFrames(1);
      nowSpy.mockRestore();

      expect(samples.length).toBeGreaterThan(before);
      expect(samples[before]!.deltaMs).toBe(0);

      engine.destroy();
    });

    it('is zero-cost when no sink is registered (never reads metrics)', () => {
      const { core } = metricsCore();
      const readSpy = vi.spyOn(core, 'readFrameMetrics');
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());

      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 2 });
      engine.markDirty();
      flushFrames(1);

      expect(readSpy).not.toHaveBeenCalled();

      engine.destroy();
    });

    it('clearing the sink (null) stops emission', () => {
      const { core } = metricsCore();
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());

      const samples: FrameMetricsSample[] = [];
      engine.setFrameMetricsSink((s) => samples.push(s));
      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 3 });
      engine.markDirty();
      flushFrames(1);
      const after = samples.length;
      expect(after).toBeGreaterThan(0);

      engine.setFrameMetricsSink(null);
      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 4 });
      engine.markDirty();
      flushFrames(1);

      expect(samples.length).toBe(after);

      engine.destroy();
    });

    it('degrades gracefully when the core lacks readFrameMetrics (no throw)', () => {
      const { core } = recordingCore();
      delete (core as { readFrameMetrics?: unknown }).readFrameMetrics;
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());

      const samples: FrameMetricsSample[] = [];
      engine.setFrameMetricsSink((s) => samples.push(s));
      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 5 });
      engine.markDirty();
      expect(() => flushFrames(1)).not.toThrow();
      expect(samples.length).toBe(0);

      engine.destroy();
    });

    describe('wake attribution — WHY this frame ran', () => {
      /**
       * A state provider whose token store is present and subscribable, so
       * the fourth wake subscription actually has something to subscribe to
       * (`makeStateProvider` omits it). `fireVariables` fires it.
       */
      function withVariableStore(provider: CanvasStateProvider): {
        fireVariables: () => void;
      } {
        const subs = new Set<() => void>();
        (
          provider as unknown as { getTokenStore: () => unknown }
        ).getTokenStore = () => ({
          getVersion: () => 0,
          subscribe: (cb: () => void) => {
            subs.add(cb);
            return () => subs.delete(cb);
          },
        });
        return {
          fireVariables: () => {
            for (const cb of [...subs]) cb();
          },
        };
      }

      /** One awake engine with a registered sink, settled and ready to observe. */
      function settledEngine(): {
        engine: RenderCoreCanvasEngine;
        graph: SceneGraph;
        samples: FrameMetricsSample[];
        sp: ReturnType<typeof makeStateProvider>;
        presence: PresenceProvider;
        fireVariables: () => void;
        /** Run `trigger`, tick once, and return the wake counts of THAT tick. */
        drive: (trigger: () => void) => FrameMetricsSample['wake'];
      } {
        const { core } = metricsCore();
        const graph = seedGraph();
        const sp = makeStateProvider(graph);
        const { fireVariables } = withVariableStore(sp.provider);
        const presence = makePresence();
        const engine = new RenderCoreCanvasEngine(core, makeCanvas());
        engine.systems.register(new SpatialIndexSystem());
        engine.systems.register(new SceneGeometrySystem());
        engine.init(document.createElement('div'), sp.provider, presence);
        flushFrames(4); // drain the init frames — the loop goes back to sleep

        const samples: FrameMetricsSample[] = [];
        engine.setFrameMetricsSink((s) => samples.push(s));

        const drive = (trigger: () => void): FrameMetricsSample['wake'] => {
          const before = samples.length;
          trigger();
          flushFrames(1);
          expect(
            samples.length,
            'the trigger must have produced a tick to attribute',
          ).toBeGreaterThan(before);
          return samples[before]!.wake;
        };

        return { engine, graph, samples, sp, presence, fireVariables, drive };
      }

      it('names the subscription behind each pushed signal', () => {
        // Four wake sources subscribe in `wireInputAndWakeSources` and they
        // behave nothing alike — a presence gesture fires per pointer move, a
        // variable edit is rare. One shared `wake()` made every frame say only
        // "something changed"; each now says which.
        const { engine, sp, presence, fireVariables, drive } = settledEngine();

        expect(drive(() => sp.fire()).signalled.state).toBe(1);
        expect(
          drive(() => presence.setLocalPresence(null)).signalled.presence,
        ).toBe(1);
        expect(
          drive(() =>
            presence.setLocalKey(CANVAS_BACKGROUND_GESTURE_SLOT, {
              color: '#ff0000',
              pattern: 'plain',
            }),
          ).signalled['canvas-background'],
        ).toBe(1);
        expect(drive(() => fireVariables()).signalled.variables).toBe(1);

        engine.destroy();
      });

      it('attributes the init and surface-resize signals to their own call sites', () => {
        // These two never reach `markDirty`, so they would otherwise be
        // invisible: init arms the very first frame, and a resize signals
        // WITHOUT arming (it drives its own frame, then re-arms).
        const { core } = metricsCore();
        const sp = makeStateProvider(seedGraph());
        const engine = new RenderCoreCanvasEngine(core, makeCanvas());
        engine.systems.register(new SpatialIndexSystem());

        const samples: FrameMetricsSample[] = [];
        engine.setFrameMetricsSink((s) => samples.push(s));

        const container = document.createElement('div');
        let containerWidth = 800;
        Object.defineProperty(container, 'clientWidth', {
          get: () => containerWidth,
        });
        Object.defineProperty(container, 'clientHeight', { value: 600 });
        engine.init(container, sp.provider, makePresence());
        flushFrames(1);

        expect(samples.length).toBeGreaterThan(0);
        expect(samples[0]!.wake.signalled.init).toBe(1);
        expect(samples[0]!.wake.markAll.init).toBe(1);

        const before = samples.length;
        containerWidth = 400;
        resizeObserverCallback?.([], {} as ResizeObserver);

        // The resize drives a frame synchronously, so its sample is emitted
        // before any further tick.
        expect(samples.length).toBeGreaterThan(before);
        const resize = samples[before]!.wake;
        expect(resize.signalled['surface-resize']).toBe(1);
        // It signalled without arming — the arming happens after the immediate
        // drive, so nothing is credited with WAKING the loop on this tick.
        expect(resize.woke['surface-resize']).toBeUndefined();

        engine.destroy();
      });

      it('reports the whole-scene resync callers apart from one another', () => {
        // R10: the `markAll` callers are not equivalent. A context restore has
        // nothing narrower to ask for; the LocalScene overlay change already
        // carries the ids it touched. Merging them into one number would claim
        // four equivalent problems where there is at most one.
        const { engine, drive } = settledEngine();

        const overlay = drive(() => engine.markDirty('local-scene'));
        expect(overlay.markAll['local-scene']).toBe(1);
        expect(overlay.signalled['local-scene']).toBe(1);
        expect(overlay.markAll['context-restore']).toBeUndefined();
        expect(overlay.markAll['fonts']).toBeUndefined();

        const restore = drive(() => engine.reapplyAfterRestore());
        expect(restore.markAll['context-restore']).toBe(1);
        expect(restore.markAll['local-scene']).toBeUndefined();

        const fonts = drive(() => engine.markDirty('fonts'));
        expect(fonts.markAll['fonts']).toBe(1);
        expect(fonts.markAllTotal).toBe(1);

        engine.destroy();
      });

      it('files a caller that named no source under `unattributed`', () => {
        // Not a category — a missing literal. A non-zero count here in a real
        // recording means some call site still owes one.
        const { engine, drive } = settledEngine();
        const wake = drive(() => engine.markDirty());
        expect(wake.markAll.unattributed).toBe(1);
        expect(wake.signalled.unattributed).toBe(1);
        engine.destroy();
      });

      it('separates the signal that WOKE the loop from the ones that kept it awake', () => {
        // Counting both as "wakes" over-reports: a source that signals an
        // already-running loop did not wake the canvas, and the fix for the two
        // cases is not the same one.
        const { engine, samples, drive } = settledEngine();

        const first = drive(() => {
          engine.markDirty('local-scene');
          engine.markDirty('local-scene'); // the loop is already armed now
          engine.markDirty('local-scene');
        });
        expect(first.signalled['local-scene']).toBe(3);
        expect(first.woke['local-scene']).toBe(1);
        expect(first.signalledTotal).toBe(3);
        expect(first.wokeTotal).toBe(1);

        expect(samples.length).toBeGreaterThan(0);
        engine.destroy();
      });

      it('starts the count at the moment the sink is registered', () => {
        // Counting runs whether or not anyone is watching (an increment costs
        // nothing), so without a reset the first sample after the overlay opens
        // would report the whole session's wakes as one frame's.
        const { core } = metricsCore();
        const sp = makeStateProvider(seedGraph());
        const engine = new RenderCoreCanvasEngine(core, makeCanvas());
        engine.systems.register(new SpatialIndexSystem());
        engine.init(document.createElement('div'), sp.provider, makePresence());
        flushFrames(4);

        engine.markDirty('local-scene');
        engine.markDirty('local-scene');

        const samples: FrameMetricsSample[] = [];
        engine.setFrameMetricsSink((s) => samples.push(s));
        flushFrames(1);

        expect(samples.length).toBeGreaterThan(0);
        expect(samples[0]!.wake.signalledTotal).toBe(0);
        expect(samples[0]!.wake.markAllTotal).toBe(0);

        engine.destroy();
      });

      it('a static scene stops ticking — and a tick that happens anyway names its source', () => {
        // The verification the plan asks for: on a scene nobody is touching,
        // either the loop sleeps (no further samples at all) or some source is
        // firing every frame. Both outcomes are readable from here — the
        // failure message lists what each surviving tick was signalled by.
        const { engine, graph, samples } = settledEngine();

        // Settle: one real edit, driven to quiescence.
        graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 7 });
        engine.markDirty('state');
        flushFrames(6);

        const idleFrom = samples.length;
        expect(idleFrom).toBeGreaterThan(0);

        // Ten idle ticks' worth of animation frames, with nothing touched.
        flushFrames(10);

        const describeWake = (sample: FrameMetricsSample): string => {
          const entries = Object.entries(sample.wake.signalled);
          return entries.length === 0
            ? 'ticked with no signal at all'
            : entries.map(([source, n]) => `${source}×${n}`).join(', ');
        };
        expect(
          samples.slice(idleFrom).map(describeWake),
          'a static scene must let the loop sleep',
        ).toEqual([]);

        engine.destroy();
      });
    });
  });

  describe('getExportChannel (raster-export channel wiring, X2 → Phase-7 export E)', () => {
    /**
     * A recording core that ALSO exposes the raster-export wasm exports
     * (`_export_node` / `_export_step` / `_export_take` / `HEAPU8`). It models
     * render-core's one-job-at-a-time export: the start records the call, the
     * step reports Partial until `stepsToFull` are spent, and the take yields the
     * payload (the same job convention as `ExportChannel.test.ts`).
     */
    function exportRecordingCore(
      payload: number[],
      stepsToFull = 1,
    ): {
      core: RenderCoreHost;
      calls: { id: number; scale: number; format: number; quality: number }[];
      counts: { steps: number; renders: number };
      deltas: ArrayBuffer[];
      exportLifecycle: {
        beginIds: number[];
        cancelledIds: number[];
        takenIds: number[];
        resetGeneration(): void;
      };
    } {
      const PTR = 64;
      const heap = new Uint8Array(512);
      heap.set(payload, PTR);
      const calls: {
        id: number;
        scale: number;
        format: number;
        quality: number;
      }[] = [];
      const counts = { steps: 0, renders: 0 };
      const deltas: ArrayBuffer[] = [];
      const beginIds: number[] = [];
      const cancelledIds: number[] = [];
      const takenIds: number[] = [];
      let remaining = 0;
      let takeLen = 0;
      let nextRequestId = 0;
      const statuses = new Map<number, number>();
      const rasterExport: RenderCoreExportExports = {
        _export_node: (id, scale, format, quality) => {
          calls.push({ id, scale, format, quality });
          remaining = stepsToFull;
          const requestId = nextRequestId++;
          beginIds.push(requestId);
          statuses.set(requestId, 1);
          return requestId;
        },
        _export_region: () => {
          remaining = stepsToFull;
          const requestId = nextRequestId++;
          statuses.set(requestId, 1);
          return requestId;
        },
        _export_step: () => {
          counts.steps += 1;
          if (remaining <= 0) return 0;
          remaining -= 1;
          if (remaining === 0) {
            for (const id of statuses.keys()) statuses.set(id, 3);
          }
          return remaining > 0 ? 1 : 0;
        },
        _export_status: (id) => statuses.get(id) ?? 0,
        _export_cancel: (id) => {
          cancelledIds.push(id);
          statuses.set(id, 5);
        },
        _export_take: (id) => {
          takenIds.push(id);
          takeLen = remaining === 0 ? payload.length : 0;
          remaining = -1;
          statuses.delete(id);
          return PTR;
        },
        _export_take_len: () => takeLen,
        _export_take_geometry: () => 0,
        _export_node_pdf: () => PTR,
        _export_node_pdf_status: () => 3,
        _export_node_pdf_begin: () => 0x80000000,
        _export_node_pdf_job_status: () => 3,
        _export_node_pdf_take: () => PTR,
        _export_node_pdf_cancel: () => {},
        _export_node_pdf_len: () => payload.length,
        _export_node_pdf_report: () => 0,
        _export_node_pdf_report_len: () => 0,
        HEAPU8: heap,
      };
      const core: RenderCoreHost = {
        applyDeltas: (buffer) => {
          deltas.push(buffer);
          return 0;
        },
        setViewport: () => {},
        setChrome: () => {},
        setBackground: () => {},
        setModifier: () => {},
        setModifierBox: () => {},
        setModifierCorner: () => {},
        registerFont: () => {},
        registerAnimationClip: () => {},
        registerAsset: () => {},
        cleanModifiers: () => {},
        render: () => {
          counts.renders += 1;
          return 0;
        },
        isContextLost: () => false,
        layoutSnapshot: () => null,
        samplePixel: () => null,
        teardown: () => {},
        rasterExport,
      };
      return {
        core,
        calls,
        counts,
        deltas,
        exportLifecycle: {
          beginIds,
          cancelledIds,
          takenIds,
          resetGeneration() {
            remaining = 0;
            takeLen = 0;
            nextRequestId = 0;
            statuses.clear();
          },
        },
      };
    }

    const FAKE_PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3];

    function initExportEngine(core: RenderCoreHost): {
      engine: RenderCoreCanvasEngine;
      graph: SceneGraph;
    } {
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(1); // BULK → nodes are interned, so internedId resolves below
      return { engine, graph };
    }

    it.each(['node', 'region', 'pdf'] as const)(
      'waits for referenced image bytes before accepting a %s export snapshot',
      async (kind) => {
        let release!: (bytes: Uint8Array | null) => void;
        const bytes = new Promise<Uint8Array | null>((resolve) => {
          release = resolve;
        });
        const graph = createStandaloneSceneGraph();
        const image = createNode('image', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
          image: { src: 'document-image', fit: 'fill' },
        });
        graph.addNode(image, null);
        const { core } = exportRecordingCore(FAKE_PNG);
        core.rasterExport = undefined;
        let registered = false;
        const snapshots: boolean[] = [];
        core.registerAsset = () => {
          registered = true;
        };
        core.exportTransport = {
          submit: () => {
            snapshots.push(registered);
            return {
              id: 1,
              result: Promise.resolve({
                kind: 'completed',
                bytes: new Uint8Array(FAKE_PNG),
              }),
              cancel() {},
            };
          },
          dispose() {},
        };
        const state = makeStateProvider(graph);
        const engine = new RenderCoreCanvasEngine(core, makeCanvas(), {
          resolveAssetBytes: () => bytes,
        });
        engine.systems.register(new SpatialIndexSystem());
        engine.init(
          document.createElement('div'),
          state.provider,
          makePresence(),
        );
        flushFrames(1);
        const channel = engine.getExportChannel()!;
        const pending =
          kind === 'region'
            ? channel.exportRegion({
                viewport: { x: 0, y: 0, scale: 1 },
                width: 100,
                height: 100,
                dpr: 1,
                background: 0,
              })
            : channel.exportNode(image.id, {
                format: kind === 'pdf' ? 'pdf' : 'png',
                scale: 1,
              });
        await Promise.resolve();
        expect(snapshots).toEqual([]);
        release(new Uint8Array([1, 2, 3]));
        expect((await pending).ok).toBe(true);
        expect(snapshots).toEqual([true]);
        engine.destroy();
      },
    );

    function imageExportFixture(
      resolve: () => Promise<Uint8Array | null>,
      deferred = false,
    ) {
      const graph = createStandaloneSceneGraph();
      if (deferred)
        graph.batchUpdate(() => {
          for (let index = 0; index < 2501; index++)
            graph.addNode(
              createNode('rect', {
                transform: {
                  x: 50_000 + index * 120,
                  y: 0,
                  width: 100,
                  height: 100,
                  rotation: 0,
                },
              }),
              null,
            );
        });
      const image = createNode('image', {
        transform: {
          x: deferred ? 100_000 : 0,
          y: 0,
          width: 100,
          height: 100,
          rotation: 0,
        },
        image: { src: 'required-image', fit: 'fill' },
      });
      graph.addNode(image, null);
      const { core, deltas } = exportRecordingCore(FAKE_PNG);
      core.rasterExport = undefined;
      const snapshots: ExportRequest[] = [];
      core.exportTransport = {
        submit: (request) => {
          snapshots.push(request);
          return {
            id: 1,
            result: Promise.resolve({
              kind: 'completed',
              bytes: new Uint8Array(FAKE_PNG),
            }),
            cancel() {},
          };
        },
        dispose() {},
      };
      const state = makeStateProvider(graph);
      const canvas = makeCanvas();
      if (deferred)
        canvas.getBoundingClientRect = () => ({
          x: 0,
          y: 0,
          width: 800,
          height: 600,
          top: 0,
          left: 0,
          bottom: 600,
          right: 800,
          toJSON() {},
        });
      const engine = new RenderCoreCanvasEngine(core, canvas, {
        resolveAssetBytes: resolve,
      });
      engine.systems.register(new SpatialIndexSystem());
      engine.init(
        document.createElement('div'),
        state.provider,
        makePresence(),
      );
      return { engine, state, graph, image, snapshots, core, deltas };
    }

    it('runs the systems over a landing before an export puts it on the wire', () => {
      const { core } = exportRecordingCore(FAKE_PNG);
      const events: string[] = [];
      const applyDeltas = core.applyDeltas;
      core.applyDeltas = (buffer) => {
        events.push('delta');
        return applyDeltas(buffer);
      };
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      const root = createNode('frame', {
        transform: { x: 600, y: 0, width: 100, height: 100, rotation: 0 },
      });
      const observe: EngineSystem = {
        name: 'observe-landing',
        init() {},
        destroy() {},
        update(dirty?: DirtyFlags) {
          if (dirty?.nodes.has(root.id)) events.push('systems');
        },
      };
      engine.systems.register(observe);
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(1);
      const scope = engine.landings.beginLanding({ pageId: 'p1' });
      scope.claim([root.id]);
      graph.addNode(root, null);
      for (let i = 0; i < 3; i += 1)
        graph.addNode(
          createNode('rect', {
            transform: { x: i, y: 0, width: 4, height: 4, rotation: 0 },
          }),
          root.id,
        );
      sp.fire();
      flushFrames(1);
      expect(engine.landings.isStaged(root.id)).toBe(true);
      events.length = 0;
      scope.end();

      engine
        .getExportChannel()!
        .exportNode(root.id, { format: 'png', scale: 1 });

      expect(engine.landings.isStaged(root.id)).toBe(false);
      expect(events.indexOf('systems')).toBeGreaterThanOrEqual(0);
      expect(events.indexOf('systems')).toBeLessThan(events.indexOf('delta'));
      engine.destroy();
    });

    it('keeps a held landing off the canvas through an export', async () => {
      const { core } = exportRecordingCore(FAKE_PNG);
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(1);
      const scope = engine.landings.beginLanding({
        pageId: 'p1',
        holdReveal: true,
      });
      const root = createNode('frame', {
        transform: { x: 600, y: 0, width: 100, height: 100, rotation: 0 },
      });
      scope.claim([root.id]);
      graph.addNode(root, null);
      for (let i = 0; i < 3; i += 1)
        graph.addNode(
          createNode('rect', {
            transform: { x: i, y: 0, width: 4, height: 4, rotation: 0 },
          }),
          root.id,
        );
      sp.fire();
      flushFrames(1);
      scope.end();
      let ready: boolean | null = null;
      scope.ready.then((value) => (ready = value));
      for (let i = 0; i < 20 && ready === null; i += 1) {
        flushFrames(1);
        await Promise.resolve();
      }
      expect(ready).toBe(true);

      void engine
        .getExportChannel()!
        .exportNode(graph.getRootIds()[0]!, { format: 'png', scale: 1 });

      // The writer reveals it with changes of its own; an export never does.
      expect(engine.landings.isStaged(root.id)).toBe(true);
      scope.release();
      for (let i = 0; i < 5; i += 1) flushFrames(1);
      expect(engine.landings.isStaged(root.id)).toBe(false);
      expect(await scope.settled).toBe('revealed');
      engine.destroy();
    });

    it('renders no frame per exported id while a landing is held', async () => {
      const { core, counts } = exportRecordingCore(FAKE_PNG);
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(1);
      const shown = [...graph.getRootIds()];
      const scope = engine.landings.beginLanding({
        pageId: 'p1',
        holdReveal: true,
      });
      const root = createNode('frame', {
        transform: { x: 600, y: 0, width: 100, height: 100, rotation: 0 },
      });
      scope.claim([root.id]);
      graph.addNode(root, null);
      sp.fire();
      flushFrames(1);
      scope.end();
      for (let i = 0; i < 5; i += 1) flushFrames(1);
      expect(engine.landings.isStaged(root.id)).toBe(true);
      const rendersFor = async (ids: string[]): Promise<number> => {
        const before = counts.renders;
        await engine
          .getExportChannel()!
          .exportSelection(ids, { format: 'png', scale: 1 });
        return counts.renders - before;
      };

      expect(shown.length).toBeGreaterThan(1);
      expect(await rendersFor(shown)).toBe(await rendersFor(shown.slice(0, 1)));
      engine.destroy();
    });

    it('answers a node a held landing keeps off the canvas as unavailable', async () => {
      const { core, calls } = exportRecordingCore(FAKE_PNG);
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(1);
      const scope = engine.landings.beginLanding({
        pageId: 'p1',
        holdReveal: true,
      });
      const root = createNode('frame', {
        transform: { x: 600, y: 0, width: 100, height: 100, rotation: 0 },
      });
      scope.claim([root.id]);
      graph.addNode(root, null);
      sp.fire();
      flushFrames(1);
      scope.end();
      for (let i = 0; i < 5; i += 1) flushFrames(1);

      let result: { ok: boolean } | null = null;
      engine
        .getExportChannel()!
        .exportNode(root.id, { format: 'png', scale: 1 })
        .then((value) => (result = value));
      for (let i = 0; i < 20; i += 1) {
        flushFrames(1);
        await Promise.resolve();
      }

      expect(result).toMatchObject({ ok: false });
      expect(calls).toHaveLength(0);
      engine.destroy();
    });

    it('leaves a landing that does not hold the exported node to the frame loop', async () => {
      const { core, counts } = exportRecordingCore(FAKE_PNG);
      core.rasterExport = undefined;
      let finish!: () => void;
      core.exportTransport = {
        submit: () => ({
          id: 1,
          result: new Promise((resolve) => {
            finish = () =>
              resolve({ kind: 'completed', bytes: new Uint8Array(FAKE_PNG) });
          }),
          cancel() {},
        }),
        dispose() {},
      };
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(1);
      const exported = graph.getRootIds()[0]!;
      const pending = engine
        .getExportChannel()!
        .exportNode(exported, { format: 'png', scale: 1 });
      for (let i = 0; i < 20 && finish === undefined; i += 1)
        await Promise.resolve();
      expect(finish).toBeDefined();
      // A landing its writer finishes while the export is in flight.
      const scope = engine.landings.beginLanding({ pageId: 'p1' });
      const root = createNode('frame', {
        transform: { x: 600, y: 0, width: 100, height: 100, rotation: 0 },
      });
      scope.claim([root.id]);
      graph.addNode(root, null);
      sp.fire();
      flushFrames(1);
      scope.end();
      expect(engine.landings.isStaged(root.id)).toBe(true);
      const renders = counts.renders;

      finish();
      expect(await pending).toMatchObject({ ok: true });

      expect(engine.landings.isStaged(root.id)).toBe(true);
      expect(counts.renders).toBe(renders);
      engine.destroy();
    });

    it('prepares a deferred image root before pinning its streamed scene and resources', async () => {
      let release!: (bytes: Uint8Array | null) => void;
      const bytes = new Promise<Uint8Array | null>((resolve) => {
        release = resolve;
      });
      const fixture = imageExportFixture(() => bytes, true);
      flushFrames(1);
      const initial = decodeDeltas(fixture.deltas);
      expect(
        initial.sortedIds().some((id) => initial.get(id)?.kind === 'image'),
      ).toBe(false);
      const pending = fixture.engine
        .getExportChannel()!
        .exportNode(fixture.image.id, { format: 'png', scale: 1 });
      const streamed = decodeDeltas(fixture.deltas);
      expect(
        streamed.sortedIds().some((id) => streamed.get(id)?.kind === 'image'),
      ).toBe(true);
      await Promise.resolve();
      expect(fixture.snapshots).toEqual([]);
      release(new Uint8Array([1, 2, 3]));
      expect((await pending).ok).toBe(true);
      expect(fixture.snapshots).toHaveLength(1);
      fixture.engine.destroy();
    }, 20_000);

    it('exports a valid shape without waiting for an unrelated unresolved image', async () => {
      const fixture = imageExportFixture(() => new Promise(() => {}));
      const rect = createNode('rect', {
        transform: { x: 200, y: 0, width: 100, height: 100, rotation: 0 },
      });
      fixture.graph.addNode(rect, null);
      flushFrames(1);
      const result = await fixture.engine
        .getExportChannel()!
        .exportNode(rect.id, {
          format: 'png',
          scale: 1,
          limits: { maxMs: 100 },
        });
      expect(result.ok).toBe(true);
      expect(fixture.snapshots).toHaveLength(1);
      fixture.engine.destroy();
    });

    it.each(['region', 'slice'] as const)(
      'exports a valid %s crop without waiting for a broken image far outside it',
      async (kind) => {
        const fixture = imageExportFixture(async () => null);
        fixture.graph.updateComponent(fixture.image.id, 'transform', {
          x: 100_000,
        });
        fixture.graph.addNode(
          createNode('rect', {
            transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
          }),
          null,
        );
        const slice = createNode('slice', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        });
        fixture.graph.addNode(slice, null);
        flushFrames(1);
        const channel = fixture.engine.getExportChannel()!;
        const result =
          kind === 'region'
            ? await channel.exportRegion({
                viewport: { x: 0, y: 0, scale: 1 },
                width: 100,
                height: 100,
                dpr: 1,
                background: 0,
                limits: { maxMs: 100 },
              })
            : await channel.exportNode(slice.id, {
                format: 'png',
                scale: 1,
                limits: { maxMs: 100 },
              });
        expect(result.ok).toBe(true);
        expect(fixture.snapshots).toHaveLength(1);
        fixture.engine.destroy();
      },
    );

    it.each(['overflow', 'effect'] as const)(
      'keeps image readiness when %s reaches a crop from outside a root box',
      async (kind) => {
        let release!: (bytes: Uint8Array | null) => void;
        const bytes = new Promise<Uint8Array | null>((resolve) => {
          release = resolve;
        });
        const fixture = imageExportFixture(() => bytes);
        if (kind === 'overflow') {
          const parent = createNode('frame', {
            transform: {
              x: 10_000,
              y: 0,
              width: 100,
              height: 100,
              rotation: 0,
            },
            children: { clipContent: false },
          });
          fixture.graph.addNode(parent, null);
          fixture.graph.moveNode(fixture.image.id, parent.id);
          fixture.graph.updateComponent(fixture.image.id, 'transform', {
            x: -10_000,
          });
        } else {
          fixture.graph.updateComponent(fixture.image.id, 'transform', {
            x: 200,
          });
          fixture.graph.replaceCollectionItems(fixture.image.id, 'effects', [
            {
              type: 'dropShadow',
              visible: true,
              color: { r: 0, g: 0, b: 0, a: 1 },
              offset: { x: 0, y: 0 },
              radius: 150,
              spread: 0,
            },
          ]);
        }
        if (kind === 'effect')
          expect(
            getNodeRotatedVisualBounds(fixture.graph, fixture.image.id).x,
          ).toBe(50);
        flushFrames(1);
        const pending = fixture.engine.getExportChannel()!.exportRegion({
          viewport: { x: 0, y: 0, scale: 1 },
          width: 100,
          height: 100,
          dpr: 1,
          background: 0,
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(fixture.snapshots).toEqual([]);
        release(new Uint8Array([1, 2, 3]));
        expect((await pending).ok).toBe(true);
        expect(fixture.snapshots).toHaveLength(1);
        fixture.engine.destroy();
      },
    );

    it('waits for composed scene images when a slice owns no structural children', async () => {
      let release!: (bytes: Uint8Array | null) => void;
      const bytes = new Promise<Uint8Array | null>((resolve) => {
        release = resolve;
      });
      const fixture = imageExportFixture(() => bytes);
      const slice = createNode('slice', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      });
      fixture.graph.addNode(slice, null);
      flushFrames(1);
      const pending = fixture.engine
        .getExportChannel()!
        .exportNode(slice.id, { format: 'png', scale: 1 });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(fixture.snapshots).toEqual([]);
      release(new Uint8Array([1, 2, 3]));
      expect((await pending).ok).toBe(true);
      expect(fixture.snapshots).toHaveLength(1);
      fixture.engine.destroy();
    });

    it.each(['node', 'region', 'pdf'] as const)(
      'revalidates the scene after native asynchronous admission for %s exports',
      async (kind) => {
        let release!: () => void;
        const acknowledged = new Promise<void>((resolve) => {
          release = resolve;
        });
        let preparing = false;
        const reached: string[] = [];
        const { core } = exportRecordingCore(FAKE_PNG);
        core.rasterExport = undefined;
        core.exportTransport = new NativeExportTransport({
          prepare: () => {
            preparing = true;
            return acknowledged;
          },
          orderedInvoke: async (command) => {
            reached.push(command);
            return command === 'export_node_pdf'
              ? Uint8Array.from([3, 0, 0, 0, 0, 7])
              : 41;
          },
          invoke: async () => ({ kind: 'completed', bytes: [7] }),
        });
        const { engine, graph } = initExportEngine(core);
        const channel = engine.getExportChannel()!;
        const pending =
          kind === 'region'
            ? channel.exportRegion({
                viewport: { x: 0, y: 0, scale: 1 },
                width: 100,
                height: 100,
                dpr: 1,
                background: 0,
              })
            : channel.exportNode(graph.getRootIds()[0]!, {
                format: kind === 'pdf' ? 'pdf' : 'png',
                scale: 1,
              });
        await vi.waitFor(() => expect(preparing).toBe(true));
        graph.addNode(
          createNode('image', {
            image: { src: 'new-unloaded-image', fit: 'fill' },
          }),
          null,
        );
        release();
        expect((await pending).ok).toBe(false);
        expect(reached).toEqual([]);
        engine.destroy();
      },
    );

    it('rejects a referenced foreign component image change during preparation', async () => {
      const source = createStandaloneSceneGraph();
      const set = createNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      const variant = createNode('frame', {
        componentVariant: { coordinates: {} },
      });
      variant.id = 'variant';
      const image = createNode('image', {
        image: { src: 'old-image', fit: 'fill' },
      });
      source.addNode(set, null);
      source.addNode(variant, set.id);
      source.addNode(image, variant.id);
      const consumer = createStandaloneSceneGraph();
      const instance = createInstanceNode({
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        componentSetId: set.id,
        variantId: variant.id,
      });
      consumer.addNode(instance, null);
      const sourceListeners = new Set<(change: ComponentIndexChange) => void>();
      const publish = (change: ComponentIndexChange) =>
        sourceListeners.forEach((listener) => listener(change));
      const components: ComponentIndexReader & ComponentIndexChangeSource = {
        resolveComponentSet: ({ nodeId }) =>
          nodeId === set.id
            ? {
                address: { pageId: 'source', nodeId: set.id },
                node: set,
                scene: source,
              }
            : undefined,
        getComponentSet: ({ nodeId }) => (nodeId === set.id ? set : undefined),
        getVariant: ({ variantId }) =>
          variantId === variant.id ? variant : undefined,
        getVariantLayer: () => undefined,
        getInstances: () => [{ pageId: 'p1', nodeId: instance.id }],
        subscribeComponentIndex: (listener) => {
          sourceListeners.add(listener);
          return () => sourceListeners.delete(listener);
        },
      };
      let release!: (bytes: Uint8Array) => void;
      const oldImage = new Promise<Uint8Array>((resolve) => {
        release = resolve;
      });
      let loading = false;
      const { core } = exportRecordingCore(FAKE_PNG);
      core.rasterExport = undefined;
      const accepted: ExportRequest[] = [];
      core.exportTransport = {
        submit: (request) => {
          accepted.push(request);
          return {
            id: 1,
            result: Promise.resolve({
              kind: 'completed',
              bytes: new Uint8Array(FAKE_PNG),
            }),
            cancel() {},
          };
        },
        dispose() {},
      };
      const state = makeStateProvider(consumer);
      state.provider.getComponentIndex = () => components;
      const engine = new RenderCoreCanvasEngine(core, makeCanvas(), {
        resolveAssetBytes: (src) => {
          loading = true;
          return src === 'old-image' ? oldImage : new Promise(() => {});
        },
      });
      engine.systems.register(new SpatialIndexSystem());
      engine.init(
        document.createElement('div'),
        state.provider,
        makePresence(),
      );
      flushFrames(1);
      const pending = engine
        .getExportChannel()!
        .exportNode(instance.id, { format: 'png', scale: 1 });
      await vi.waitFor(() => expect(loading).toBe(true));
      // Let preparation finish scene settlement and enter its held image wait.
      await new Promise((resolve) => setTimeout(resolve, 0));
      const version = consumer.getVersion();
      source.updateComponent(image.id, 'image', { src: 'new-image' });
      publish({
        pageId: 'source',
        nodeIds: new Set([image.id]),
        componentSetIds: new Set([set.id]),
      });
      expect(consumer.getVersion()).toBe(version);
      flushFrames(1);
      release(new Uint8Array([1, 2, 3]));
      expect((await pending).ok).toBe(false);
      expect(accepted).toEqual([]);
      engine.destroy();
    });

    it('accepts its own pending Auto Layout settlement before capturing preparation identity', async () => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
            sizing: { horizontal: 'hug', vertical: 'hug' },
          },
        },
      });
      const child = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
      });
      graph.addNode(parent, null);
      graph.addNode(child, parent.id);
      const { core } = exportRecordingCore(FAKE_PNG);
      core.rasterExport = undefined;
      core.exportTransport = {
        submit: () => ({
          id: 1,
          result: Promise.resolve({
            kind: 'completed',
            bytes: new Uint8Array(FAKE_PNG),
          }),
          cancel() {},
        }),
        dispose() {},
      };
      const state = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.systems.register(new SceneGeometrySystem());
      engine.init(
        document.createElement('div'),
        state.provider,
        makePresence(),
      );
      flushFrames(1);
      let acknowledge!: (status: number) => void;
      const ack = new Promise<number>((resolve) => {
        acknowledge = resolve;
      });
      const apply = core.applyDeltas;
      let held = false;
      core.applyDeltas = (buffer) => {
        const status = apply(buffer);
        if (held) return status;
        held = true;
        return ack;
      };
      graph.updateComponent(child.id, 'transform', { width: 300 });
      engine.markNodesDirty([child.id]);
      const pending = engine
        .getExportChannel()!
        .exportNode(parent.id, { format: 'png', scale: 1 });
      flushFrames(1);
      expect(
        engine.getLocalScene()?.getEffectiveNode(parent.id)?.components
          .transform.width,
      ).toBe(300);
      acknowledge(0);
      expect((await pending).ok).toBe(true);
      engine.destroy();
    });

    it('rejects missing required image bytes instead of accepting a successful placeholder', async () => {
      const fixture = imageExportFixture(async () => null);
      flushFrames(1);
      const result = await fixture.engine
        .getExportChannel()!
        .exportNode(fixture.image.id, { format: 'png', scale: 1 });
      expect(result.ok).toBe(false);
      expect(fixture.snapshots).toEqual([]);
      fixture.engine.destroy();
    });

    it('does not forget a required upload failure that completed before export preparation', async () => {
      const fixture = imageExportFixture(async () => new Uint8Array([1, 2, 3]));
      fixture.core.registerAsset = () => {
        throw new Error('upload failed');
      };
      flushFrames(1);
      // Finish the automatic registry push before requesting the export.
      await new Promise((resolve) => setTimeout(resolve, 0));
      const result = await fixture.engine
        .getExportChannel()!
        .exportNode(fixture.image.id, { format: 'png', scale: 1 });
      expect(result.ok).toBe(false);
      expect(fixture.snapshots).toEqual([]);
      fixture.engine.destroy();
    });

    it.each(['page-switch', 'restore', 'dispose', 'abort'] as const)(
      'does not admit pending image preparation after %s',
      async (retirement) => {
        let release!: (bytes: Uint8Array | null) => void;
        const bytes = new Promise<Uint8Array | null>((resolve) => {
          release = resolve;
        });
        const fixture = imageExportFixture(() => bytes);
        flushFrames(1);
        const controller = new AbortController();
        const pending = fixture.engine
          .getExportChannel()!
          .exportNode(fixture.image.id, {
            format: 'png',
            scale: 1,
            signal: controller.signal,
          });
        await Promise.resolve();
        if (retirement === 'page-switch') fixture.state.setGraph(seedGraph());
        if (retirement === 'restore') fixture.engine.reapplyAfterRestore();
        if (retirement === 'dispose') fixture.engine.destroy();
        if (retirement === 'abort') controller.abort();
        if (
          retirement === 'dispose' ||
          retirement === 'abort' ||
          retirement === 'restore'
        ) {
          expect((await pending).ok).toBe(false);
        }
        release(new Uint8Array([1, 2, 3]));
        expect((await pending).ok).toBe(false);
        expect(fixture.snapshots).toEqual([]);
        fixture.engine.destroy();
      },
    );

    it('waits for real off-thread image decode and raw registration before admission', async () => {
      let finishDecode!: (bitmap: ImageBitmap) => void;
      const bitmap = new Promise<ImageBitmap>((resolve) => {
        finishDecode = resolve;
      });
      vi.stubGlobal('createImageBitmap', () => bitmap);
      vi.stubGlobal(
        'OffscreenCanvas',
        class {
          getContext() {
            return {
              drawImage() {},
              getImageData: () => ({
                data: new Uint8ClampedArray([1, 2, 3, 255]),
              }),
            };
          }
        },
      );
      const fixture = imageExportFixture(async () => new Uint8Array([1, 2, 3]));
      let registered = false;
      fixture.core.registerAssetRgba = () => {
        registered = true;
      };
      flushFrames(1);
      const pending = fixture.engine
        .getExportChannel()!
        .exportNode(fixture.image.id, { format: 'png', scale: 1 });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(fixture.snapshots).toEqual([]);
      expect(registered).toBe(false);
      finishDecode({ width: 1, height: 1, close() {} } as ImageBitmap);
      expect((await pending).ok).toBe(true);
      expect(registered).toBe(true);
      expect(fixture.snapshots).toHaveLength(1);
      fixture.engine.destroy();
    });

    it('exposes a channel that forwards the interned id + encoded bytes to ExportChannel', async () => {
      const { core, calls, deltas } = exportRecordingCore(FAKE_PNG);
      const { engine, graph } = initExportEngine(core);

      const nodeId = graph.getRootIds()[0]!;
      const pool = decodeDeltas(deltas);
      const interned = pool
        .sortedIds()
        .find((id) => pool.get(id)?.kind === 'rect');
      expect(interned).toBeDefined();

      const channel = engine.getExportChannel();
      expect(channel).not.toBeNull();

      const pending = channel!.exportNode(nodeId, { scale: 2, format: 'png' });
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      flushFrames(1); // the engine spends the export's step after the frame
      const result = await pending;
      expect(result.ok).toBe(true);
      // The engine reused createRenderCoreExportChannel verbatim: the exact bytes
      // are copied off the heap and the interned id + PNG code + default quality
      // crossed the FFI.
      if (result.ok) expect(Array.from(result.bytes)).toEqual(FAKE_PNG);
      expect(calls).toEqual([
        {
          id: interned,
          scale: 2,
          format: EXPORT_FORMAT_CODE.png,
          quality: DEFAULT_JPEG_QUALITY,
        },
      ]);

      engine.destroy();
    });

    it('returns null when the handle did not inject the export exports (graceful degrade)', () => {
      // The shared recordingCore has no rasterExport (an older build or a test
      // stub) → no channel → apps/web reports "unavailable".
      const { core } = recordingCore();
      const { engine } = initExportEngine(core);
      expect(engine.getExportChannel()).toBeNull();
      engine.destroy();
    });

    it('builds the shared channel from a native export transport', async () => {
      const asyncCalls: {
        id: number;
        scale: number;
        format: number;
        quality: number;
      }[] = [];
      const { core, deltas } = exportRecordingCore(FAKE_PNG);
      delete (core as { rasterExport?: unknown }).rasterExport;
      core.exportTransport = {
        submit(request: ExportRequest) {
          if (request.kind !== 'node') throw new Error('expected node export');
          asyncCalls.push({
            id: request.nodeId,
            scale: request.scale,
            format: request.format,
            quality: request.quality,
          });
          return {
            id: 1,
            result: Promise.resolve({
              kind: 'completed' as const,
              bytes: Uint8Array.from(FAKE_PNG),
            }),
            cancel() {},
          };
        },
        dispose() {},
      };
      const { engine, graph } = initExportEngine(core);
      const nodeId = graph.getRootIds()[0]!;
      const pool = decodeDeltas(deltas);
      const interned = pool
        .sortedIds()
        .find((id) => pool.get(id)?.kind === 'rect');

      const channel = engine.getExportChannel();
      expect(channel).not.toBeNull();
      const result = await channel!.exportNode(nodeId, {
        scale: 2,
        format: 'png',
      });

      expect(result.ok).toBe(true);
      if (result.ok) expect(Array.from(result.bytes)).toEqual(FAKE_PNG);
      expect(asyncCalls).toEqual([
        {
          id: interned,
          scale: 2,
          format: EXPORT_FORMAT_CODE.png,
          quality: DEFAULT_JPEG_QUALITY,
        },
      ]);
      engine.destroy();
    });

    it('fails for an un-interned node id without calling wasm (never-silent)', async () => {
      const { core, calls } = exportRecordingCore(FAKE_PNG);
      const { engine } = initExportEngine(core);
      const channel = engine.getExportChannel()!;
      const result = await channel.exportNode('does-not-exist', {
        scale: 1,
        format: 'png',
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.kind).toBe('failed');
      expect(calls).toEqual([]); // the un-interned id short-circuits before the FFI
      engine.destroy();
    });

    it('resolves node ids against the current page after a page switch', async () => {
      // The channel resolves ids at call time, so a page switch to a fresh wire
      // id space stays correct.
      const { core, calls, deltas } = exportRecordingCore(FAKE_PNG);
      const graph1 = seedGraph();
      const sp = makeStateProvider(graph1);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(1);

      const channel = engine.getExportChannel()!; // grabbed ONCE, before the switch

      const graph2 = createStandaloneSceneGraph();
      graph2.addNode(
        createNode('ellipse', {
          transform: { x: 0, y: 0, width: 80, height: 80, rotation: 0 },
        }),
        null,
      );
      sp.setGraph(graph2);
      engine.markDirty();
      flushFrames(1); // page-switch BULK re-seed → graph2's node is interned now

      const g2NodeId = graph2.getRootIds()[0]!;
      const pool = decodeDeltas(deltas);
      const g2Interned = pool
        .sortedIds()
        .find((id) => pool.get(id)?.kind === 'ellipse');
      expect(g2Interned).toBeDefined();

      calls.length = 0;
      const pending = channel.exportNode(g2NodeId, { scale: 1, format: 'png' });
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      flushFrames(1);
      const result = await pending;
      expect(result.ok).toBe(true);
      expect(calls).toEqual([
        {
          id: g2Interned,
          scale: 1,
          format: EXPORT_FORMAT_CODE.png,
          quality: DEFAULT_JPEG_QUALITY,
        },
      ]);

      engine.destroy();
    });

    it('schedules one budgeted export step at a time until the job finishes', async () => {
      // The transport yields between steps instead of draining the whole export
      // synchronously and blocking the canvas.
      const { core, counts, calls } = exportRecordingCore(FAKE_PNG, 3);
      const { engine, graph } = initExportEngine(core);
      const nodeId = graph.getRootIds()[0]!;
      const channel = engine.getExportChannel()!;

      const pending = channel.exportNode(nodeId, { scale: 1, format: 'png' });
      expect(counts.steps).toBe(0); // nothing ran synchronously
      await vi.waitFor(() => expect(calls).toHaveLength(1));

      flushFrames(1);
      expect(counts.steps).toBe(1);
      flushFrames(1);
      expect(counts.steps).toBe(2);
      // An unfinished export must re-arm its own scheduler — the scene is idle.
      flushFrames(1);
      expect(counts.steps).toBe(3);

      expect((await pending).ok).toBe(true);
      engine.destroy();
    });

    it('cancels an export caught by teardown rather than stepping the bake out', async () => {
      // 100 steps left: finishing them inline would block `destroy()` for the
      // rest of a bake the user is walking away from. Addressed cancellation
      // settles the caller instead of leaving a promise pending.
      const { core, counts, calls } = exportRecordingCore(FAKE_PNG, 100);
      const { engine, graph } = initExportEngine(core);
      const nodeId = graph.getRootIds()[0]!;
      const channel = engine.getExportChannel()!;

      const pending = channel.exportNode(nodeId, { scale: 1, format: 'png' });
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      flushFrames(1); // one step in, 99 to go
      engine.destroy(); // the export scheduler is disposed

      const result = await pending;
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.kind).toBe('cancelled');
      expect(counts.steps).toBe(1);
    });

    it('hands out one stable channel for the engine lifecycle', () => {
      const { core } = exportRecordingCore(FAKE_PNG);
      const { engine } = initExportEngine(core);

      expect(engine.getExportChannel()).toBe(engine.getExportChannel());

      engine.destroy();
      expect(engine.getExportChannel()).toBeNull();
    });

    it('replaces the export host generation after context restore', async () => {
      const { core, exportLifecycle } = exportRecordingCore(FAKE_PNG, 2);
      const { engine, graph } = initExportEngine(core);
      const nodeId = graph.getRootIds()[0]!;
      const oldChannel = engine.getExportChannel()!;
      const oldExport = oldChannel.exportNode(nodeId, {
        scale: 1,
        format: 'png',
      });

      await vi.waitFor(() => expect(exportLifecycle.beginIds).toHaveLength(1));
      exportLifecycle.resetGeneration();
      engine.reapplyAfterRestore();

      const restoredChannel = engine.getExportChannel()!;
      expect(restoredChannel).not.toBe(oldChannel);
      const oldResult = await oldExport;
      expect(oldResult.ok).toBe(false);
      if (!oldResult.ok) expect(oldResult.error.kind).toBe('cancelled');

      const restoredExport = restoredChannel.exportNode(nodeId, {
        scale: 1,
        format: 'png',
      });
      oldChannel.dispose();
      await vi.waitFor(() => expect(exportLifecycle.beginIds).toHaveLength(2));
      flushFrames(2);

      expect((await restoredExport).ok).toBe(true);
      expect(exportLifecycle.beginIds).toEqual([0, 0]);
      expect(exportLifecycle.cancelledIds).toEqual([0]);
      expect(exportLifecycle.takenIds).toEqual([0, 0]);
      engine.destroy();
    });

    it('settles an export step failure without disturbing later live frames', async () => {
      const { core, counts, calls } = exportRecordingCore(FAKE_PNG);
      core.rasterExport!._export_step = () => {
        throw new Error('export step failed');
      };
      const { engine, graph } = initExportEngine(core);
      const pending = engine
        .getExportChannel()!
        .exportNode(graph.getRootIds()[0]!, { scale: 1, format: 'png' });
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      flushFrames(1);
      const result = await pending;
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.kind).toBe('failed');

      const before = counts.renders;
      engine.markDirty();
      flushFrames(1);
      expect(counts.renders).toBeGreaterThan(before);

      engine.destroy();
    });
  });
});

/**
 * PER-FRAME PUSH DEDUPLICATION.
 *
 * On the WASM host every push below is a direct function call, so re-pushing an
 * unchanged value costs ~nothing and the redundancy was invisible. On the NATIVE
 * (Tauri) host each one is a serialized IPC round-trip, so a frame that pushes an
 * unchanged camera / background / chrome — or an empty delta — spends a
 * round-trip to tell Rust nothing, and the queue those round-trips share is what
 * the pan camera waits behind.
 *
 * The engine is the right place to fix this: the host can only coalesce pushes
 * that are still queued, whereas a push that never happens costs nothing on
 * either backend.
 */
describe('per-frame push deduplication', () => {
  /** Init an engine with the viewport system wired, drained past its bulk frame. */
  function mounted() {
    const { core, calls } = recordingCore();
    const graph = seedGraph();
    const sp = makeStateProvider(graph);
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(new ViewportManager(engine.viewportSink));
    engine.systems.register(new SpatialIndexSystem());
    engine.init(document.createElement('div'), sp.provider, makePresence());
    flushFrames(1); // bulk seed frame
    calls.length = 0;
    return { engine, calls, graph, sp };
  }

  it('pushes set_viewport ONCE for a frame whose camera moved', () => {
    const { engine, calls, sp } = mounted();

    sp.provider.setViewport({ x: -150, y: 75, scale: 2 });
    engine.markDirty();
    flushFrames(1);

    // Two push sites run in the same frame — `ViewportManager.update` inside
    // `systems.update`, then the explicit `pushViewport` that covers a drain
    // frame where systems did NOT run. They must not BOTH reach the core.
    expect(calls.filter((c) => c.kind === 'setViewport')).toEqual([
      { kind: 'setViewport', x: -75, y: 37.5, scale: 2 },
    ]);

    engine.destroy();
  });

  it('does not push set_viewport at all when the camera did not move', () => {
    const { engine, calls } = mounted();

    engine.markDirty();
    flushFrames(1);

    expect(calls.filter((c) => c.kind === 'setViewport')).toEqual([]);

    engine.destroy();
  });

  it('does not re-push an unchanged background', () => {
    const { engine, calls } = mounted();

    engine.markDirty();
    flushFrames(1);

    expect(calls.filter((c) => c.kind === 'setBackground')).toEqual([]);

    engine.destroy();
  });

  it('does not re-push identical chrome', () => {
    const { engine, calls } = mounted();

    engine.markDirty();
    flushFrames(1);

    expect(calls.filter((c) => c.kind === 'setChrome')).toEqual([]);

    engine.destroy();
  });

  it('skips an EMPTY incremental delta (nothing in the scene changed)', () => {
    const { engine, calls } = mounted();

    engine.markDirty();
    flushFrames(1);

    // A header-only buffer carries zero records and no flags — applying it is a
    // no-op, so the round-trip is pure waste.
    expect(calls.filter((c) => c.kind === 'applyDeltas')).toEqual([]);

    engine.destroy();
  });

  it('reflows a ready font without resending unchanged paragraphs and preserves concurrent edits', () => {
    const { core, calls } = recordingCore();
    const graph = createStandaloneSceneGraph();
    const ids = Array.from({ length: 32 }, () => {
      const text = createNode('text');
      graph.addNode(text);
      return text.id;
    });
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    const observed: DirtyFlags[] = [];
    const observer: EngineSystem = {
      name: 'observe-font-reflow',
      init() {},
      destroy() {},
      update(dirty) {
        if (dirty) observed.push(dirty);
      },
    };
    engine.systems.register(observer);
    engine.init(document.createElement('div'), makeStateProvider(graph).provider, makePresence());
    flushFrames(1);
    calls.length = 0;
    engine.markNodesDirty(ids, 'fonts');
    flushFrames(1);
    expect(calls.filter((call) => call.kind === 'applyDeltas')).toEqual([]);
    expect(observed.at(-1)?.nodeTouches.get(ids[0]!)).toEqual(new Set(['text']));
    expect(calls.some((call) => call.kind === 'render')).toBe(true);

    engine.markNodesDirty(ids, 'fonts');
    graph.updateComponent(ids[0]!, 'transform', { x: 329 });
    flushFrames(1);
    expect(calls.filter((call) => call.kind === 'applyDeltas')).toHaveLength(1);
    engine.destroy();
  });

  it('sends a changed paragraph box after a ready font changes its metrics', () => {
    const graph = createStandaloneSceneGraph();
    const text = createNode('text');
    text.components.text!.autoResize = 'auto-height';
    setPlainTextOnYFragment(text.components.text!.doc, 'Late font');
    graph.addNode(text);
    const metrics = new FixtureTextLayoutMetricsProvider();
    let height = 24;
    vi.spyOn(metrics, 'measureText').mockImplementation(({ revision }) => ({
      revision,
      logicalSize: { width: 60, height },
      firstLine: { blockSize: 20, baselineFromTop: 15 },
    }));
    const { core } = recordingCore();
    const pool = new DecodedPoolV2();
    core.applyDeltas = (buffer) => {
      applyDeltaV2ToPool(pool, buffer);
      return 0;
    };
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(new SceneGeometrySystem(new SceneGeometryProjection({ textLayoutMetrics: metrics })));
    try {
      engine.init(document.createElement('div'), makeStateProvider(graph).provider, makePresence());
      flushFrames(3);
      expect(pool.get(pool.sortedIds()[0]!)?.h).toBe(24);
      height = 48;
      clearTextIntrinsicMetricsCache(metrics);
      engine.markNodesDirty([text.id], 'fonts');
      flushFrames(1);
      expect(pool.get(pool.sortedIds()[0]!)?.h).toBe(48);
    } finally {
      engine.destroy();
    }
  });

  it('still pushes a NON-empty incremental delta after an edit', () => {
    const { engine, calls, graph } = mounted();

    graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 999 });
    engine.markDirty();
    flushFrames(1);

    const applies = calls.filter((c) => c.kind === 'applyDeltas');
    expect(applies).toHaveLength(1);
    expect(applies[0]).toMatchObject({ kind: 'applyDeltas', bulk: false });

    engine.destroy();
  });

  it('re-pushes everything after a context restore (the core pools are empty)', () => {
    const { engine, calls } = mounted();

    engine.reapplyAfterRestore();
    flushFrames(1);

    // A restore drops the Rust RenderState, so the dedup memory must be cleared
    // too — otherwise the re-seeded core keeps a default camera/background and
    // the canvas comes back blank or mis-framed.
    const kinds = calls.map((c) => c.kind);
    expect(kinds).toContain('applyDeltas');
    expect(kinds).toContain('setViewport');
    expect(kinds).toContain('setChrome');
    expect(kinds).toContain('setBackground');

    engine.destroy();
  });
});

describe('per-frame push deduplication — the change still gets through', () => {
  it('re-pushes chrome when the chrome content actually changed', () => {
    const { core, calls } = recordingCore();
    const graph = seedGraph();
    const sp = makeStateProvider(graph);
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(new ViewportManager(engine.viewportSink));
    engine.systems.register(new SpatialIndexSystem());
    engine.init(document.createElement('div'), sp.provider, makePresence());
    flushFrames(1);
    calls.length = 0;

    // Move the FRAME: its container label rides the world transform, so the
    // encoded chrome differs from the frame before. The dedup must compare
    // CONTENT — a cheaper identity check (same reference, same length) would
    // silently freeze chrome on screen at its first-frame state.
    const frameId = graph.getRootIds()[1]!;
    graph.updateComponent(frameId, 'transform', { x: 640 });
    engine.markDirty();
    flushFrames(1);

    expect(calls.filter((c) => c.kind === 'setChrome')).toHaveLength(1);

    engine.destroy();
  });
});

it('clears and repaints Auto Layout pointer chrome when the canvas is left without a hovered node', () => {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame', {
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
  const { provider } = makeStateProvider(graph);
  provider.getSelection = () => nodeSelection(new Set([frame.id]));
  const { core } = recordingCore();
  const markCounts: number[] = [];
  core.setChrome = (bytes) =>
    markCounts.push(
      new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(
        CHROME_HEADER_OFFSETS.autoLayoutMarkCount,
        true,
      ),
    );
  const canvas = makeCanvas();
  const engine = new RenderCoreCanvasEngine(core, canvas);
  const handler = new SelectionHandler();
  engine.systems.register(new SpatialIndexSystem());
  engine.interactions.register(handler);
  engine.init(document.createElement('div'), provider, makePresence());
  flushFrames(5);
  handler.onPointerMove(
    new MouseEvent('pointermove', { clientX: 120, clientY: 5 }) as PointerEvent,
    canvas,
  );
  flushFrames(5);
  expect(markCounts.at(-1)).toBe(4);
  canvas.dispatchEvent(new Event('pointerleave'));
  flushFrames(5);
  expect(handler.autoLayoutPointer).toBeNull();
  expect(markCounts.at(-1)).toBe(0);
  engine.destroy();
});

describe('acknowledged canonical position updates', () => {
  it('forwards actual DirtyTracker precision through the frame driver and canvas engine', () => {
    const { core } = recordingCore(),
      graph = seedGraph(),
      sp = makeStateProvider(graph);
    const buffers: ArrayBuffer[] = [],
      original = core.applyDeltas;
    core.applyDeltas = (buffer) => {
      buffers.push(buffer);
      return original(buffer);
    };
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    try {
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(4);
      const id = graph.getRootIds()[0]!;
      graph.updateComponent(id, 'transform', { x: 12.173, y: 19.789 });
      sp.fire();
      flushFrames(4);
      expect(new DataView(buffers.at(-1)!).getUint8(HEADER_SIZE)).toBe(
        OPS.POSITION,
      );
      // A later unclassified metadata change must erase XY precision before publication.
      graph.updateComponent(id, 'transform', { x: 13.173 });
      graph.updateNode(id, { name: 'renamed' });
      sp.fire();
      flushFrames(4);
      expect(new DataView(buffers.at(-1)!).getUint8(HEADER_SIZE)).toBe(
        OPS.UPSERT,
      );
    } finally {
      engine.destroy();
    }
  });
});

describe('shared canvas animation composition', () => {
  it('composes agent reveals without resyncing the scene during fades and staggered holds', () => {
    const { core } = recordingCore();
    const counts: number[] = [];
    core.setChrome = (bytes) => counts.push(
      new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        .getUint16(CHROME_HEADER_OFFSETS.sceneRevealCount, true),
    );
    const graph = seedGraph();
    const nodeId = [...graph.getAllNodes().keys()][0]!;
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.init(document.createElement('div'), makeStateProvider(graph).provider, makePresence());
    try {
      flushFrames(4);
      const markAll = vi.spyOn(DirtyTracker.prototype, 'markAll');
      const poll = vi.spyOn(DirtyTracker.prototype, 'poll');
      const set = (opacity: number) => engine.sceneReveal.set([{ nodeId, clip: 1, opacity }]);
      set(0);
      flushFrames(1);
      expect(counts.at(-1)).toBe(1);
      expect(markAll).not.toHaveBeenCalled();
      expect(poll).not.toHaveBeenCalled();
      for (let i = 0; i < 120; i++) {
        set(0);
        expect(rafQueue).toHaveLength(0);
      }
      set(0.5);
      expect(rafQueue).toHaveLength(1);
      flushFrames(1);
      const current = { nodeId, clip: 1, opacity: 0.75 };
      engine.sceneReveal.set([current]);
      flushFrames(1);
      current.opacity = 1;
      engine.sceneReveal.set([current]);
      expect(rafQueue).toHaveLength(1);
      flushFrames(1);
      // A label subscriber can release the reveal during chrome serialization.
      const unsubscribe = engine.containerLabels.subscribe(() => engine.sceneReveal.set([]));
      set(0.25);
      flushFrames(1);
      unsubscribe();
      expect(counts.at(-1)).toBe(0);
      expect(rafQueue).toHaveLength(0);
      engine.sceneReveal.set([]);
      flushFrames(1);
      expect(counts.at(-1)).toBe(0);
      expect(markAll).not.toHaveBeenCalled();
      expect(poll).not.toHaveBeenCalled();
    } finally {
      engine.destroy();
    }
  });

  it('captures label subscriber updates atomically without extra rearm, and later updates wake composition', async () => {
    const { core } = recordingCore();
    const captured: number[] = [];
    core.setChrome = (bytes) =>
      captured.push(
        new DataView(
          bytes.buffer,
          bytes.byteOffset,
          bytes.byteLength,
        ).getUint16(CHROME_HEADER_OFFSETS.animationCount, true),
      );
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    const sp = makeStateProvider(seedGraph());
    engine.init(document.createElement('div'), sp.provider, makePresence());
    flushFrames(4);
    const lease = engine.canvasAnimations.acquire({
      formatVersion: 2,
      sourceFingerprint: 'atomic-label-test',
      sampleRateHz: 120,
      images: [],
      clips: [
        {
          id: 'static',
          durationMs: 100,
          introDurationMs: 0,
          loop: false,
          fill: 'both',
          space: 'screen',
          bounds: [0, 0, 8, 8],
          clip: null,
          primitives: [],
          reducedMotion: { primitives: [] },
        },
      ],
    });
    await Promise.resolve();
    await Promise.resolve();
    flushFrames(4);
    const markAll = vi.spyOn(DirtyTracker.prototype, 'markAll');
    const poll = vi.spyOn(DirtyTracker.prototype, 'poll');
    let present = true;
    const update = () =>
      lease.set(
        present
          ? [
              {
                id: 'accessory',
                generation: 1,
                clipId: 'static',
                elapsedMs: 0,
                placement: {
                  kind: 'screen',
                  worldAnchor: [0, 0],
                  offsetCssPx: [0, 0],
                  sizeCssPx: [8, 8],
                  rotation: 0,
                },
                tints: [],
                reducedMotion: true,
                visibility: 'labels',
              },
            ]
          : [],
      );
    const unsubscribe = engine.containerLabels.subscribe(update);
    captured.length = 0;
    update();
    expect(rafQueue.length).toBe(1);
    flushFrames(1);
    expect(captured.at(-1)).toBe(1);
    expect(rafQueue).toHaveLength(0);
    expect(markAll).not.toHaveBeenCalled();
    expect(poll).not.toHaveBeenCalled();
    // A later asynchronous publication gets its own bounded composition wake.
    await Promise.resolve();
    present = false;
    update();
    expect(rafQueue.length).toBe(1);
    flushFrames(1);
    expect(captured.at(-1)).toBe(0);
    expect(rafQueue).toHaveLength(0);
    expect(markAll).not.toHaveBeenCalled();
    expect(poll).not.toHaveBeenCalled();
    unsubscribe();
    lease.dispose();
    engine.destroy();
    markAll.mockRestore();
    poll.mockRestore();
  });
});

describe('first painted frame of a scene binding', () => {
  function mount(codes?: number[]) {
    const { core } = recordingCore(codes);
    const sp = makeStateProvider(seedGraph());
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    const painted = vi.fn();
    const unsubscribe = engine.subscribeFirstFrame(painted);
    engine.init(document.createElement('div'), sp.provider, makePresence());
    return { engine, sp, painted, unsubscribe };
  }

  it('fires once, on the first Full frame after the graph is bound', () => {
    const { engine, painted } = mount();
    expect(painted).not.toHaveBeenCalled();

    flushFrames(1);
    expect(painted).toHaveBeenCalledTimes(1);

    engine.markDirty();
    flushFrames(3);
    expect(painted).toHaveBeenCalledTimes(1);
    engine.destroy();
  });

  it('does not fire while the visible tile schedule is still Partial', () => {
    const { engine, painted } = mount([RENDER_PARTIAL, RENDER_PARTIAL]);

    flushFrames(2);
    expect(painted).not.toHaveBeenCalled();

    flushFrames(1);
    expect(painted).toHaveBeenCalledTimes(1);
    engine.destroy();
  });

  it('does not fire while the bulk seed was rejected', () => {
    const { core } = recordingCore(undefined, [1, 1]);
    const sp = makeStateProvider(seedGraph());
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    const painted = vi.fn();
    engine.subscribeFirstFrame(painted);
    engine.init(document.createElement('div'), sp.provider, makePresence());

    flushFrames(1);
    expect(painted).not.toHaveBeenCalled();
    engine.destroy();
  });

  it('re-arms when the engine binds a new graph', () => {
    const { engine, sp, painted } = mount();
    flushFrames(1);
    expect(painted).toHaveBeenCalledTimes(1);

    sp.setGraph(seedGraph());
    engine.markDirty();
    flushFrames(1);
    expect(painted).toHaveBeenCalledTimes(2);
    engine.destroy();
  });

  it('stops notifying an unsubscribed listener', () => {
    const { engine, painted, unsubscribe } = mount();
    unsubscribe();
    flushFrames(1);
    expect(painted).not.toHaveBeenCalled();
    engine.destroy();
  });
});

it('restores an image-backed animation and its live instance after context loss', async () => {
  const { core } = recordingCore();
  const registerClip = vi.spyOn(core, 'registerAnimationClip');
  const registerImage = vi.spyOn(core, 'registerAsset');
  const captured: number[] = [];
  core.setChrome = (bytes) =>
    captured.push(
      new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(
        CHROME_HEADER_OFFSETS.animationCount,
        true,
      ),
    );
  const engine = new RenderCoreCanvasEngine(core, makeCanvas());
  const sp = makeStateProvider(seedGraph());
  const src = 'animation-mask-restore';
  engine.registerAsset(src, new Uint8Array([1, 2, 3]));
  engine.init(document.createElement('div'), sp.provider, makePresence());
  const lease = engine.canvasAnimations.acquire({
    formatVersion: 2,
    sourceFingerprint: 'image-backed-context-restore',
    sampleRateHz: 120,
    images: [{ id: 'atlas', src, width: 32, height: 32, padding: 2 }],
    clips: [animationClip],
  });
  lease.set([
    {
      id: 'active-mask',
      generation: 1,
      clipId: animationClip.id,
      elapsedMs: 20,
      placement: {
        kind: 'screen',
        worldAnchor: [1, 2],
        offsetCssPx: [0, 0],
        sizeCssPx: [8, 8],
        rotation: 0,
      },
      tints: [0xff00ffff],
      reducedMotion: false,
    },
  ]);
  try {
    await vi.waitFor(() => expect(registerClip).toHaveBeenCalledOnce());
    flushFrames(4);
    expect(captured.at(-1)).toBe(1);
    const originalClip = registerClip.mock.calls[0];
    const originalImage = registerImage.mock.calls[0];
    registerClip.mockClear();
    registerImage.mockClear();
    captured.length = 0;

    // Restore the real graph-binding/channel owners, without republishing the
    // product instance: its existing lease must recover the same resources.
    engine.reapplyAfterRestore();
    await vi.waitFor(() => expect(registerClip).toHaveBeenCalledOnce());
    expect(registerClip.mock.calls[0]).toEqual(originalClip);
    expect(registerImage.mock.calls).toEqual([originalImage]);
    flushFrames(4);
    expect(captured.at(-1)).toBe(1);
  } finally {
    lease.dispose();
    engine.destroy();
    registerClip.mockRestore();
    registerImage.mockRestore();
  }
});

describe('program pointer', () => {
  const POINTER_PROGRAM: ProgramDefinition = {
    id: 'follow',
    name: 'Follow',
    role: 'fill',
    source: 'half4 main(float2 p) { return half4(pointerInside); }',
    inputs: [],
  };

  /**
   * A settled engine over a core that records the program pointer it is sent.
   * `programs`: the document's definitions (none = a document without programs).
   */
  function mounted(
    live: { value: boolean },
    programs: readonly ProgramDefinition[] = [POINTER_PROGRAM],
  ) {
    const { core, calls } = recordingCore();
    const pointers: Array<[number, number, number]> = [];
    const asked = { count: 0 };
    core.registerProgram = () => {};
    core.unregisterProgram = () => {};
    core.setProgramPointer = (x, y, flags) => pointers.push([x, y, flags]);
    core.programPointerLive = () => {
      asked.count += 1;
      return live.value;
    };
    const sp = makeStateProvider(seedGraph());
    (
      sp.provider as unknown as { getProgramDefinitions: () => unknown }
    ).getProgramDefinitions = () => ({
      list: () => programs,
      get: (id: string) => programs.find((p) => p.id === id),
      subscribe: () => () => {},
    });
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);
    engine.systems.register(new ViewportManager(engine.viewportSink));
    engine.init(document.createElement('div'), sp.provider, makePresence());
    flushFrames(4);
    expect(rafQueue).toHaveLength(0);
    calls.length = 0;
    pointers.length = 0;
    asked.count = 0;
    const move = (clientX: number, clientY: number, buttons = 0) =>
      canvas.dispatchEvent(
        new MouseEvent('pointermove', { clientX, clientY, buttons }),
      );
    return { engine, calls, pointers, asked, sp, canvas, move };
  }
  it('pointer is published in world space after pan/zoom', () => {
    const { engine, pointers, sp, move } = mounted({ value: true });
    sp.provider.setViewport({ x: -150, y: 75, scale: 2 });
    engine.markDirty();
    flushFrames(1);
    move(100, 200);
    flushFrames(1);
    expect(pointers.at(-1)).toEqual([125, 62.5, 1]);
    // A pan under the still pointer moves it in world space.
    sp.provider.setViewport({ x: 50, y: 75, scale: 2 });
    engine.markDirty();
    flushFrames(1);
    expect(pointers.at(-1)).toEqual([25, 62.5, 1]);
    // An unchanged pointer is not sent again.
    const sent = pointers.length;
    engine.markDirty();
    flushFrames(1);
    expect(pointers).toHaveLength(sent);
    engine.destroy();
  });

  it('pointer leave publishes absent', () => {
    const { engine, pointers, canvas, move } = mounted({ value: true });
    move(100, 200, 1);
    flushFrames(1);
    expect(pointers.at(-1)).toEqual([100, 200, 3]);
    canvas.dispatchEvent(new MouseEvent('pointerleave'));
    flushFrames(1);
    expect(pointers.at(-1)).toEqual([0, 0, 0]);
    engine.destroy();
  });

  it('a pointer move wakes the loop while a pointer-reading program is on screen', () => {
    const { engine, calls, move } = mounted({ value: true });
    move(100, 200);
    expect(rafQueue).toHaveLength(1);
    flushFrames(1);
    expect(calls.filter((c) => c.kind === 'render')).toHaveLength(1);
    engine.destroy();
  });

  it('pointer moves without visible live programs schedule no frames', () => {
    const { engine, calls, pointers, move } = mounted({ value: false });
    for (let i = 0; i < 10; i++) move(100 + i, 200 + i);
    expect(rafQueue).toHaveLength(0);
    flushFrames(3);
    expect(calls.filter((c) => c.kind === 'render')).toHaveLength(0);
    expect(pointers).toHaveLength(0);
    engine.destroy();
  });

  it('a document with no programs never asks the host and sends no pointer', () => {
    const { engine, calls, pointers, asked, move } = mounted({ value: true }, []);
    for (let i = 0; i < 10; i++) move(100 + i, 200 + i);
    expect(asked.count).toBe(0);
    expect(rafQueue).toHaveLength(0);
    engine.markDirty();
    flushFrames(2);
    expect(pointers).toHaveLength(0);
    expect(calls.filter((c) => c.kind === 'render').length).toBeGreaterThan(0);
    engine.destroy();
  });
});

describe('settling a landing', () => {
  it('puts a staged landing on the wire with its geometry projected', () => {
    const deltas: ArrayBuffer[] = [];
    const core: RenderCoreHost = {
      applyDeltas: (buffer) => {
        deltas.push(buffer);
        return 0;
      },
      setViewport: () => {},
      setChrome: () => {},
      setBackground: () => {},
      setModifier: () => {},
      setModifierBox: () => {},
      setModifierCorner: () => {},
      registerFont: () => {},
      registerAnimationClip: () => {},
      registerAsset: () => {},
      cleanModifiers: () => {},
      render: () => RENDER_FULL,
      isContextLost: () => false,
      layoutSnapshot: () => null,
      samplePixel: () => null,
      teardown: () => {},
    };
    const graph = seedGraph();
    const sp = makeStateProvider(graph);
    const stopGraph = graph.subscribeAll(sp.fire);
    const metrics = new FixtureTextLayoutMetricsProvider();
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(
      new SceneGeometrySystem(
        new SceneGeometryProjection({ textLayoutMetrics: metrics }),
      ),
    );
    try {
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(8);

      const root = createNode('frame', {
        transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
        children: { clipContent: false },
      });
      const text = createNode('text', {
        transform: { x: 0, y: 0, width: 190, height: 64, rotation: 0 },
        text: {
          autoResize: 'auto-height',
          verticalAlign: 'top',
          textTruncation: 'none',
          maxLines: null,
          leadingTrim: 'none',
          hangingPunctuation: false,
          hangingList: false,
          doc: buildTextDocFragment([
            { runs: [{ text: 'Landing', marks: [] }] },
          ]),
        },
      });
      for (let revision = 0; revision < 4; revision += 1)
        metrics.register(text.id, revision, {
          revision,
          logicalSize: { width: 120, height: 120 },
          firstLine: { blockSize: 48, baselineFromTop: 38 },
        });
      graph.batchUpdate(() => {
        graph.addNode(root);
        graph.addNode(text, root.id);
        for (let i = 0; i < 450; i += 1)
          graph.addNode(
            createNode('rect', {
              transform: { x: i, y: 0, width: 4, height: 4, rotation: 0 },
            }),
            root.id,
          );
      });
      flushFrames(1);
      const textShape = () => {
        const pool = decodeDeltas(deltas);
        return pool
          .sortedIds()
          .map((id) => pool.get(id))
          .find((shape) => shape?.kind === 'text');
      };
      expect(textShape()).toBeUndefined();

      // What an export does: settle, then read the mirror.
      expect(engine.settleToFull()).toBe(true);
      expect(textShape()?.h).toBe(120);
    } finally {
      stopGraph();
      engine.destroy();
    }
  });
});

describe('settling a text-heavy page', () => {
  it('measures the text owed to later frames before reporting drained', () => {
    const deltas: ArrayBuffer[] = [];
    const core: RenderCoreHost = {
      applyDeltas: (buffer) => {
        deltas.push(buffer);
        return 0;
      },
      setViewport: () => {},
      setChrome: () => {},
      setBackground: () => {},
      setModifier: () => {},
      setModifierBox: () => {},
      setModifierCorner: () => {},
      registerFont: () => {},
      registerAnimationClip: () => {},
      registerAsset: () => {},
      cleanModifiers: () => {},
      render: () => RENDER_FULL,
      isContextLost: () => false,
      layoutSnapshot: () => null,
      samplePixel: () => null,
      teardown: () => {},
    };
    const metrics = new FixtureTextLayoutMetricsProvider();
    metrics.measureText = (request) => ({
      revision: request.revision,
      logicalSize: { width: 120, height: 120 },
      firstLine: { blockSize: 48, baselineFromTop: 38 },
    });
    // Well over one frame's measurement budget, so the page measures ahead.
    const graph = createStandaloneSceneGraph();
    for (let i = 0; i < 40; i += 1)
      graph.addNode(
        createNode('text', {
          transform: { x: 0, y: i * 70, width: 190, height: 64, rotation: 0 },
          text: {
            autoResize: 'auto-height',
            verticalAlign: 'top',
            textTruncation: 'none',
            maxLines: null,
            leadingTrim: 'none',
            hangingPunctuation: false,
            hangingList: false,
            doc: buildTextDocFragment([
              { runs: [{ text: `Paragraph ${i} `.repeat(30), marks: [] }] },
            ]),
          },
        }),
        null,
      );
    const sp = makeStateProvider(graph);
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(
      new SceneGeometrySystem(
        new SceneGeometryProjection({ textLayoutMetrics: metrics }),
      ),
    );
    try {
      engine.init(document.createElement('div'), sp.provider, makePresence());
      expect(engine.settleToFull()).toBe(true);
      const pool = decodeDeltas(deltas);
      const heights = pool
        .sortedIds()
        .map((id) => pool.get(id))
        .filter((shape) => shape?.kind === 'text')
        .map((shape) => shape!.h);
      expect(heights).toHaveLength(40);
      expect(heights.every((h) => h === 120)).toBe(true);
    } finally {
      engine.destroy();
    }
  });

  it('settles a page with far more text than the frames allow at the interactive budget', () => {
    let renders = 0;
    const deltas: ArrayBuffer[] = [];
    const { core } = recordingCore();
    core.applyDeltas = (buffer) => {
      deltas.push(buffer);
      return 0;
    };
    core.render = () => {
      renders += 1;
      return RENDER_FULL;
    };
    const metrics = new FixtureTextLayoutMetricsProvider();
    metrics.measureText = (request) => ({
      revision: request.revision,
      logicalSize: { width: 120, height: 120 },
      firstLine: { blockSize: 48, baselineFromTop: 38 },
    });
    // About 1.5 MB of text: far past SETTLE_MAX_FRAMES × one 4 KiB budget.
    const graph = createStandaloneSceneGraph();
    graph.batchUpdate(() => {
      for (let i = 0; i < 600; i += 1)
        graph.addNode(
          createNode('text', {
            transform: { x: 0, y: i * 70, width: 190, height: 64, rotation: 0 },
            text: {
              autoResize: 'auto-height',
              verticalAlign: 'top',
              textTruncation: 'none',
              maxLines: null,
              leadingTrim: 'none',
              hangingPunctuation: false,
              hangingList: false,
              doc: buildTextDocFragment([
                { runs: [{ text: `Paragraph ${i} `.repeat(200), marks: [] }] },
              ]),
            },
          }),
          null,
        );
    });
    const sp = makeStateProvider(graph);
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(
      new SceneGeometrySystem(
        new SceneGeometryProjection({ textLayoutMetrics: metrics }),
      ),
    );
    try {
      engine.init(document.createElement('div'), sp.provider, makePresence());
      renders = 0;
      expect(engine.settleToFull()).toBe(true);
      expect(renders).toBeLessThanOrEqual(8);
      const pool = decodeDeltas(deltas);
      const heights = pool
        .sortedIds()
        .map((id) => pool.get(id))
        .filter((shape) => shape?.kind === 'text')
        .map((shape) => shape!.h);
      expect(heights).toHaveLength(600);
      expect(heights.every((h) => h === 120)).toBe(true);
    } finally {
      engine.destroy();
    }
  });

  it('presents a page without measuring its owed text in one task', async () => {
    let measured = 0;
    const metrics = new FixtureTextLayoutMetricsProvider();
    metrics.measureText = (request) => {
      measured += 1;
      return {
        revision: request.revision,
        logicalSize: { width: 120, height: 120 },
        firstLine: { blockSize: 48, baselineFromTop: 38 },
      };
    };
    const graph = createStandaloneSceneGraph();
    for (let i = 0; i < 40; i += 1)
      graph.addNode(
        createNode('text', {
          transform: { x: 0, y: i * 70, width: 190, height: 64, rotation: 0 },
          text: {
            autoResize: 'auto-height',
            verticalAlign: 'top',
            textTruncation: 'none',
            maxLines: null,
            leadingTrim: 'none',
            hangingPunctuation: false,
            hangingList: false,
            doc: buildTextDocFragment([
              { runs: [{ text: `Paragraph ${i} `.repeat(30), marks: [] }] },
            ]),
          },
        }),
        null,
      );
    const { core } = recordingCore();
    core.awaitPresentedScene = async () => ({
      hostInstance: 'native-1',
      sceneGeneration: '1',
    });
    const sp = makeStateProvider(graph);
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(
      new SceneGeometrySystem(
        new SceneGeometryProjection({ textLayoutMetrics: metrics }),
      ),
    );
    try {
      engine.init(document.createElement('div'), sp.provider, makePresence());
      flushFrames(1);
      const before = measured;
      const version = graph.getVersion();
      expect(
        await engine.awaitPresentedScene(new AbortController().signal),
      ).toBe(true);
      expect(measured).toBe(before);
      expect(graph.getVersion()).toBe(version);
    } finally {
      engine.destroy();
    }
  });
});

describe('a followed animation', () => {
  it('draws at its sent quad while the followed node is only referenced', async () => {
    const { core } = recordingCore();
    (core as { supportsAnimationFollow?: boolean }).supportsAnimationFollow =
      true;
    const sizes: number[] = [];
    core.setChrome = (bytes) => sizes.push(bytes.byteLength);
    const original = DeltaSerializerV2.prototype.internedId;
    // Interned by a reference (an instance's variant), never placed by an UPSERT.
    const interned = vi
      .spyOn(DeltaSerializerV2.prototype, 'internedId')
      .mockImplementation(function (this: DeltaSerializerV2, id: string) {
        return id === 'referenced' ? 7 : original.call(this, id);
      });
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    const sp = makeStateProvider(seedGraph());
    engine.init(document.createElement('div'), sp.provider, makePresence());
    flushFrames(4);
    const lease = engine.canvasAnimations.acquire({
      formatVersion: 2,
      sourceFingerprint: 'follow-referenced',
      sampleRateHz: 120,
      images: [],
      clips: [
        {
          id: 'static',
          durationMs: 100,
          introDurationMs: 0,
          loop: false,
          fill: 'both',
          space: 'screen',
          bounds: [0, 0, 8, 8],
          clip: null,
          primitives: [],
          reducedMotion: { primitives: [] },
        },
      ],
    });
    await Promise.resolve();
    await Promise.resolve();
    flushFrames(4);
    const show = (followNodeId?: string) => {
      lease.set([
        {
          id: 'marker',
          generation: 1,
          clipId: 'static',
          elapsedMs: 0,
          placement: { kind: 'world', quad: [0, 0, 8, 0, 8, 8, 0, 8] },
          tints: [],
          reducedMotion: true,
          ...(followNodeId !== undefined && { followNodeId }),
        },
      ]);
      flushFrames(2);
      return sizes.at(-1);
    };
    try {
      const unfollowed = show();
      expect(unfollowed).toBeDefined();
      expect(show('referenced')).toBe(unfollowed);
    } finally {
      interned.mockRestore();
      lease.dispose();
      engine.destroy();
    }
  });
});
