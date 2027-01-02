import { afterCanvasPaintOpportunity } from './afterCanvasPaintOpportunity';
import { SceneGeometryProjection } from '../systems/SceneGeometryProjection';
import { RemoteSceneProjection } from '../core/RemoteSceneProjection';
import { autoLayoutCanvasPreviewStore } from '../systems/AutoLayoutCanvasPreviewStore';
import type { AutoLayoutSizingPreviewPort } from '../systems/autoLayoutSizingPreview';
// packages/renderer/src/render-core/RenderCoreCanvasEngine.ts
import type { CanvasStateProvider } from '../types';
import type {
  SharedEngineContext,
  EnginePlugin,
  TextEditingShim,
} from '../core/EnginePlugin';
import type { PresenceProvider } from '../core/PresenceProvider';
import { readCanvasBackgroundGesture } from '../core/canvasBackgroundGesture';
import { cssToRgb24 } from '@repo/paint';
import {
  DirtyTracker,
  ALL_SENTINEL as ALL_NODES_SENTINEL,
} from '../core/DirtyTracker';
import type { DirtyFlags } from '../types';
import { SystemLayer } from '../systems/SystemLayer';
import {
  publishPendingMove,
  type PendingMovePreviewPort,
} from '../interactions/PendingMovePreview';
import { InteractionLayer } from '../interactions/InteractionLayer';
import type { ContainerLabelHitProvider } from '../interactions/helpers/chromeHitTest';
import type {
  LocalScene,
  LocalSceneChange,
  SceneGraph,
} from '@repo/engine/scene';
import { devTrace } from '@repo/shared';
import {
  createExportChannel,
  createRenderCoreExportChannel,
  type ExportChannel,
  type ExportRegionOptions,
} from './readback/ExportChannel';
import type { RenderCoreHost } from './RenderCoreHost';
import {
  IN_PROCESS_FRAME_METRICS,
  ZERO_TS_ENGINE_COUNTERS,
  type EngineWorkTotals,
  type TsEngineCounters,
  type TsEngineTiming,
  type FrameMetricsSink,
  type WakeSource,
} from './readback/renderCoreFrameMetrics';
import { NO_STAGE_TIMINGS, type StageTiming } from '../core/frameTiming';
import type { GpuFrameTiming } from './gpu';
import { setInteractionCostRecording } from '../interactions/interactionCost';
import {
  getInputLatencyHostPixelReadbackCapability,
  InputLatencyProbe,
  installInputLatencyProbe,
  NO_LATENCY_SAMPLES,
  type InputLatencySample,
  type InputVisualIdentity,
} from './latency';
import { notifyTextLayoutSnapshotGeneration } from './readback/activeTextLayoutSource';

/** The empty GPU drain: shared so a host without a probe allocates nothing. */
const NO_GPU_TIMINGS: readonly GpuFrameTiming[] = Object.freeze([]);
import {
  SCENE_GEOMETRY_SYSTEM_NAME,
  SceneGeometrySystem,
} from '../systems/SceneGeometryProjection';
import {
  installCanvasDensityWatcher,
  type CanvasDensityWatcher,
} from './canvasDensityWatcher';
import { canvasPixelSize } from './canvasPixelSize';
import { buildEngineContext } from './buildEngineContext';
import { wireInputAndWakeSources } from './wireInputAndWakeSources';
import { RenderCoreViewportPublisher } from './engine/RenderCoreViewportPublisher';
import { ProgramPointerTracker } from './engine/ProgramPointerTracker';
import { RenderCoreGraphBinding } from './engine/RenderCoreGraphBinding';
import {
  RenderCoreFrameDriver,
  type RenderCoreFrameResult,
} from './engine/RenderCoreFrameDriver';
import type { AssetByteResolver } from './channels/assetRegistry';
// Re-exported so consumers importing these from `RenderCoreCanvasEngine` (its
// frozen public surface) need no change: the definitions live in the
// frame-metrics module now.
export type { GpuFrameTiming, GpuTimingProbe, GpuTimingReader } from './gpu';
export type { InputGesture, InputLatencySample } from './latency';
export type {
  InteractionEventCost,
  InteractionOp,
  InteractionOpCounts,
} from '../interactions/interactionCost';
export type {
  StageTiming,
  TsEngineTiming,
  TsEngineCounters,
  EngineWorkTotals,
  FrameMetricsCapabilities,
  FrameMetricsSample,
  FrameMetricsSink,
  WakeSource,
  WakeSourceCounts,
  WakeAttribution,
} from './readback/renderCoreFrameMetrics';
// Values, so the overlay can order its rows off the vocabulary itself and a
// consumer can default a frame that carried no attribution.
export {
  WAKE_SOURCES,
  ZERO_WAKE_ATTRIBUTION,
} from './readback/renderCoreFrameMetrics';

/**
 * Surfaced via {@link RenderCoreCanvasEngine.setReloadRequiredSink} when the
 * render-core-audit P0 #19 recovery ladder determines the wasm binary and the
 * JS bundle disagree on the scene-delta wire format (a deployment skew: a
 * stale cached `.wasm` paired with a newer bundle, or vice versa): the ONE
 * case a re-BULK resync can never fix, since every future buffer will fail
 * the same way. The engine stops pushing scene deltas once this fires (the
 * canvas freezes on its last-good frame). It never reloads the page itself;
 * the host decides how to prompt/act (see the method doc).
 */
export interface ReloadRequiredInfo {
  /** The status code that triggered this, always `Magic` (-1) or `Version` (-2). */
  code: number;
  /** Human-readable variant name (mirrors the Rust `DeltaError` mapping). */
  reason: string;
}

export interface RenderCoreCanvasEngineOptions {
  /** Resolve document-owned content hashes inside this engine's cache scope. */
  resolveAssetBytes?: AssetByteResolver;
  publishLegacyTextSources?: boolean;
}

/** A registered reload-required consumer (see {@link ReloadRequiredInfo}). */
export type ReloadRequiredSink = (info: ReloadRequiredInfo) => void;

/**
 * The part of a frame's TS timing measured BEFORE the push sequence: handed
 * from the drive pass into `pushAndRender`, which owns the rest. It exists
 * because the two halves are measured in different methods and one object has
 * to carry the first half across.
 */
type TsFramePrelude = Pick<
  TsEngineTiming,
  | 'graphBindMs'
  | 'pollMs'
  | 'flushMs'
  | 'systemsMs'
  | 'systems'
  | 'geometryStages'
>;

/** The prelude of a drive that ran no pre-push phases (`settleToFull`). */
const ZERO_TS_FRAME_PRELUDE: TsFramePrelude = {
  graphBindMs: 0,
  pollMs: 0,
  flushMs: 0,
  systemsMs: 0,
  systems: NO_STAGE_TIMINGS,
  geometryStages: NO_STAGE_TIMINGS,
};

/** The wasm `Full` render code: 0 = the frame's whole tile schedule drained. */
const RENDER_FULL = 0;

/** The wasm `Partial` render code: 1 = the frame timesliced and needs draining. */
const RENDER_PARTIAL = 1;

/**
 * Render budget (ms) for a drive that has no frame to share: `settleToFull`'s
 * capture loop, which renders back to back until the schedule drains.
 */
const RENDER_BUDGET_MS = 16;

/**
 * The live frame's budget (ms) for everything this engine does in one tick:
 * dirty poll, systems, delta, chrome AND the timesliced render. Rendering takes
 * what the earlier phases left. Handing render the whole 16.7 ms display
 * interval on top of them made every frame with pending tiles (pan, zoom, a
 * drag over artwork) run 20-33 ms; what remains of the interval belongs to
 * input handlers, React and the browser's compositor.
 */
export const LIVE_FRAME_BUDGET_MS = 10;

/** The least a live frame renders, so pending tiles always advance. */
export const MIN_RENDER_SLICE_MS = 2;

/** The node ids a flushed frame hands the serializer: no sentinel, no font-only ids. */
function serializedNodeIds(dirty: DirtyFlags): ReadonlySet<string> {
  return dirty.nodes.has(ALL_NODES_SENTINEL) || dirty.fontOnlyNodes?.size
    ? new Set(
        [...dirty.nodes].filter(
          (id) => id !== ALL_NODES_SENTINEL && !dirty.fontOnlyNodes?.has(id),
        ),
      )
    : dirty.nodes;
}

/** What the timesliced render may spend after `elapsedMs` of this frame's work. */
export function liveRenderBudgetMs(elapsedMs: number): number {
  return Math.max(MIN_RENDER_SLICE_MS, LIVE_FRAME_BUDGET_MS - elapsedMs);
}

/**
 * Default cap on `settleToFull`'s bounded drive loop. Comfortably larger than the
 * tile count any corpus scene schedules after a big camera jump (the spike's old
 * ad-hoc drains used 8–90 iterations); a scene that can't reach a Full frame
 * within this many drives is itself a finding (the method reports `drained=false`).
 */
const SETTLE_MAX_FRAMES = 240;

/** A drive that hands the serializer no graph changes of its own. */
const EMPTY_IDS: ReadonlySet<string> = new Set();

/**
 * Render-on-demand engine shell that drives `@repo/render-core` (Skia/Rust/WASM)
 * as the live renderer.
 *
 * It coordinates:
 *   - the `systems` + `interactions` registries registered by `setupEngine`,
 *   - interaction handlers that hit-test through the engine `SpatialIndex`,
 *   - the `DirtyTracker` poll/flush, the `RenderScheduler` state machine, and the
 *     render-on-demand wake discipline (sleep when idle, re-arm on pending work).
 *
 * The drive loop pushes delta → viewport → chrome → presence → background before
 * calling `core.render`. Scene and overlay paint data comes from the delta,
 * `ChromeProducer`, and `PresenceModifierBridge`.
 *
 * The host supplies the loaded render-core handle and GL canvas; render-core owns
 * the WebGL surface.
 */
export class RenderCoreCanvasEngine {
  get canvasAnimations() {
    return this.graphBinding.canvasAnimations;
  }
  get sceneReveal() {
    return this.graphBinding.sceneReveal;
  }
  /** Large arrivals processed hidden and revealed at once (`LandingPort`). */
  get landings() {
    return this.graphBinding.landings;
  }
  get containerLabels() {
    return this.graphBinding.containerLabels;
  }
  private context: SharedEngineContext | null = null;
  private dirtyTracker: DirtyTracker | null = null;
  private readonly plugins = new Map<string, EnginePlugin>();
  private textEditing: TextEditingShim | null = null;
  /**
   * Watches the container CSS size (ResizeObserver) AND the device pixel ratio
   * (a re-armed `(resolution: Ndppx)` media query: fires on a monitor move /
   * browser zoom that ResizeObserver misses when the CSS size stays identical),
   * calling `applyDensity` on either change. Owned by `canvasDensityWatcher`.
   */
  private densityWatcher: CanvasDensityWatcher | null = null;
  private remoteSceneProjection: RemoteSceneProjection | null = null;
  private destroyed = false;
  private presentationEpoch = 0;
  private presentationResetting = false;
  private readonly presentationListeners = new Set<() => void>();

  /**
   * Whether the current scene binding still owes its FIRST PAINTED FRAME. Armed
   * by every graph binding, `init` and each page switch, and spent by the
   * first frame whose `core.render` reports Full (the tile schedule for the
   * visible scene drained) with that binding's bulk seed applied. Until then
   * the canvas shows no document content, however ready the engine is.
   */
  private firstFramePending = true;
  private readonly firstFrameListeners = new Set<() => void>();

  /**
   * Subscribe to the first painted frame of each scene binding: called once
   * after `init` binds the active page's graph, and once more after every
   * rebind (a page switch), on the first frame whose render code is Full,
   * never on a Partial, and never while the binding's bulk seed is still
   * unapplied. A host that answers `render` at its frame boundary instead of
   * painting (an IPC host, see `RenderCoreHost.render`) reports Full there, so
   * there the signal means "the first complete frame was shipped".
   */
  public subscribeFirstFrame(listener: () => void): () => void {
    this.firstFrameListeners.add(listener);
    return () => {
      this.firstFrameListeners.delete(listener);
    };
  }

  /** Request a complete frame even if rapid Page changes coalesce to the same graph. */
  public requestFirstFrame(): void {
    this.firstFramePending = true;
    this.frameDriver.signalStateChange('state');
  }

  /**
   * Draw the current state in this turn. For a host that presents without the
   * page: its picture needs no animation frame, and the browser may first spend
   * that frame on laying out the interface around the canvas.
   *
   * Only a head start on the next frame, so it never fails its caller: the error
   * is reported as one frame's error is, and the next frame draws everything.
   */
  public paintNow(): void {
    try {
      this.frameDriver.renderImmediately();
    } catch (error) {
      reportError(error);
      // The failed frame has taken the changes it was to draw, and may have
      // noted as sent what never left.
      this.viewportPublisher.reset();
      this.markDirty('init');
    }
  }

  private notifyFirstFrameIfPainted(code: number): void {
    if (
      !this.firstFramePending ||
      code !== RENDER_FULL ||
      this.graphBinding.hasPendingBulk()
    ) {
      return;
    }
    this.firstFramePending = false;
    for (const listener of [...this.firstFrameListeners]) {
      try {
        listener();
      } catch (error) {
        console.error(
          '[RenderCoreCanvasEngine] first-frame listener threw',
          error,
        );
      }
    }
  }

  public subscribePresentationInvalidation(listener: () => void): () => void {
    this.presentationListeners.add(listener);
    return () => this.presentationListeners.delete(listener);
  }

  private invalidatePresentation(): void {
    this.presentationEpoch += 1;
    for (const listener of [...this.presentationListeners]) listener();
  }

  /** A stable live-graph capture, completed only by a native on-screen receipt. */
  public async awaitPresentedScene(signal: AbortSignal): Promise<boolean> {
    const epoch = this.presentationEpoch;
    const core = this.core;
    const graph = this.context?.state.getGraph();
    const page = this.context?.state.getActivePageId();
    let sceneChanged = false;
    const localScene = this.context?.localScene;
    const offScene = localScene?.subscribe(() => {
      sceneChanged = true;
    });
    const graphVersion = graph?.getVersion();
    const cleanup = () => {
      offScene?.();
      signal.removeEventListener('abort', cleanup);
    };
    signal.addEventListener('abort', cleanup, { once: true });
    const current = () =>
      !sceneChanged &&
      graph?.getVersion() === graphVersion &&
      !signal.aborted &&
      !this.destroyed &&
      !this.presentationResetting &&
      epoch === this.presentationEpoch &&
      core === this.core &&
      graph === this.context?.state.getGraph() &&
      page === this.context?.state.getActivePageId();
    try {
      if (!core?.awaitPresentedScene || !current()) return false;
      const present = () => this.settlePresented(SETTLE_MAX_FRAMES);
      if (!(await this.settleApplied(present)) || !current()) return false;
      await this.graphBinding.awaitPendingResourcePushes();
      if (!(await this.settleApplied(present)) || !current()) return false;
      const receipt = await core.awaitPresentedScene(signal);
      return receipt !== null && current();
    } finally {
      cleanup();
    }
  }
  /**
   * The ONE export channel this engine hands out (see `getExportChannel`).
   * render-core answers its export queue one request at a time, and the channel's
   * driver is what keeps each answer attached to the request that asked for it,
   * so a second channel over the same module would each collect takes the other
   * was owed, swapping bytes between two exports. One channel per engine keeps
   * that hand-off whole.
   */
  private exportChannel: ExportChannel | null = null;
  /**
   * The single disposer returned by `wireInputAndWakeSources`: tears down the
   * six pointer listeners AND the state/presence/token wake-source
   * subscriptions in one call. `null` until `init` wires them (so a `destroy`
   * after a partial/failed init is a safe no-op), and nulled after teardown.
   */
  private wireTeardown: (() => void) | null = null;

  private canvas: HTMLCanvasElement | null = null;
  private core: RenderCoreHost | null = null;
  /** Whether program animation is paused (`setProgramAnimation`); re-applied to a restored core. */
  private programsPaused = false;
  private readonly assetByteResolver: AssetByteResolver | null;
  /**
   * Input→paint latency, confirmed against PAINTED PIXELS rather than frame
   * boundaries: a frame boundary says the renderer finished, which is a
   * different claim from the user seeing their input.
   *
   * Armed only while a metrics sink is registered, and it reads the surface at
   * most once per rendered frame even then. Disarmed it costs a boolean test on
   * the pointer path.
   */
  private readonly latencyProbe = new InputLatencyProbe();
  /** Uninstalls {@link latencyProbe} from the module seam on destroy. */
  private uninstallLatencyProbe: (() => void) | null = null;
  /** Exact identity retained while one in-process pixel frame is timesliced. */
  private pixelFrameIdentity: InputVisualIdentity | null = null;
  private pixelFrameInProgress = false;
  private readonly geometryWork = { geometryPatches: 0, geometryPasses: 0 };
  /** A full frame cannot donate the same still-pending identity to a later frame. */
  private lastCompletedPixelInputSeq: number | null = null;
  /**
   * Registered consumer for {@link ReloadRequiredInfo} (render-core-audit P0
   * #19's deployment-skew signal). `null` ⇒ the ladder still detects + logs +
   * stops pushing deltas, it just has nobody to notify.
   */
  private reloadRequiredSink: ReloadRequiredSink | null = null;
  /**
   * STICKY hard-stop (render-core-audit P0 #19): set once the recovery ladder
   * confirms a deployment skew (a re-BULK itself failed on `Magic`/`Version`).
   * From then on `pushAndRender` skips the delta push entirely for the rest of
   * this session: resyncing can never succeed until the app reloads a
   * consistent bundle, so retrying every frame would be pure noise (and would
   * re-fire the reload prompt every frame). The canvas freezes on its
   * last-good frame instead of degrading silently.
   */
  private reloadRequired = false;
  private readonly viewportPublisher = new RenderCoreViewportPublisher({
    getCore: () => this.core,
    getCanvas: () => this.canvas,
  });
  /**
   * The pointer over the canvas, fed by its pointer events and published to
   * render-core once per frame for agent-written programs.
   */
  private readonly programPointer = new ProgramPointerTracker();
  private publishLegacyTextSources = true;
  getTextLayoutSource() {
    return this.graphBinding.textLayoutSource;
  }
  getTextLayoutMetricsProvider() {
    return this.graphBinding.textLayoutMetrics;
  }

  private readonly graphBinding = new RenderCoreGraphBinding({
    getCore: () => this.core,
    publishLegacyTextSources: () => this.publishLegacyTextSources,
    isDestroyed: () => this.destroyed,
    isReloadRequired: () => this.reloadRequired,
    // One literal for the binding's `markDirty` call sites (the delta-apply
    // recovery wake, the serializer's own and scene reveals) and for the asset
    // push's render-only wake. Splitting the attribution further is a change in
    // `RenderCoreGraphBinding`, not here.
    markDirty: () => this.markDirty('resource-push'),
    requestComposition: () => this.frameDriver.requestComposition(),
    requestRender: () => this.frameDriver.signalStateChange('resource-push'),
    markNodesDirty: (nodeIds, source) =>
      this.markNodesDirty(nodeIds, source ?? 'fonts'),
    requestSceneStreamFrame: () =>
      this.frameDriver.signalStateChange('scene-stream'),
    resetPushMemory: (scope) => this.viewportPublisher.reset(scope),
    signalReloadRequired: (code, reason) =>
      this.signalReloadRequired(code, reason),
    resolveAssetBytes: (key) => this.assetByteResolver?.(key) ?? null,
    isGeometrySettled: (ids) =>
      this.geometrySystem()?.hasDeferredWorkFor(ids) !== true,
    stagedGeometry: () => this.geometrySystem()?.stagedGeometry ?? null,
  });
  private readonly frameDriver = new RenderCoreFrameDriver({
    isDestroyed: () => this.destroyed,
    scheduleFrame: (callback) => this.core?.scheduleFrame?.(callback),
    hasPendingDirtyWork: () =>
      (this.dirtyTracker?.hasPending() ?? false) ||
      this.graphBinding.hasChromeAnimations(),
    renderCoreFrame: () => this.renderCoreFrame(),
    sampleFrameMetrics: () => {
      const core = this.core;
      const read = core?.readFrameMetrics;
      return core && read ? read.call(core) : null;
    },
    frameMetricsCapabilities: () =>
      this.core?.frameMetrics ?? IN_PROCESS_FRAME_METRICS,
    noteGpuLoopEntry: () => this.core?.gpuTiming?.noteLoopEntry?.(),
    takeLatencySamples: (rendered, tilesRerastered, visualIdentity) =>
      this.takeLatencySamples(rendered, tilesRerastered, visualIdentity),
    takeGpuTimings: () => {
      const probe = this.core?.gpuTiming;
      if (!probe) return NO_GPU_TIMINGS;
      // Drain rather than take one: a query answers a frame or two late, so
      // more than one can become ready on the same tick. Each sample carries
      // the id of the frame it timed, so the reader attributes them backwards.
      const drained: GpuFrameTiming[] = [];
      for (;;) {
        const timing = probe.takeFrameTiming();
        if (!timing) return drained;
        drained.push(timing);
      }
    },
  });

  readonly systems = new SystemLayer();
  readonly interactions = new InteractionLayer();

  /**
   * @param core   the loaded render-core handle (host injects it; the renderer
   *               package never imports the wasm).
   * @param canvas the GL canvas render-core's WebGL surface is bound to. The host
   *               sizes it (device pixels) + runs `init_gl` before calling `init`.
   * @param options engine-owned resource resolvers; released with this engine.
   */
  constructor(
    core: RenderCoreHost,
    canvas: HTMLCanvasElement,
    options: RenderCoreCanvasEngineOptions = {},
  ) {
    this.core = core;
    this.canvas = canvas;
    this.assetByteResolver = options.resolveAssetBytes ?? null;
    this.publishLegacyTextSources = options.publishLegacyTextSources ?? true;
  }

  /** Register encoded bytes in this engine's resource scope. */
  waitForImageAsset(src: string): Promise<boolean> | null {
    return this.graphBinding.waitForImageAsset(src);
  }

  registerAsset(src: string, bytes: Uint8Array): void {
    this.graphBinding.registerAsset(src, bytes);
  }

  /** The original encoded image already held by this renderer, including resolved URLs. */
  getLoadedImageBytes(src: string): Uint8Array | undefined {
    return this.graphBinding.getLoadedImageBytes(src);
  }

  init(
    container: HTMLDivElement,
    stateProvider: CanvasStateProvider,
    presence: PresenceProvider,
  ): void {
    if (this.destroyed) return;
    const canvas = this.canvas;
    const core = this.core;
    if (!canvas || !core) return;

    this.viewportPublisher.setDevicePixelRatio(window.devicePixelRatio || 1);

    // The DOM canvas can already have the expected dimensions before init while
    // the injected native surface still has its full-window bootstrap size.
    // Track the size synchronized with render-core independently so the first
    // application always reaches the host, then subsequent unchanged observer
    // notifications stay idempotent.
    let surfaceWidth: number | null = null;
    let surfaceHeight: number | null = null;
    let surfaceResizeAttempt = 0;

    const syncSurfaceSize = (pixels?: ResizeObserverSize): void => {
      if (!this.canvas || this.destroyed) return;
      this.viewportPublisher.setDevicePixelRatio(window.devicePixelRatio || 1);
      const { width: w, height: h } = canvasPixelSize(container, pixels);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      if (surfaceWidth === w && surfaceHeight === h) return;
      // Re-wrap Skia's on-screen surface even when the DOM canvas was already
      // correctly sized. Native Metal starts at the whole-window size, whereas
      // this container can occupy only part of that window.
      surfaceWidth = w;
      surfaceHeight = h;
      const attempt = ++surfaceResizeAttempt;
      const acknowledge = (status: number | void): void => {
        // Coalesced native requests can share a reply. Only the latest request
        // can invalidate the remembered size; pending duplicates stay bounded.
        if (attempt !== surfaceResizeAttempt || this.destroyed) return;
        if (status !== undefined && status !== 0) {
          surfaceWidth = null;
          surfaceHeight = null;
        }
      };
      const result = core.resizeSurface?.(w, h);
      if (result instanceof Promise) void result.then(acknowledge);
      else acknowledge(result);
    };

    // Keep the backing store in step with the container AND display density,
    // then repaint synchronously this iteration. Re-read dpr on every
    // application (A#4).
    let density = window.devicePixelRatio || 1;
    const applyDensity = (pixels?: ResizeObserverSize): void => {
      syncSurfaceSize(pixels);
      if (density !== (window.devicePixelRatio || 1)) {
        density = window.devicePixelRatio || 1;
        // The camera stays; the device pixels it rests on are new ones.
        stateProvider.refreshViewportDensity?.();
      }
      // A resize changes the screen size the poll reads: signal it (7f.2).
      // Signal WITHOUT arming: this path drives its own frame right away, and
      // only then re-arms the loop (credited to the same source).
      this.frameDriver.signalStateChange('surface-resize', false);
      this.frameDriver.renderImmediately();
      this.frameDriver.wake('surface-resize');
    };
    // Initial host synchronization is required independently of whether the DOM
    // canvas attributes already equal the container's physical dimensions.
    syncSurfaceSize();
    // The watcher fires `applyDensity` on a CSS-size change (ResizeObserver) AND
    // on a device-pixel-ratio change (a re-armed resolution media query; a
    // monitor move / browser zoom that ResizeObserver misses when the CSS size
    // stays identical, leaving the canvas at the old density and the browser
    // upscaling the whole frame: uniform blur on every node kind).
    this.densityWatcher = installCanvasDensityWatcher(
      container,
      applyDensity,
      'device-pixel-content-box',
    );

    // Attribute every whole-scene resync, including direct tracker requests
    // that do not pass through markDirty.
    this.dirtyTracker = new DirtyTracker(stateProvider, presence, (source) =>
      this.frameDriver.noteFullResync(source),
    );

    // The interaction layer reports pointer input through a module seam rather
    // than an engine reference, because every handler reaches it. One engine
    // owns the seam at a time; `destroy` gives it back.
    this.uninstallLatencyProbe?.();
    this.latencyProbe.setResolutionNotifier(() =>
      this.frameDriver.wake('request-render'),
    );
    this.uninstallLatencyProbe = installInputLatencyProbe(
      canvas,
      this.latencyProbe,
      core,
    );

    // The push-path signal behind `ctx.requestRender` AND every wake-source
    // subscription: signal a state change so the next frame re-diffs (7f.2).
    // Each caller names itself, so a frame records which of them ran it.
    const signal = (source: WakeSource): void => {
      this.frameDriver.signalStateChange(source);
    };
    const requestRender = (): void => signal('request-render');

    // Assemble the render-agnostic context (keyboard, world-transform cache,
    // spatial index, overlay LocalScene, text-editing shim, lodFlags) out of
    // line: the shell keeps only its frame-loop driver.
    this.context = buildEngineContext({
      canvas,
      interactionSurface: container,
      cameraGesturePreview: core.cameraGesturePreview,
      state: stateProvider,
      presence,
      dirtyTracker: this.dirtyTracker,
      plugins: this.plugins,
      requestRender,
      getTextLayoutMetricsProvider: () => this.getTextLayoutMetricsProvider(),
    });
    // Keep the concrete shim reference the driver tears down in `destroy`.
    this.textEditing = this.context.textEditing;
    this.context.staging = this.graphBinding.staging;
    this.context.landings = this.graphBinding.landings;

    const ctx = this.context;

    // Bind the render-core scene pipeline to the active page's graph.
    this.graphBinding.initialize(
      ctx,
      stateProvider.getGraph() as unknown as SceneGraph,
    );

    // render-core paints from delta + chrome + presence. Systems and interactions
    // supply state and input behavior around that paint path.
    this.systems.initAll(this.context);
    this.interactions.initAll(this.context);

    for (const layer of [this.systems, this.interactions]) {
      for (const plugin of layer.getPlugins()) {
        this.plugins.set(plugin.name, plugin);
      }
    }

    // Container-label click-to-select: `SelectionHandler` resolves
    // `getPlugin('containerLabels').hitTestLabel` to select a frame/section by
    // clicking its name label. The label-layout owner (`ChromeProducer`) answers
    // the hit test. Registered as
    // the same-named provider so the shared handler needs no engine-specific branch.
    const labelHitProvider: EnginePlugin & ContainerLabelHitProvider = {
      name: 'containerLabels',
      init: () => {},
      destroy: () => {},
      hitTestLabel: (x, y) => this.graphBinding.hitTestLabel(x, y),
      hitTestWorkingIndicator: (x, y) =>
        this.graphBinding.hitTestWorkingIndicator(x, y),
    };
    this.plugins.set('containerLabels', labelHitProvider);

    // Attach pointer input + subscribe the wake sources out of line. The single
    // disposer returned tears down every listener + subscription in `destroy`
    // (no inline re-list of the same six listeners there). `wake` is the SAME
    // push-path signal `ctx.requestRender` uses.
    this.wireTeardown = wireInputAndWakeSources({
      canvas,
      state: stateProvider,
      presence,
      onPointerDown: this.onPointerDown,
      onPointerMove: this.onPointer,
      onPointerUp: this.onPointerUp,
      onPointerLeave: this.onPointerLeave,
      pointer: this.programPointer,
      onProgramPointerChange: this.onProgramPointerChange,
      wake: signal,
    });

    this.remoteSceneProjection = new RemoteSceneProjection(
      stateProvider,
      presence,
      this.context.localScene,
      (ids) => {
        this.context?.worldTransformCache.clear();
        for (const id of ids) this.dirtyTracker?.markNode(id);
        signal('presence');
      },
      new SceneGeometryProjection({
        getTextLayoutMetrics: () => this.getTextLayoutMetricsProvider(),
      }),
    );
    this.dirtyTracker.markAll('init');
    this.frameDriver.signalStateChange('init');
  }

  private onPointerDown = (e: PointerEvent): void => {
    devTrace('pointer.raw-down', () => ({
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      clientX: e.clientX,
      clientY: e.clientY,
      button: e.button,
      buttons: e.buttons,
      isPrimary: e.isPrimary,
      hadCapture: this.canvas!.hasPointerCapture(e.pointerId),
    }));
    this.canvas!.setPointerCapture(e.pointerId);
    devTrace('pointer.capture-set', () => ({
      pointerId: e.pointerId,
      hasCapture: this.canvas!.hasPointerCapture(e.pointerId),
    }));
    this.interactions.route(e, this.canvas!);
  };

  private onPointer = (e: PointerEvent): void => {
    this.interactions.route(e, this.canvas!);
  };

  private onPointerUp = (e: PointerEvent): void => {
    devTrace('pointer.raw-up', () => ({
      eventType: e.type,
      pointerId: e.pointerId,
      clientX: e.clientX,
      clientY: e.clientY,
      button: e.button,
      buttons: e.buttons,
      hadCapture: this.canvas!.hasPointerCapture(e.pointerId),
    }));
    this.interactions.route(e, this.canvas!);
    const canvas = this.canvas!;
    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
      devTrace('pointer.capture-released', () => ({
        pointerId: e.pointerId,
        hasCapture: canvas.hasPointerCapture(e.pointerId),
      }));
    }
  };

  /**
   * A pointer change reaches render-core with the next frame. Only wake the
   * loop for it when render-core reported a pointer-reading program on screen:
   * otherwise nothing would repaint, and a pointer moving over a still canvas
   * must not cost frames. A document whose render-core holds no program at
   * all is answered here, without asking the host.
   */
  private onProgramPointerChange = (): void => {
    if (!this.graphBinding.hasRegisteredPrograms()) return;
    if (this.core?.programPointerLive?.()) {
      this.frameDriver.signalStateChange('program-pointer');
    }
  };

  private onPointerLeave = (): void => {
    this.context
      ?.getPlugin<{ clearPointerHover?(): void }>('selection')
      ?.clearPointerHover?.();
    const state = this.context?.state;
    if (state && state.getSelection().hoveredTarget !== null) {
      state.setHovered(null);
    }
  };

  /**
   * One drive pass. Order: rebind overlay → poll/flush dirty → systems.update →
   * (re-bulk on page switch / first frame, else incremental) delta → viewport →
   * chrome → presence → background → `core.render`.
   */
  private renderCoreFrame(): RenderCoreFrameResult {
    if (
      !this.dirtyTracker ||
      !this.context ||
      !this.core ||
      !this.graphBinding.isReady()
    ) {
      return { rendered: false, partial: false, visualIdentity: null };
    }
    const core = this.core;

    // While the WebGL context is lost, render() is a silent no-op: skip the
    // whole frame so the loop doesn't spin no-ops (mirrors the spike).
    if (core.isContextLost()) {
      return { rendered: false, partial: false, visualIdentity: null };
    }

    // DEV-tools profiler: read the clock only while a sink is registered. The
    // whole frame is bracketed now, not just the push sequence: the four
    // phases below ran on every frame all along and were timed on none of them,
    // so their cost landed in the remainder the overlay labelled the browser's.
    const timing = this.frameDriver.isMetricsEnabled();
    const mark = (): number => (timing ? performance.now() : 0);
    const tFrameStart = mark();
    // Unconditional: the render budget is what this frame's work leaves.
    const frameStartedAt = performance.now();

    // PAGE-SWITCH HANDSHAKE: the active graph reference changed (the scene-store
    // shim re-pointed). Rebind the serializer/bridge to the new graph + arm a
    // bulk re-seed BEFORE the dirty poll, so the DirtyTracker's own `'__all__'`
    // on the new graph lands against a fresh, correctly-bound serializer.
    const graphChanged = this.bindLiveGraph();
    const tGraphBound = mark();

    // WAKE-LOOP IN THE JS SHELL (7f.2): the wake sources push a change signal,
    // so re-diff the full provider state ONLY when a signal is pending. A frame
    // that wakes purely to drain a timesliced (Partial) core render (nothing in
    // the provider changed) skips the redundant poll. `flush()` still runs so
    // any externally-marked nodes (markNode/markAll, which queue without a poll)
    // are drained and rendered.
    const stateDirtySignaled = this.frameDriver.consumeStateDirtySignal();
    if (graphChanged || stateDirtySignaled) {
      this.dirtyTracker.poll();
    }
    const tPolled = mark();
    // Large arrivals are staged here, where every consumer learns what changed.
    const dirty = this.graphBinding.admitArrivals(this.dirtyTracker.flush());
    const tFlushed = mark();

    const shouldRun = this.frameDriver.shouldRun(
      dirty.isEmpty,
      this.dirtyTracker.hasPending() || this.graphBinding.hasChromeAnimations(),
    );
    if (!shouldRun)
      return { rendered: false, partial: false, visualIdentity: null };

    const systems: StageTiming[] = [];
    if (!dirty.isEmpty) {
      // Systems run first (LOD flags, spatial index, viewport sink, auto-layout)
      // so their per-frame derived state is current before the delta serializes.
      // Bracketed per system when profiling: a single "systems" number can only
      // say the pass is slow, and the pass contains the geometry fixpoint.
      this.geometrySystem()?.setMeasureStages(timing);
      this.systems.update(dirty, timing ? systems : undefined);
    }
    const tSystems = mark();

    // SHARED-DRAIN HANDOFF (the text-edit-no-repaint fix): the `DirtyTracker`'s
    // `poll()` above ALREADY drained `graph.getRecentNodeChanges()` (a
    // drain-once accumulator). If the serializer re-pulled it inside
    // `serializeIncremental`, it would get an EMPTY set and silently drop every
    // committed edit. So hand the tracker's flushed node-id set to the
    // serializer instead. The `'__all__'` full-sync sentinel is NOT a node id.
    // It means "re-diff everything", but the REAL changed ids the tracker
    // captured this poll travel alongside it in `dirty.nodes`, so strip the
    // sentinel and pass the rest. (A page switch, the only case needing a true
    // bulk re-seed, already armed `needsBulk` via `bindGraph` BEFORE the poll,
    // so it never relies on this path.) A `markAll()` with no graph edit yields
    // an empty incremental, which is correct. Nothing in the committed scene
    // changed, only LOD/derived state the systems already recomputed.
    const changedNodeIds = serializedNodeIds(dirty);

    // Push delta → viewport → chrome → presence → background → render. Factored
    // into `pushAndRender` so the deterministic `settleToFull` capture affordance
    // shares the EXACT same per-frame work (no second, drifting code path).
    const counters = this.takeTsCounters();
    const prelude: TsFramePrelude | undefined = timing
      ? {
          graphBindMs: tGraphBound - tFrameStart,
          pollMs: tPolled - tGraphBound,
          flushMs: tFlushed - tPolled,
          // The whole pass, from the marks, not Σ of the brackets. The two
          // differ by the loop itself and by the profiler's own clock reads,
          // and `totalMs` claims to span the frame, so the phase gets the
          // wider number and the per-system split gets the narrower ones.
          systemsMs: tSystems - tFlushed,
          systems,
          geometryStages: counters.geometryStages,
        }
      : undefined;
    const visualIdentity = this.claimPixelFrameIdentity();
    const result = this.pushAndRender(
      performance.now(),
      changedNodeIds,
      dirty,
      prelude,
      frameStartedAt,
    );
    const partial = result.code === RENDER_PARTIAL;
    if (partial) {
      this.pixelFrameInProgress = true;
      this.pixelFrameIdentity = visualIdentity;
    } else {
      this.pixelFrameInProgress = false;
      this.pixelFrameIdentity = null;
      if (visualIdentity) {
        this.lastCompletedPixelInputSeq = visualIdentity.inputSeq;
      }
    }
    return {
      rendered: true,
      partial,
      animationDemand: this.core?.needsAnimationFrame?.() ?? false,
      visualIdentity,
      tsEngine: result.tsEngine,
      tsCounters: counters.counters,
    };
  }

  /** Claim once at the synchronous pixel render boundary, never on native IPC. */
  private claimPixelFrameIdentity(): InputVisualIdentity | null {
    if (this.pixelFrameInProgress) return this.pixelFrameIdentity;
    if (
      !this.latencyProbe.isEnabled() ||
      !this.latencyProbe.hasPixelSampler()
    ) {
      return null;
    }
    const latest = this.latencyProbe.latestPendingIdentity();
    if (!latest || latest.inputSeq === this.lastCompletedPixelInputSeq) {
      return null;
    }
    return this.latencyProbe.claimLatestPendingIdentity();
  }

  /**
   * What the systems have done since this engine started, whether or not a
   * metrics sink is listening. A caller reads the difference around the work
   * it measures.
   */
  readWorkTotals(): EngineWorkTotals {
    return {
      ...this.geometryWork,
      instanceTreeWalks: this.context?.instanceTrees?.misses ?? 0,
    };
  }

  /** The registered geometry system, when the composition root registered one. */
  private geometrySystem(): SceneGeometrySystem | null {
    const plugin = this.plugins.get(SCENE_GEOMETRY_SYSTEM_NAME);
    return plugin instanceof SceneGeometrySystem ? plugin : null;
  }

  /**
   * Drain this frame's TS-engine counters, and the geometry fixpoint's stage
   * split, which arrives on the same drain because it is measured in the same
   * place.
   *
   * Unconditional, and not gated on a registered metrics sink: the counters are
   * three integers a system already computed, so reading them costs nothing,
   * and the drain is what keeps the next frame's numbers its own. The stage
   * list is empty unless the system was asked to measure.
   */
  private takeTsCounters(): {
    counters: TsEngineCounters;
    geometryStages: readonly StageTiming[];
  } {
    const geometry = this.geometrySystem();
    if (!geometry) {
      return {
        counters: ZERO_TS_ENGINE_COUNTERS,
        geometryStages: NO_STAGE_TIMINGS,
      };
    }
    const stats = geometry.takeFrameStats();
    this.geometryWork.geometryPatches += stats.patches;
    this.geometryWork.geometryPasses += stats.passes;
    return {
      counters: {
        geometryPatches: stats.patches,
        geometryPasses: stats.passes,
        geometryNonConvergence: stats.nonConvergence,
      },
      geometryStages: stats.stages,
    };
  }

  /**
   * Register (or clear with `null`) the DEV-tools per-frame metrics sink. While a
   * sink is set, each live frame reads render-core's last-frame snapshot
   * and calls the sink with it plus the sample timestamp + rAF inter-frame delta.
   * No-op / zero-cost when cleared. The client product wires the profiler overlay
   * through this: the renderer package never imports the overlay.
   */
  public setFrameMetricsSink(sink: FrameMetricsSink | null): void {
    this.frameDriver.setMetricsSink(
      sink,
      import.meta.env.DEV && this.core !== null,
    );
    // The latency probe follows the sink: it reads the drawing buffer, which is
    // real work, so it runs while somebody is watching and not otherwise.
    const core = this.core;
    // Build policy belongs to the profiler owner, not to shared operation
    // counters also imported by server-side geometry consumers.
    setInteractionCostRecording(
      import.meta.env.DEV && sink !== null && core !== null,
    );
    if (sink && core) {
      if (getInputLatencyHostPixelReadbackCapability(core) !== 'sync') {
        this.latencyProbe.setPixelSampler(null);
        this.latencyProbe.setEnabled(true);
        return;
      }
      // `samplePixel` may be async on an IPC host; the probe needs the answer
      // inside the turn that rendered, because the drawing buffer is not
      // preserved. A promise is therefore not a sample. It is discarded, and
      // that host reports the read as unreadable rather than inventing a number
      // it cannot stand behind.
      this.latencyProbe.setPixelSampler((x, y) => {
        const pixel = core.samplePixel(x, y);
        return pixel instanceof Promise ? null : pixel;
      });
      this.latencyProbe.setEnabled(true);
    } else {
      this.latencyProbe.setEnabled(false);
      this.latencyProbe.setPixelSampler(null);
    }
  }

  /**
   * Register (or clear with `null`) the render-core-audit P0 #19 reload-required
   * consumer. Fires AT MOST ONCE per session (`reloadRequired` is sticky; see
   * that field's doc), the moment the recovery ladder confirms a deployment
   * skew. The renderer package never triggers browser navigation itself
   * (`RenderCoreCanvasEngine` has no DOM-reload side effect anywhere in it);
   * the client product decides how to act: show a "please reload" banner,
   * auto-reload after a delay, whatever fits the product. If no sink is
   * registered when the skew is detected, the engine still stops pushing
   * deltas (the hard stop is unconditional); only the NOTIFICATION is optional.
   */
  public setReloadRequiredSink(sink: ReloadRequiredSink | null): void {
    this.reloadRequiredSink = sink;
  }

  /**
   * One push-and-render pass: serialize the scene delta (bulk on first
   * frame/page-switch/restore, else incremental), push viewport + chrome +
   * presence + background, then `core.render(now, budget)`. Returns the render
   * code (0 Full / 1 Partial / -1 uninit / -2 background not supplied). Shared
   * by the live frame loop and `settleToFull`. `now` is forwarded to `render`
   * verbatim: the core
   * ignores it for budget timing (it measures the budget off its own internal
   * monotonic clock), so a synthetic monotonic `now` from `settleToFull` is
   * indistinguishable from `performance.now()` here.
   */
  private pushAndRender(
    now: number,
    changedNodeIds?: ReadonlySet<string>,
    dirty?: DirtyFlags,
    prelude?: TsFramePrelude,
    /** The live frame's start; absent on a drive with no display frame. */
    frameStartedAt?: number,
  ): { code: number; tsEngine?: TsEngineTiming } {
    const core = this.core;
    if (!core || !this.graphBinding.isReady() || !this.context) {
      return { code: -1 };
    }

    // DEV-tools profiler: time each TS-engine stage only when a metrics sink is
    // registered; production / no-overlay sessions skip every `performance.now()`
    // and write the zero timing once. `mark()` returns the current high-res clock
    // when timing is on, else `0` (the deltas collapse to 0). This keeps the live
    // render hot path free of the profiler when nobody's watching.
    const timing = this.frameDriver.isMetricsEnabled();
    const mark = (): number => (timing ? performance.now() : 0);

    // ── Scene delta ──────────────────────────────────────────────────────────
    // A bulk re-seed on the first frame / page switch / restore; otherwise the
    // incremental dirty-pull (overlay-aware inside the serializer). `changedNodeIds`
    // is the `DirtyTracker`'s already-flushed set (the live loop owns the drain);
    // when absent (the `settleToFull` capture drive), the serializer drains the
    // graph itself.
    //
    // STATUS-CODE RECOVERY LADDER (render-core-audit P0 #19): once the sticky
    // `reloadRequired` hard stop has fired, no more deltas are pushed for the
    // rest of this session; see that field's doc. Otherwise every push routes
    // through `applyDeltaWithRecovery`, which logs + attempts exactly one
    // re-BULK on a rejected buffer; `needsBulk` bookkeeping here reflects the
    // FINAL status so a still-unresolved failure retries naturally next frame
    // instead of silently reverting to (possibly stale) incremental pushes.
    const t0 = mark();
    // While render-core is still painting what it holds (the last render was
    // partial), a page streaming in waits: the visible canvas finishes first.
    this.graphBinding.pushDelta(
      changedNodeIds,
      dirty,
      !this.pixelFrameInProgress,
    );
    const t1 = mark();

    // ── Viewport ─────────────────────────────────────────────────────────────
    // The ViewportManager system pushes the camera via this engine's render-core
    // sink (the host registers `new ViewportManager(engine.viewportSink)`), which
    // runs inside `systems.update`. We push once more explicitly to cover a
    // drain frame (empty dirty, corePartialPending) where systems didn't run, so
    // the camera is always current for the timesliced continuation.
    this.pushViewport();
    const t2 = mark();

    // ── Chrome ───────────────────────────────────────────────────────────────
    // `dirty` lets the producer cache its one O(scene) piece (container labels) and
    // recompute it only on a label-relevant change; `undefined` (the `settleToFull`
    // capture path) forces a recompute. The bounded chrome stays per-frame.
    const chrome = this.graphBinding.serializeChrome(dirty);
    if (chrome) this.viewportPublisher.publishChrome(chrome);
    const t3 = mark();

    // ── Presence (gesture overlays) ──────────────────────────────────────────
    this.graphBinding.applyPresence(this.context.presence.getLocalPresence());
    const t4 = mark();

    // ── Background ───────────────────────────────────────────────────────────
    // A live canvas-background gesture (the `gesture/canvasBackground` keyed
    // awareness slot, written by the panel scrub) overrides the committed theme
    // for the duration of the drag: same overlay channel the chrome/node
    // previews use, so the background previews live and commits once on release.
    const theme = this.context.state.getTheme();
    const bgOverride = readCanvasBackgroundGesture(this.context.presence);
    const background = bgOverride
      ? cssToRgb24(bgOverride.color)
      : theme.background;
    const backgroundPattern = bgOverride
      ? bgOverride.pattern
      : theme.backgroundPattern;
    const pattern = backgroundPattern === 'plain' ? 1 : 0;
    this.viewportPublisher.publishBackground(
      background,
      theme.dotColor,
      pattern,
    );
    // ── Program pointer ──────────────────────────────────────────────────────
    // Derived from the live camera, so a pan under a still pointer moves it in
    // world space too. Only a document with programs has anyone to read it.
    if (this.graphBinding.hasRegisteredPrograms()) {
      this.viewportPublisher.publishProgramPointer(
        this.programPointer.sample(this.context.state.getViewport()),
      );
    }
    const t5 = mark();

    // Capture the per-stage TS-engine timing for the profiler's frame-budget
    // split. `emitFrameMetrics` reads it right after `core.render` returns.
    let tsEngine: TsEngineTiming | undefined;
    if (timing) {
      const serializeMs = t1 - t0;
      const viewportMs = t2 - t1;
      const chromeMs = t3 - t2;
      const presenceMs = t4 - t3;
      const backgroundMs = t5 - t4;
      // The prelude is absent on the `settleToFull` capture drive, which does
      // not run the pre-push phases at all: zeros there are the truth, not a
      // gap.
      const pre = prelude ?? ZERO_TS_FRAME_PRELUDE;
      tsEngine = {
        ...pre,
        serializeMs,
        viewportMs,
        chromeMs,
        presenceMs,
        backgroundMs,
        totalMs:
          pre.graphBindMs +
          pre.pollMs +
          pre.flushMs +
          pre.systemsMs +
          serializeMs +
          viewportMs +
          chromeMs +
          presenceMs +
          backgroundMs,
      };
    }

    // ── Render ───────────────────────────────────────────────────────────────
    const budgetMs =
      frameStartedAt === undefined
        ? RENDER_BUDGET_MS
        : liveRenderBudgetMs(performance.now() - frameStartedAt);
    const code = core.render(now, budgetMs);
    this.notifyFirstFrameIfPainted(code);
    if (code >= 0 && core.textLayoutSnapshotAvailability !== 'async-cache') {
      notifyTextLayoutSnapshotGeneration();
    }
    return { code, tsEngine };
  }

  /**
   * Fire the reload-required sink at most ONCE per session (sticky:
   * `reloadRequired` never resets) and flip the hard-stop flag `pushAndRender`
   * checks before every future delta push. See {@link setReloadRequiredSink}
   * and the `reloadRequired` field doc for the full contract.
   */
  /**
   * Resolve whatever the latency probe saw on this tick.
   *
   * Called from the frame path so the surface read happens INSIDE the turn that
   * rendered: the drawing buffer is not preserved, and a read one task later
   * reads black rather than the frame.
   */
  private takeLatencySamples(
    rendered: boolean,
    tilesRerastered: number,
    visualIdentity: InputVisualIdentity | null,
  ): readonly InputLatencySample[] {
    if (!this.latencyProbe.isEnabled()) return NO_LATENCY_SAMPLES;
    return this.latencyProbe.onFrame({
      rendered,
      tilesRerastered,
      nowMs: performance.now(),
      visualIdentity,
    });
  }

  private signalReloadRequired(code: number, reason: string): void {
    if (this.reloadRequired) return;
    this.reloadRequired = true;
    this.reloadRequiredSink?.({ code, reason });
  }

  /**
   * DETERMINISTIC drain-to-Full settle (test/capture affordance: NOT part of the
   * live render-on-demand loop). Synchronously drives the render pipeline in a
   * bounded loop until `core.render` returns Full (`0`), the whole tile schedule
   * drained, or `maxFrames` is hit. Returns whether it fully drained.
   *
   * WHY: the normal loop is render-on-demand + TIMESLICED; a frame whose tile
   * schedule doesn't fit the per-frame budget returns Partial and re-arms rAF to
   * continue next frame. Under a throttled rAF (Playwright, a backgrounded tab) a
   * capture taken before the schedule drains lands on a half-painted frame, so the
   * SSIM corpus's absolute numbers are NOISY. This method bypasses the rAF
   * dependency: it repeats the SAME per-frame push-and-render work back-to-back,
   * with no rAF in between, until the frame is Full, so a capture afterwards sits
   * on a fully-painted framebuffer.
   *
   * IN-PROCESS ONLY, by construction. `core.render` reports a drained schedule
   * because the WASM host paints inside that call. An IPC host answers the frame
   * boundary, not the schedule, and always reports Full, so this loop settles
   * after one pass there and the guarantee it exists to give is a WASM-host
   * guarantee (see `RenderCoreHost.render`).
   *
   * It leaves the frame request, `corePartialPending` and `scheduler` alone, so the natural
   * frame-pacing the flip gate's 9d axis measures is unaffected. This is an
   * explicit, opt-in capture step, never run by the engine itself.
   *
   * `now` is advanced by `RENDER_BUDGET_MS` per drive so the argument is
   * monotonically increasing (the core ignores it for budget timing (it
   * timeslices off its own internal monotonic clock) but a monotonic argument
   * keeps the contract honest and future-proofs any animation-timing use).
   *
   * @param maxFrames bound on the drive loop (default {@link SETTLE_MAX_FRAMES}).
   * @returns `true` if a Full frame was reached within the cap, `false` otherwise
   *          (a scene that can't drain in `maxFrames` is itself a finding).
   */
  public settleToFull(maxFrames: number = SETTLE_MAX_FRAMES): boolean {
    return this.settle(maxFrames, () => this.graphBinding.completeLandings());
  }

  /** `settleToFull`, completing the landings `completeLandings` brings in. */
  private settle(maxFrames: number, completeLandings: () => void): boolean {
    if (!this.core || !this.graphBinding.isReady() || !this.context)
      return false;
    // A lost context can never paint: report not-drained without spinning.
    if (this.core.isContextLost()) return false;
    const geometry = this.geometrySystem();
    const drive = () => this.driveSettle(maxFrames, completeLandings);
    return geometry ? geometry.settleOwedText(drive) : drive();
  }

  private driveSettle(
    maxFrames: number,
    completeLandings: () => void,
  ): boolean {
    if (!this.core) return false;

    let now = performance.now();
    for (let i = 0; i < maxFrames; i++) {
      // A settled frame shows the whole page: staged arrivals reach the systems
      // before the wire, then a page still streaming in is finished.
      this.bindLiveGraph();
      completeLandings();
      const pass = this.settleSystemsPass();
      this.graphBinding.completeSceneStream();
      const { code } = this.pushAndRender(now, pass?.changed, pass?.dirty);
      now += RENDER_BUDGET_MS;
      if (
        code === RENDER_FULL &&
        !this.graphBinding.hasDeferredScene() &&
        !this.owesGeometry()
      )
        return true;
      // A negative (uninit) code can never become Full by re-driving: bail.
      if (code < 0) return false;
      // Images prepared off the render thread cannot arrive while this task
      // runs: `settleApplied` waits for them and drives again.
      if (this.core.preparingImages) return false;
    }
    return false;
  }

  /**
   * Drain what the live loop has pushed, for a presentation receipt: it
   * projects, admits, lands and measures nothing of its own.
   */
  private settlePresented(maxFrames: number): boolean {
    if (!this.core || !this.graphBinding.isReady() || !this.context)
      return false;
    if (this.core.isContextLost()) return false;
    let now = performance.now();
    for (let i = 0; i < maxFrames; i++) {
      this.graphBinding.completeSceneStream();
      const { code } = this.pushAndRender(now, EMPTY_IDS);
      now += RENDER_BUDGET_MS;
      if (code === RENDER_FULL && !this.graphBinding.hasDeferredScene())
        return true;
      if (code < 0) return false;
      if (this.core.preparingImages) return false;
    }
    return false;
  }

  /** Whether projection still owes text it will measure on later frames. */
  private owesGeometry(): boolean {
    if (this.context?.state.canProjectDerivedGeometry?.() === false)
      return false;
    return this.geometrySystem()?.hasDeferredWork() === true;
  }

  /** Bind the active page's graph (and the LocalScene); true on a switch. */
  private bindLiveGraph(): boolean {
    if (!this.context) return false;
    const liveGraph = this.context.state.getGraph() as unknown as SceneGraph;
    const graphChanged = this.graphBinding.ensureGraph(liveGraph);
    if (graphChanged) {
      this.core?.beginSceneReplacement?.();
      this.firstFramePending = true;
    }
    return graphChanged;
  }

  /**
   * A live frame's dirty pass for `settleToFull`: poll, flush and run the
   * systems, so what is pushed carries projected geometry. Only an open
   * scope's claims are staged; a landing its writer holds stays apart.
   */
  private settleSystemsPass(): {
    changed: ReadonlySet<string>;
    dirty: DirtyFlags;
  } | null {
    const tracker = this.dirtyTracker;
    if (!tracker || !this.context) return null;
    tracker.poll();
    const dirty = this.graphBinding.admitArrivals(tracker.flush(), 'claimed');
    if (!dirty.isEmpty) this.systems.update(dirty);
    return { changed: serializedNodeIds(dirty), dirty };
  }

  /**
   * Drain the visible frame and wait for every native `applyDeltas` IPC
   * acknowledgement produced by that drain. A late rejection arms a bulk;
   * drive once more so success means the acknowledged host state matches the
   * current scene rather than merely accepting the optimistic TS frame.
   */
  public settleToFullApplied(
    maxFrames: number = SETTLE_MAX_FRAMES,
  ): Promise<boolean> {
    return this.settleApplied(() => this.settleToFull(maxFrames));
  }

  /**
   * Run `drive`, then wait for the native acknowledgement of what it pushed.
   * While images are prepared off the render thread, wait for them and drive
   * again: each round lands every job the last one handed over (an image, then
   * the detail its zoom needs), so a page of many images settles over as many
   * rounds as the drive's own frame cap allows. A host whose preparation is
   * not coming fails the settle.
   */
  private async settleApplied(drive: () => boolean): Promise<boolean> {
    let imageRounds = 0;
    for (let pass = 0; pass < 3;) {
      const drained = drive();
      await this.graphBinding.awaitPendingDeltaApplications();
      if (this.destroyed || this.reloadRequired) return false;
      const core = this.core;
      if (
        !drained &&
        core?.preparingImages &&
        core.awaitImagePreparation &&
        imageRounds < SETTLE_MAX_FRAMES
      ) {
        imageRounds += 1;
        const answered = await core.awaitImagePreparation();
        if (!answered || this.destroyed || this.reloadRequired) return false;
        continue;
      }
      pass += 1;
      if (this.graphBinding.hasPendingBulk()) continue;
      return drained;
    }
    return false;
  }

  /** Freeze input and wait for all interaction work started before reset. */
  public beginReset(): Promise<void> {
    this.autoLayoutPreview.clearPreview();
    this.presentationResetting = true;
    this.invalidatePresentation();
    return this.interactions.beginReset();
  }

  /** Re-enable input after the app-side reset transaction has settled. */
  public endReset(): void {
    this.interactions.endReset();
    this.presentationResetting = false;
    this.invalidatePresentation();
  }

  /** Push the camera into render-core from the current viewport + canvas size. */
  pushViewport(): void {
    if (!this.core || !this.canvas || !this.context) return;
    const { x, y, scale } = this.context.state.getViewport();
    this.viewportPublisher.publishCamera(x, y, scale);
  }

  /**
   * The render-core viewport SINK for `ViewportManager`. The host registers
   * `new ViewportManager(engine.viewportSink)` so viewport changes push
   * `set_viewport` here.
   * Closes over the canvas size + dpr; the system supplies the camera triple.
   */
  get viewportSink(): (x: number, y: number, scale: number) => void {
    return (x, y, scale) => this.viewportPublisher.publishCamera(x, y, scale);
  }

  public getLocalScene(): LocalScene | null {
    return this.context?.localScene ?? null;
  }

  /** Prepare the live scene and its resources before render-core pins a snapshot. */
  private async prepareExport(
    signal: AbortSignal,
    nodeId?: string,
    region?: ExportRegionOptions,
  ): Promise<() => void> {
    const core = this.core;
    const graph = this.context?.state.getGraph();
    const page = this.context?.state.getActivePageId();
    const live = () =>
      !signal.aborted &&
      !this.destroyed &&
      !this.reloadRequired &&
      !this.presentationResetting &&
      core === this.core &&
      graph === this.context?.state.getGraph() &&
      page === this.context?.state.getActivePageId();
    if (!live() || !(await this.settleToFullApplied()) || !live())
      throw new Error('export scene unavailable or changed during preparation');

    // Settling may publish derived state. The resource wait protects the scene
    // it produced, including edits in the microtask immediately before submit.
    const version = graph?.getVersion();
    const resources = this.graphBinding.exportResourceGeneration();
    let sceneChanged = false;
    const unsubscribe = this.context?.localScene.subscribe(() => {
      sceneChanged = true;
    });
    const cleanup = () => {
      unsubscribe?.();
      signal.removeEventListener('abort', cleanup);
    };
    signal.addEventListener('abort', cleanup, { once: true });
    const current = () =>
      live() &&
      !sceneChanged &&
      graph?.getVersion() === version &&
      resources === this.graphBinding.exportResourceGeneration();
    try {
      await this.graphBinding.awaitPendingResourcePushes(nodeId, region);
      if (!current())
        throw new Error('export scene changed during resource preparation');
      return () => {
        if (!current())
          throw new Error('export scene changed before admission');
      };
    } catch (error) {
      cleanup();
      throw error;
    }
  }

  /**
   * The render-core RASTER-EXPORT channel (X2 → Phase-7 export layer E). Returns
   * a stable {@link ExportChannel} over THIS engine's wasm export exports, whose
   * `exportNode` resolves the interned node id against the LIVE delta serializer
   * AT CALL TIME, so it stays correct across page switches (each page binds a
   * fresh serializer with a fresh interned-id space), and
   * degrades to `null` after `destroy` (the serializer is cleared). A
   * user-initiated ONE-SHOT read (an Export click), never per-frame.
   *
   * The wasm transport owns a scheduler for its budgeted, resumable render-core
   * jobs. The native channel needs no stepping: its host defers the IPC reply
   * until the bake is done.
   *
   * STABLE means the same instance for one live render-core host generation.
   * Context restore replaces the host request-id namespace, so
   * {@link reapplyAfterRestore} disposes this owner and the next read creates a
   * fresh channel. Within a generation, one channel owns all addressed request
   * scheduling and lifecycle.
   *
   * The client product publishes the returned channel through its token-scoped
   * export capability on init and releases that publication on destroy: the
   * same lifecycle as the text-layout read-back source, but owned OUTSIDE because
   * the capability lives in the product (the renderer can't import it). REUSES
   * {@link createRenderCoreExportChannel} verbatim: no re-implementation.
   *
   * Returns `null` when the handle didn't inject the export exports (an older
   * build, a test stub, or before attachment), so the export op degrades to
   * "raster export unavailable" (never-silent) instead of throwing.
   */
  public getExportChannel(): ExportChannel | null {
    // Resolve the interned id against the CURRENT serializer at call time (not
    // captured): a page switch swaps to a fresh interned-id
    // space, and after destroy it's null (→ undefined → the channel returns null).
    // The serializer is fork-owned (backend-agnostic), so this id resolution is
    // identical on the wasm and native hosts.
    const core = this.core;
    if (!core) return null;
    if (this.exportChannel) return this.exportChannel;
    const idResolver = (id: string) => {
      // Only the node's own landing settles here; prepare settles the rest.
      if (this.graphBinding.hasCompletableLandingHolding(id))
        this.settle(1, () => this.graphBinding.completeLandingHolding(id));
      else this.graphBinding.completeSceneStream();
      return this.graphBinding.resolvedExportNode(id);
    };
    if (core.rasterExport) {
      this.exportChannel = createRenderCoreExportChannel(
        core.rasterExport,
        idResolver,
        undefined,
        (signal, nodeId, region) => this.prepareExport(signal, nodeId, region),
      );
    } else if (core.exportTransport) {
      this.exportChannel = createExportChannel(
        core.exportTransport,
        idResolver,
        (signal, nodeId, region) => this.prepareExport(signal, nodeId, region),
      );
    }
    return this.exportChannel;
  }

  /** DEV-TOOLS: toggle render-core's tile-boundary debug overlay + repaint. */
  public setDebugTiles(on: boolean): void {
    this.core?.setDebugTiles?.(on);
    this.markDirty('debug-toggle');
  }

  /**
   * Play or pause program animation on the canvas. Paused, every program
   * draws its first frame (as an export at time 0 does) and nothing wakes the
   * loop for it. A no-op when unchanged.
   */
  public setProgramAnimation(enabled: boolean): void {
    const paused = !enabled;
    if (paused === this.programsPaused) return;
    this.programsPaused = paused;
    this.core?.setProgramsPaused?.(paused);
    this.markDirty('program-animation');
  }

  /** DEV-TOOLS: toggle render-core's phantom-pixel correctness probe + repaint. */
  public setPhantomCheck(on: boolean): void {
    this.core?.setPhantomCheck?.(on);
    this.markDirty('debug-toggle');
  }

  /**
   * Queue a WHOLE-SCENE resync and signal the loop.
   *
   * @param source who is asking; see {@link WakeSource}. The profiler counts
   *   the callers separately because they are not equivalent: a context restore
   *   has nothing narrower to ask for, while a `local-scene` overlay change
   *   already carries the ids it touched. The default exists so a caller outside
   *   this package keeps compiling; a non-zero `unattributed` count in a
   *   recording means a call site still owes a literal.
   */
  public markDirty(source: WakeSource = 'unattributed'): void {
    this.dirtyTracker?.markAll(source);
    // markAll already queues tracker work (hasPending → true), but signal the
    // poll too so the diff runs and clears the latch consistently (7f.2).
    this.frameDriver.signalStateChange(source);
  }

  /** Queue an exact node dependency set, preserving targeted geometry reflow. */
  public markNodesDirty(
    nodeIds: readonly string[],
    source: WakeSource = 'unattributed',
  ): void {
    if (!this.dirtyTracker || nodeIds.length === 0) return;
    const graph =
      source === 'fonts' ? this.context?.state.getGraph() : undefined;
    if (graph) this.remoteSceneProjection?.refreshGeometry(nodeIds);
    for (const nodeId of nodeIds) {
      const node = graph?.getNode(nodeId);
      if (node?.components.text && !node.components.instance)
        this.dirtyTracker.markFontText(nodeId);
      else this.dirtyTracker.markNode(nodeId);
    }
    this.frameDriver.signalStateChange(source);
  }

  /**
   * Invalidate what a LocalScene change touched. Scene Geometry's own
   * derived-background writes are skipped: they land inside a frame that
   * already carries their exact touches to every later consumer, and echoing
   * them as full node updates made each projection re-invalidate the previous
   * one's output.
   */
  public invalidateLocalSceneChange(change: LocalSceneChange): void {
    if (this.geometrySystem()?.refeedsLocalSceneChange(change)) return;
    if (change.affectedIds.length > 0 && this.dirtyTracker) {
      for (const id of change.affectedIds)
        this.dirtyTracker.markOverlayNode(id, change.touched?.get(id));
      this.frameDriver.signalStateChange('local-scene');
    } else this.markDirty('local-scene');
  }

  /**
   * Re-seed render-core after a context restore (the fresh `RenderState` has
   * empty pools). Arms a bulk on the next frame + wakes. The host's
   * `onContextRestored` calls this; the renderer never re-acquires GL itself.
   */
  public reapplyAfterRestore(): void {
    this.invalidatePresentation();
    // `reinit_gl` installs a fresh request-id namespace. Retire every ticket
    // owned by the previous host generation before another request can reuse
    // the same numeric id, then lazily build a new transport on the next read.
    this.exportChannel?.dispose();
    this.exportChannel = null;
    // `reinit_gl` dropped the RenderState, so the core no longer holds the
    // camera / background / chrome we last pushed: forget them or the next
    // frame would skip re-pushing and the restored context would paint with a
    // default camera and no chrome.
    this.viewportPublisher.reset();
    // `reinit_gl` dropped the Rust RenderState: its font + asset GPU pools are
    // EMPTY. The bulk re-apply re-seeds the scene mirror, but the font/asset
    // bytes travel on their OWN channels (not the delta), so they must be
    // re-pushed explicitly or text renders in the fallback face + images vanish
    // until the next page switch rebinds the graph. Re-push BOTH now (each
    // channel no-ops if there's no live serializer).
    this.graphBinding.armRestore();
    // The fresh `RenderState` animates programs; restore a pause.
    if (this.programsPaused) this.core?.setProgramsPaused?.(true);
    // A whole-scene resync is the RIGHT request here: the fresh `RenderState`
    // has empty pools, so there is nothing narrower to ask for. Named so a
    // recording can tell it apart from the resyncs that could have been narrow.
    this.markDirty('context-restore');
  }

  public readonly autoLayoutPreview: AutoLayoutSizingPreviewPort = {
    setPreview: (preview) => {
      if (this.context)
        autoLayoutCanvasPreviewStore(this.context).setPreview(preview);
    },
    clearPreview: () => {
      if (this.context)
        autoLayoutCanvasPreviewStore(this.context).clearPreview();
    },
  };

  public readonly pendingMovePreview: PendingMovePreviewPort = {
    show: async (move) => {
      // A hidden page is never painted, so there is no frame to wait for.
      if (!this.context || document.visibilityState !== 'visible') return null;
      const release = publishPendingMove(this.context, move);
      if (!release) return null;
      try {
        await this.showFrameNow();
        return release;
      } catch (error) {
        release();
        throw error;
      }
    },
  };

  /** Draw the current state, and resolve once it shows without this thread. */
  private async showFrameNow(): Promise<void> {
    this.frameDriver.renderImmediately();
    if (this.core?.awaitSubmittedFrame) await this.core.awaitSubmittedFrame();
    // Painted here: the browser composites it at the end of its next frame.
    else await afterCanvasPaintOpportunity();
  }

  destroy(): void {
    this.autoLayoutPreview.clearPreview();
    this.destroyed = true;
    this.invalidatePresentation();
    this.presentationListeners.clear();
    this.firstFrameListeners.clear();

    // Hand the latency seam back before anything else tears down: a pointer
    // event arriving mid-teardown must not reach a probe whose canvas is gone.
    this.latencyProbe.setEnabled(false);
    this.frameDriver.publishLatencySamples(
      this.latencyProbe.takeResolvedSamples(),
    );
    this.latencyProbe.setResolutionNotifier(null);
    this.latencyProbe.setPixelSampler(null);
    this.uninstallLatencyProbe?.();
    this.uninstallLatencyProbe = null;

    // Drop any export caught mid-flight while the core is still reachable: the
    // host is about to stop, and an unsettled export would leave its caller
    // awaiting forever. Disposal cancels each addressed request without baking
    // the work the user is walking away from.
    this.exportChannel?.dispose();
    this.exportChannel = null;
    this.remoteSceneProjection?.dispose();
    this.remoteSceneProjection = null;
    this.frameDriver.destroy();
    this.dirtyTracker?.dispose();
    this.dirtyTracker = null;

    // Tear down the six pointer listeners + the wake-source subscriptions in one
    // call (the disposer `wireInputAndWakeSources` returned). Null after so a
    // double destroy, or a destroy after a partial init that never wired, is a
    // no-op.
    this.wireTeardown?.();
    this.wireTeardown = null;

    if (this.densityWatcher) {
      this.densityWatcher.destroy();
      this.densityWatcher = null;
    }

    if (this.context) {
      this.textEditing?.destroy();
      this.textEditing = null;
      this.interactions.destroy();
      this.systems.destroy();
      this.plugins.clear();
      this.context.keyboard.destroy();
      this.context.worldTransformCache.dispose();
      this.context.instanceTrees?.dispose();
    }

    this.graphBinding.destroy();
    // The host owns the render-core handle's GL teardown (it loaded the module);
    // the engine just drops its reference.
    this.core = null;
    this.canvas = null;
    this.context = null;
  }
}
