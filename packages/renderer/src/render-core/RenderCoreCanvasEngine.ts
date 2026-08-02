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
import { RenderScheduler } from '../core/RenderScheduler';
import { SystemLayer } from '../systems/SystemLayer';
import { InteractionLayer } from '../interactions/InteractionLayer';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { devTrace } from '@repo/shared';
import { DeltaSerializerV2 } from './delta/DeltaSerializerV2';
import {
  createPresenceModifierBridge,
  type PresenceModifierBridge,
} from './preview/PresenceModifierBridge';
import { effectiveBodyParentOffset } from './preview/effectiveBodyParentOffset';
import { ChromeProducer } from './chrome/ChromeProducer';
import {
  createRenderCoreExportChannel,
  createAsyncRenderCoreExportChannel,
  type ExportChannel,
  type ExportStep,
} from './readback/ExportChannel';
import { setActiveTextLayoutSource } from './readback/activeTextLayoutSource';
import type { RenderCoreHost } from './RenderCoreHost';
import { DELTA_APPLY_OK } from './delta/deltaApplyStatus';
import {
  ZERO_TS_ENGINE_TIMING,
  type TsEngineTiming,
  type FrameMetricsSink,
} from './readback/renderCoreFrameMetrics';
import {
  createFontPushChannel,
  type FontPushChannel,
} from './channels/fontPushChannel';
import {
  createAssetPushChannel,
  type AssetPushChannel,
} from './channels/assetPushChannel';
import {
  applyDeltaWithRecovery,
  type DeltaRecoveryHost,
} from './delta/deltaApplyRecovery';
import { installTextLayoutSource } from './readback/installTextLayoutSource';
import {
  installCanvasDensityWatcher,
  type CanvasDensityWatcher,
} from './canvasDensityWatcher';
import { buildEngineContext } from './buildEngineContext';
import { wireInputAndWakeSources } from './wireInputAndWakeSources';
import { HEADER_SIZE } from './generated/deltaLayoutV2';
// Re-exported so consumers importing these from `RenderCoreCanvasEngine` (its
// frozen public surface) need no change — the definitions live in the
// frame-metrics module now.
export type {
  TsEngineTiming,
  FrameMetricsSample,
  FrameMetricsSink,
} from './readback/renderCoreFrameMetrics';

/**
 * @deprecated Renamed to {@link RenderCoreHost} (promoted to its own module,
 * `./RenderCoreHost`). This alias keeps existing imports (tests, setupEngine)
 * compiling. Prefer `RenderCoreHost` in new code — the host boundary is
 * transport-agnostic (WASM in-process OR Tauri IPC), no longer "a handle".
 */
export type RenderCoreHandle = RenderCoreHost;

/**
 * Surfaced via {@link RenderCoreCanvasEngine.setReloadRequiredSink} when the
 * render-core-audit P0 #19 recovery ladder determines the wasm binary and the
 * JS bundle disagree on the scene-delta wire format (a deployment skew — a
 * stale cached `.wasm` paired with a newer bundle, or vice versa) — the ONE
 * case a re-BULK resync can never fix, since every future buffer will fail
 * the same way. The engine stops pushing scene deltas once this fires (the
 * canvas freezes on its last-good frame) — it never reloads the page itself;
 * the host decides how to prompt/act (see the method doc).
 */
export interface ReloadRequiredInfo {
  /** The status code that triggered this — always `Magic` (-1) or `Version` (-2). */
  code: number;
  /** Human-readable variant name (mirrors the Rust `DeltaError` mapping). */
  reason: string;
}

/** A registered reload-required consumer (see {@link ReloadRequiredInfo}). */
export type ReloadRequiredSink = (info: ReloadRequiredInfo) => void;

/**
 * True for an incremental delta buffer that carries NO information: a bare
 * header (zero records — any record would grow the buffer past `HEADER_SIZE`)
 * with no flags set. Applying it is a guaranteed no-op in the Rust mirror.
 *
 * Header layout (`writeHeaderV2`): magic u8[4], version u16 @4, count u32 @6,
 * flags u16 @10 (LE). The flags check keeps a BULK — which is meaningful even
 * with zero records, since it RESETS the mirror to an empty scene — out of the
 * skip.
 */
function isEmptyIncrementalDelta(buf: ArrayBuffer): boolean {
  if (buf.byteLength !== HEADER_SIZE) return false;
  return new DataView(buf).getUint16(10, true) === 0;
}

/**
 * Byte-wise equality for the chrome buffer's change check. Must compare CONTENT:
 * a chrome change that keeps the buffer SIZE (a container label sliding with its
 * frame rewrites coordinates in place) is the common case, so a length-only
 * check would freeze chrome on screen at its first-frame state.
 */
function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** The wasm `Full` render code: 0 = the frame's whole tile schedule drained. */
const RENDER_FULL = 0;

/** The wasm `Partial` render code: 1 = the frame timesliced and needs draining. */
const RENDER_PARTIAL = 1;

/** Per-frame render budget (ms) handed to the timesliced core render. */
const RENDER_BUDGET_MS = 16;

/**
 * Default cap on `settleToFull`'s bounded drive loop. Comfortably larger than the
 * tile count any corpus scene schedules after a big camera jump (the spike's old
 * ad-hoc drains used 8–90 iterations); a scene that can't reach a Full frame
 * within this many drives is itself a finding (the method reports `drained=false`).
 */
const SETTLE_MAX_FRAMES = 240;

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
  private context: SharedEngineContext | null = null;
  private rafId: number | null = null;
  private dirtyTracker: DirtyTracker | null = null;
  private readonly scheduler = new RenderScheduler();
  private readonly plugins = new Map<string, EnginePlugin>();
  private textEditing: TextEditingShim | null = null;
  /**
   * Watches the container CSS size (ResizeObserver) AND the device pixel ratio
   * (a re-armed `(resolution: Ndppx)` media query — fires on a monitor move /
   * browser zoom that ResizeObserver misses when the CSS size stays identical),
   * calling `applyDensity` on either change. Owned by `canvasDensityWatcher`.
   */
  private densityWatcher: CanvasDensityWatcher | null = null;
  private destroyed = false;
  /** Re-arm the loop next frame to drain a timesliced (Partial) core render. */
  private corePartialPending = false;
  /**
   * Export steps the active {@link ExportChannel} has queued but not yet spent.
   * A raster export is a budgeted, resumable render-core job, and this loop owns
   * the frame — so it owns the step cadence too (see `scheduleExportStep`). A
   * non-empty queue keeps the loop awake exactly like `corePartialPending`.
   */
  private readonly exportStepQueue: ExportStep[] = [];
  /**
   * The ONE export channel this engine hands out (see `getExportChannel`).
   * render-core answers its export queue one request at a time, and the channel's
   * driver is what keeps each answer attached to the request that asked for it —
   * so a second channel over the same module would each collect takes the other
   * was owed, swapping bytes between two exports. One channel per engine keeps
   * that hand-off whole.
   */
  private exportChannel: ExportChannel | null = null;
  /**
   * WAKE-LOOP IN THE JS SHELL (7f.2). The wake sources (state / presence /
   * variable subscriptions + the explicit push paths: `requestRender`,
   * `markDirty`, resize) PUSH a change signal by setting this latch — the loop
   * no longer re-diffs the full provider state on EVERY woken frame. `renderFrame`
   * runs `DirtyTracker.poll()` ONLY when a signal is pending, then clears it. A
   * frame that wakes purely to drain a timesliced (Partial) core render — where
   * NOTHING in the provider changed — therefore skips the redundant poll-diff.
   * The latch starts `true` so the very first frame always polls (initial bulk).
   */
  private stateDirtySignaled = true;
  /**
   * The single disposer returned by `wireInputAndWakeSources` — tears down the
   * six pointer listeners AND the state/presence/variable wake-source
   * subscriptions in one call. `null` until `init` wires them (so a `destroy`
   * after a partial/failed init is a safe no-op), and nulled after teardown.
   */
  private wireTeardown: (() => void) | null = null;

  /**
   * PER-FRAME PUSH DEDUPLICATION (the native-IPC pan-feel fix). The last value
   * handed to each of the three idempotent state channels — camera, background,
   * chrome — so a frame that would re-push an IDENTICAL value pushes nothing
   * instead. `null` = never pushed (or invalidated), which always pushes.
   *
   * WHY IT MATTERS ONLY ON NATIVE. Under the WASM host these are direct function
   * calls into the same module, so the redundancy was invisible and free. Under
   * the Tauri host each one is a record in the frame the boundary then ships, so a
   * frame that pushed nothing sends NO message at all — which is the steady state
   * on a settled canvas, and the difference between an idle IPC channel and one
   * the live pan camera has to queue behind. The camera also had
   * TWO push sites per frame (`ViewportManager.update` inside `systems.update`,
   * plus the explicit `pushViewport` that covers a systems-less drain frame) —
   * deduping here collapses them without either site having to know about the
   * other.
   *
   * INVALIDATION. Cleared whenever the core's own state is dropped or re-seeded
   * (context restore, page switch) — the memory describes what the CORE holds, so
   * it must not outlive it (see `resetPushMemory`).
   */
  private lastPushedCamera: {
    x: number;
    y: number;
    scale: number;
    w: number;
    h: number;
    dpr: number;
  } | null = null;
  private lastPushedBackground: { bg: number; dot: number; pattern: number } | null = null;
  private lastPushedChrome: Uint8Array | null = null;

  private canvas: HTMLCanvasElement | null = null;
  private core: RenderCoreHandle | null = null;
  private serializer: DeltaSerializerV2 | null = null;
  private bridge: PresenceModifierBridge | null = null;
  private chromeProducer: ChromeProducer | null = null;
  private dpr = 1;
  /** The graph the live serializer is bound to — re-bulk on a page-switch change. */
  private serializerGraph: SceneGraph | null = null;
  /** Force a bulk re-seed on the next frame (first frame, page switch, restore). */
  private needsBulk = true;
  /** Detaches the onFontRegistered listener that pushes faces to render-core. */
  private disposeFontPush: (() => void) | null = null;
  /** Detaches the onAssetRegistered listener that pushes asset bytes to render-core. */
  private disposeAssetPush: (() => void) | null = null;
  /**
   * The FONT-byte push channel. Font bytes travel on their own channel (not the
   * scene delta); the channel closes over the LIVE serializer getter so a
   * page-switch keeps pushing faces under the current interned-id space.
   */
  private readonly fontPushChannel: FontPushChannel = createFontPushChannel({
    getCore: () => this.core,
    getSerializer: () => this.serializer,
  });
  /**
   * The ASSET-byte push channel + its bounded-concurrency decode semaphore. Like
   * the font channel it closes over the LIVE serializer getter; its
   * `releaseWaiters()` runs at the same semaphore-drain point in `destroy`.
   */
  private readonly assetPushChannel: AssetPushChannel = createAssetPushChannel({
    getCore: () => this.core,
    getSerializer: () => this.serializer,
    isDestroyed: () => this.destroyed,
    markDirty: () => this.markDirty(),
  });
  /**
   * DEV-tools per-frame metrics sink (the profiler overlay). `null` ⇒ zero-cost:
   * the post-render emit path short-circuits before touching the wasm read-back,
   * so a production session with no sink registered pays nothing.
   */
  private frameMetricsSink: FrameMetricsSink | null = null;
  /** `performance.now()` of the previous emitted metrics frame (for the delta). */
  private lastMetricsTimestamp = 0;
  /**
   * The TS-engine per-stage timing captured by the LAST `pushAndRender` (the
   * profiler's frame-budget split). Written only while a metrics sink is set
   * (zero-cost otherwise — `pushAndRender` skips the `performance.now()` calls).
   * Read by `emitFrameMetrics` right after the render returns.
   */
  private lastTsEngineTiming: TsEngineTiming = ZERO_TS_ENGINE_TIMING;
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
   * this session — resyncing can never succeed until the app reloads a
   * consistent bundle, so retrying every frame would be pure noise (and would
   * re-fire the reload prompt every frame). The canvas freezes on its
   * last-good frame instead of degrading silently.
   */
  private reloadRequired = false;
  /** Native IPC delta acknowledgements not yet settled. Empty on sync WASM. */
  private readonly pendingDeltaApplications = new Set<Promise<void>>();
  /**
   * The engine state the `deltaApplyRecovery` ladder reaches back into (live
   * getters + the sticky-flag owner). The DECISION logic lives in that module;
   * the shell keeps the `needsBulk` / wake / reload-flag ownership here.
   */
  private readonly recoveryHost: DeltaRecoveryHost = {
    isDestroyed: () => this.destroyed,
    isReloadRequired: () => this.reloadRequired,
    armBulk: () => {
      this.needsBulk = true;
    },
    wake: () => this.markDirty(),
    trackPending: (promise) => {
      const tracked = promise.finally(() => {
        this.pendingDeltaApplications.delete(tracked);
      });
      this.pendingDeltaApplications.add(tracked);
    },
    signalReloadRequired: (code, reason) =>
      this.signalReloadRequired(code, reason),
  };

  readonly systems = new SystemLayer();
  readonly interactions = new InteractionLayer();

  /**
   * @param core   the loaded render-core handle (host injects it; the renderer
   *               package never imports the wasm).
   * @param canvas the GL canvas render-core's WebGL surface is bound to. The host
   *               sizes it (device pixels) + runs `init_gl` before calling `init`.
   */
  constructor(core: RenderCoreHandle, canvas: HTMLCanvasElement) {
    this.core = core;
    this.canvas = canvas;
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

    this.dpr = window.devicePixelRatio || 1;

    // The DOM canvas can already have the expected dimensions before init while
    // the injected native surface still has its full-window bootstrap size.
    // Track the size synchronized with render-core independently so the first
    // application always reaches the host, then subsequent unchanged observer
    // notifications stay idempotent.
    let surfaceWidth: number | null = null;
    let surfaceHeight: number | null = null;

    const syncSurfaceSize = (): void => {
      if (!this.canvas || this.destroyed) return;
      this.dpr = window.devicePixelRatio || 1;
      const w = Math.round(container.clientWidth * this.dpr);
      const h = Math.round(container.clientHeight * this.dpr);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      if (surfaceWidth === w && surfaceHeight === h) return;
      // Re-wrap Skia's on-screen surface even when the DOM canvas was already
      // correctly sized. Native Metal starts at the whole-window size, whereas
      // this container can occupy only part of that window.
      core.resizeSurface?.(w, h);
      surfaceWidth = w;
      surfaceHeight = h;
    };

    // Keep the backing store in step with the container AND display density,
    // then repaint synchronously this iteration. Re-read dpr on every
    // application (A#4).
    const applyDensity = (): void => {
      syncSurfaceSize();
      // A resize changes the screen size the poll reads — signal it (7f.2).
      this.stateDirtySignaled = true;
      this.scheduler.invalidate();
      this.renderFrame();
      this.wake();
    };
    // Initial host synchronization is required independently of whether the DOM
    // canvas attributes already equal the container's physical dimensions.
    syncSurfaceSize();
    // The watcher fires `applyDensity` on a CSS-size change (ResizeObserver) AND
    // on a device-pixel-ratio change (a re-armed resolution media query — a
    // monitor move / browser zoom that ResizeObserver misses when the CSS size
    // stays identical, leaving the canvas at the old density and the browser
    // upscaling the whole frame: uniform blur on every node kind).
    this.densityWatcher = installCanvasDensityWatcher(container, applyDensity);

    this.dirtyTracker = new DirtyTracker(stateProvider, presence);

    // The push-path wake shared by `ctx.requestRender` AND every wake-source
    // subscription (both had identical bodies): signal a state change so the
    // next frame re-diffs (7f.2).
    const requestRender = (): void => {
      this.stateDirtySignaled = true;
      this.scheduler.invalidate();
      this.wake();
    };

    // Assemble the render-agnostic context (keyboard, world-transform cache,
    // spatial index, overlay LocalScene, text-editing shim, lodFlags) out of
    // line — the shell keeps only its frame-loop driver.
    this.context = buildEngineContext({
      canvas,
      state: stateProvider,
      presence,
      dirtyTracker: this.dirtyTracker,
      plugins: this.plugins,
      requestRender,
    });
    // Keep the concrete shim reference the driver tears down in `destroy`.
    this.textEditing = this.context.textEditing;

    const ctx = this.context;

    // Bind the render-core scene pipeline to the active page's graph.
    this.bindGraph(stateProvider.getGraph() as unknown as SceneGraph);
    this.chromeProducer = new ChromeProducer(ctx);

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
    const labelHitProvider: EnginePlugin & {
      hitTestLabel(x: number, y: number): string | null;
    } = {
      name: 'containerLabels',
      init: () => {},
      destroy: () => {},
      hitTestLabel: (x, y) => this.chromeProducer?.hitTestLabel(x, y) ?? null,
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
      wake: requestRender,
    });

    this.dirtyTracker.markAll();
    this.scheduler.invalidate();
    this.wake();
  }

  /**
   * (Re)bind the delta serializer + presence bridge to `graph`. Disposes the
   * previous serializer (releases its LocalScene subscription) and arms a bulk
   * re-seed. Called on init AND on a page switch (new graph reference). A fresh
   * serializer means a fresh interned-id space, so the next frame MUST bulk —
   * `needsBulk` enforces it.
   */
  private bindGraph(graph: SceneGraph): void {
    this.serializer?.dispose();
    const ls = this.context?.localScene;
    // Reuse the engine's LocalScene (rebound below to this graph) so overlay
    // ghosts/overrides feed the serializer's merged view.
    const localScene = ls ?? new LocalScene(graph);
    localScene.rebind(graph);
    const serializer = new DeltaSerializerV2(graph, localScene);
    this.serializer = serializer;
    this.serializerGraph = graph;
    this.needsBulk = true;
    // A page switch re-seeds the core against a FRESH interned-id space, so the
    // chrome bytes it holds describe the old page's ids. Drop the push memory so
    // the new page's chrome is pushed even if it happens to encode identically.
    this.resetPushMemory();
    // Font push: a fresh serializer means a fresh fontId space, so re-register
    // every loaded face under THIS serializer's ids (the prior listener pushed
    // under the dead id space). Detach the old one first.
    this.disposeFontPush?.();
    this.disposeFontPush = this.fontPushChannel.install();
    // Asset push: the twin of the font push for image bytes. A fresh serializer
    // means a fresh assetId space, so re-register every loaded asset under THIS
    // serializer's ids + keep pushing as more load. Detach the old listener first.
    this.disposeAssetPush?.();
    this.disposeAssetPush = this.assetPushChannel.install();
    // Register the read-back text-layout source against THIS serializer's
    // interned-id space (9d.2). A fresh serializer means fresh ids, so the
    // source must rebind on every page switch — same lifecycle as the font push.
    installTextLayoutSource(this.core, serializer);
    this.bridge = createPresenceModifierBridge(
      this.core!,
      (id) => serializer.internedId(id),
      (id) => {
        const node = graph.getNode(id);
        if (!node) return undefined;
        const t = node.components.transform;
        return {
          x: t.x,
          y: t.y,
          width: t.width,
          height: t.height,
          rotation: t.rotation,
        };
      },
      // The world offset of the parent render-core's MIRROR draws the node under —
      // its EFFECTIVE (preview/reparent) parent, matching DeltaSerializerV2's overlay
      // contract (it upserts each node under getEffectiveParentId, not node.parentId).
      // The bridge subtracts it to re-anchor the WORLD override into that local frame.
      // Committed when no reparent preview is active. Using the committed parent while
      // the serializer reparents the body would push it a frame-offset off-screen.
      (id) => effectiveBodyParentOffset(graph, localScene, id),
    );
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

  private onPointerLeave = (): void => {
    const state = this.context?.state;
    if (state && state.getSelection().hoveredId !== null) {
      state.setHovered(null);
    }
  };

  private tick = (): void => {
    try {
      this.renderFrame();
      // ONE budgeted export step AFTER the frame, never inside it: the export is
      // a resumable job and this loop is the only thing that owns the frame, so
      // the canvas keeps painting while a big export drains across several frames.
      this.exportStepQueue.shift()?.run();
    } finally {
      // The step is FOREIGN code (the export channel's). A throw escaping it must
      // not skip the re-arm — that would leave `rafId` non-null with no frame
      // queued, freezing the whole RENDER loop, not just the export.
      this.rearm();
    }
  };

  /** Queue the next frame, or go to sleep (render-on-demand). */
  private rearm(): void {
    // Keep looping while the tracker has pending work, the core's last render was
    // timesliced (Partial) and still needs draining, OR an export job is waiting
    // for its next step — an export must not stall because the canvas went idle.
    const keepLooping =
      (this.dirtyTracker !== null &&
        (this.scheduler.shouldKeepLooping(this.dirtyTracker.hasPending()) ||
          this.corePartialPending)) ||
      this.exportStepQueue.length > 0;
    if (keepLooping) {
      this.rafId = requestAnimationFrame(this.tick);
    } else {
      this.rafId = null;
      // Going to SLEEP (render-on-demand). Reset the metrics delta baseline so
      // the first frame after wake reports deltaMs 0 instead of the whole sleep
      // gap — an idle pause is not a frame stall, and the phantom "~3s spike"
      // it painted on the HUD / bench aggregates has been misread as one twice
      // (deltaMs ≈ the probe's idle wait, totalFrameUs single-digit ms).
      this.lastMetricsTimestamp = 0;
    }
  }

  /**
   * The {@link ExportStepScheduler} handed to the wasm export channel. The
   * channel never spins the step loop itself — it queues one step here and the
   * rAF `tick` spends the slice after the rendered frame.
   */
  private scheduleExportStep = (step: ExportStep): void => {
    if (this.destroyed) {
      // No frames left to spend on it. Abandoning costs one `_export_take` per
      // export the core still owes and settles them all `cancelled`, where
      // stepping them to completion would block teardown for the rest of a bake
      // nobody is waiting for.
      step.abandon();
      return;
    }
    this.exportStepQueue.push(step);
    this.wake();
  };

  private wake(): void {
    if (this.destroyed) return;
    if (this.rafId === null) {
      this.rafId = requestAnimationFrame(this.tick);
    }
  }

  /**
   * One drive pass. Order: rebind overlay → poll/flush dirty → systems.update →
   * (re-bulk on page switch / first frame, else incremental) delta → viewport →
   * chrome → presence → background → `core.render`.
   */
  private renderFrame(): void {
    if (!this.dirtyTracker || !this.context || !this.core || !this.serializer)
      return;
    const core = this.core;

    // While the WebGL context is lost, render() is a silent no-op — skip the
    // whole frame so the loop doesn't spin no-ops (mirrors the spike).
    if (core.isContextLost()) {
      this.corePartialPending = false;
      return;
    }

    // PAGE-SWITCH HANDSHAKE: the active graph reference changed (the scene-store
    // shim re-pointed). Rebind the serializer/bridge to the new graph + arm a
    // bulk re-seed BEFORE the dirty poll, so the DirtyTracker's own `'__all__'`
    // on the new graph lands against a fresh, correctly-bound serializer.
    const liveGraph = this.context.state.getGraph() as unknown as SceneGraph;
    if (liveGraph !== this.serializerGraph) {
      this.bindGraph(liveGraph);
      // A page switch is a real change the poll must capture (the tracker emits
      // its own `'__all__'` on the new graph) — signal it (7f.2).
      this.stateDirtySignaled = true;
    } else {
      // Keep the overlay bound to the active page's graph (no-op when unchanged).
      this.context.localScene.rebind(liveGraph);
    }

    // WAKE-LOOP IN THE JS SHELL (7f.2): the wake sources push a change signal,
    // so re-diff the full provider state ONLY when a signal is pending. A frame
    // that wakes purely to drain a timesliced (Partial) core render — nothing in
    // the provider changed — skips the redundant poll. `flush()` still runs so
    // any externally-marked nodes (markNode/markAll, which queue without a poll)
    // are drained and rendered.
    if (this.stateDirtySignaled) {
      this.dirtyTracker.poll();
      this.stateDirtySignaled = false;
    }
    const dirty = this.dirtyTracker.flush();

    const shouldRun = this.scheduler.shouldRun(
      dirty.isEmpty,
      this.dirtyTracker.hasPending(),
    );
    this.scheduler.consumeRender();

    if (!shouldRun && !this.corePartialPending) return;

    if (!dirty.isEmpty) {
      // Systems run first (LOD flags, spatial index, viewport sink, auto-layout)
      // so their per-frame derived state is current before the delta serializes.
      this.systems.update(dirty);
    }

    // SHARED-DRAIN HANDOFF (the text-edit-no-repaint fix): the `DirtyTracker`'s
    // `poll()` above ALREADY drained `graph.getRecentChangedNodeIds()` (a
    // drain-once accumulator). If the serializer re-pulled it inside
    // `serializeIncremental`, it would get an EMPTY set and silently drop every
    // committed edit. So hand the tracker's flushed node-id set to the
    // serializer instead. The `'__all__'` full-sync sentinel is NOT a node id —
    // it means "re-diff everything", but the REAL changed ids the tracker
    // captured this poll travel alongside it in `dirty.nodes`, so strip the
    // sentinel and pass the rest. (A page switch — the only case needing a true
    // bulk re-seed — already armed `needsBulk` via `bindGraph` BEFORE the poll,
    // so it never relies on this path.) A `markAll()` with no graph edit yields
    // an empty incremental, which is correct — nothing in the committed scene
    // changed, only LOD/derived state the systems already recomputed.
    const changedNodeIds = dirty.nodes.has(ALL_NODES_SENTINEL)
      ? new Set([...dirty.nodes].filter((id) => id !== ALL_NODES_SENTINEL))
      : dirty.nodes;

    // Push delta → viewport → chrome → presence → background → render. Factored
    // into `pushAndRender` so the deterministic `settleToFull` capture affordance
    // shares the EXACT same per-frame work (no second, drifting code path).
    const code = this.pushAndRender(performance.now(), changedNodeIds, dirty);
    // A Partial (timesliced) render re-arms the loop next frame to drain.
    this.corePartialPending = code === RENDER_PARTIAL;

    // DEV-tools profiler feed: emit this frame's metrics to a registered sink.
    // Zero-cost when no sink (the guard short-circuits before the wasm read-back).
    this.emitFrameMetrics();
  }

  /**
   * Register (or clear with `null`) the DEV-tools per-frame metrics sink. While a
   * sink is set, each live `renderFrame` reads render-core's last-frame snapshot
   * and calls the sink with it plus the sample timestamp + rAF inter-frame delta.
   * No-op / zero-cost when cleared. The client product wires the profiler overlay
   * through this — the renderer package never imports the overlay.
   */
  public setFrameMetricsSink(sink: FrameMetricsSink | null): void {
    this.frameMetricsSink = sink;
    // Reset the delta baseline so the first frame after (re)registering reports a
    // 0 delta instead of a stale gap spanning the time the sink was absent.
    this.lastMetricsTimestamp = 0;
  }

  /**
   * Register (or clear with `null`) the render-core-audit P0 #19 reload-required
   * consumer. Fires AT MOST ONCE per session (`reloadRequired` is sticky — see
   * that field's doc), the moment the recovery ladder confirms a deployment
   * skew. The renderer package never triggers browser navigation itself
   * (`RenderCoreCanvasEngine` has no DOM-reload side effect anywhere in it) —
   * the client product decides how to act: show a "please reload" banner,
   * auto-reload after a delay, whatever fits the product. If no sink is
   * registered when the skew is detected, the engine still stops pushing
   * deltas (the hard stop is unconditional); only the NOTIFICATION is optional.
   */
  public setReloadRequiredSink(sink: ReloadRequiredSink | null): void {
    this.reloadRequiredSink = sink;
  }

  /**
   * Read the last frame's render-core metrics and push them to the sink. Guarded
   * on BOTH a registered sink AND the core exposing `readFrameMetrics` (a test
   * stub or an older handle may not) — so it's a true no-op otherwise.
   */
  private emitFrameMetrics(): void {
    const sink = this.frameMetricsSink;
    if (!sink) return;
    const read = this.core?.readFrameMetrics;
    if (!read || !this.core) return;
    const snapshot = read.call(this.core);
    const timestampMs = performance.now();
    const deltaMs =
      this.lastMetricsTimestamp > 0
        ? timestampMs - this.lastMetricsTimestamp
        : 0;
    this.lastMetricsTimestamp = timestampMs;
    sink({ snapshot, timestampMs, deltaMs, tsEngine: this.lastTsEngineTiming });
  }

  /**
   * One push-and-render pass: serialize the scene delta (bulk on first
   * frame/page-switch/restore, else incremental), push viewport + chrome +
   * presence + background, then `core.render(now, budget)`. Returns the render
   * code (0 Full / 1 Partial / -1 uninit / -2 background not supplied). Shared by the live `renderFrame` loop
   * and `settleToFull`. `now` is forwarded to `render` verbatim — the core
   * ignores it for budget timing (it measures the budget off its own internal
   * monotonic clock), so a synthetic monotonic `now` from `settleToFull` is
   * indistinguishable from `performance.now()` here.
   */
  private pushAndRender(
    now: number,
    changedNodeIds?: ReadonlySet<string>,
    dirty?: DirtyFlags,
  ): number {
    const core = this.core;
    const serializer = this.serializer;
    if (!core || !serializer || !this.context) return -1;

    // DEV-tools profiler: time each TS-engine stage only when a metrics sink is
    // registered — production / no-overlay sessions skip every `performance.now()`
    // and write the zero timing once. `mark()` returns the current high-res clock
    // when timing is on, else `0` (the deltas collapse to 0). This keeps the live
    // render hot path free of the profiler when nobody's watching.
    const timing = this.frameMetricsSink !== null;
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
    // rest of this session — see that field's doc. Otherwise every push routes
    // through `applyDeltaWithRecovery`, which logs + attempts exactly one
    // re-BULK on a rejected buffer; `needsBulk` bookkeeping here reflects the
    // FINAL status so a still-unresolved failure retries naturally next frame
    // instead of silently reverting to (possibly stale) incremental pushes.
    const t0 = mark();
    if (!this.reloadRequired) {
      if (this.needsBulk) {
        const status = applyDeltaWithRecovery(
          this.recoveryHost,
          core,
          serializer,
          serializer.serializeBulk(),
          true,
        );
        this.needsBulk = status !== DELTA_APPLY_OK;
      } else {
        const buf = serializer.serializeIncremental(changedNodeIds);
        // A header-only incremental says nothing — skip it rather than spend a
        // round-trip (native) telling the mirror to do nothing. The serializer
        // still RAN, so its drain-once accumulators are consumed as usual.
        if (!isEmptyIncrementalDelta(buf)) {
          const status = applyDeltaWithRecovery(
            this.recoveryHost,
            core,
            serializer,
            buf,
            false,
          );
          if (status !== DELTA_APPLY_OK && !this.reloadRequired)
            this.needsBulk = true;
        }
      }
    }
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
    if (this.chromeProducer) {
      const chrome = this.chromeProducer.serialize(dirty);
      // Chrome is re-encoded every frame (the bounded overlays must not be
      // dirty-gated), but a pure pan / drain frame re-encodes the SAME bytes —
      // and the core repaints chrome from its held state every frame anyway, so
      // re-pushing identical bytes changes nothing on screen.
      if (this.lastPushedChrome === null || !bytesEqual(this.lastPushedChrome, chrome)) {
        this.lastPushedChrome = chrome;
        core.setChrome(chrome);
      }
    }
    const t3 = mark();

    // ── Presence (gesture overlays) ──────────────────────────────────────────
    if (this.bridge) {
      this.bridge.apply(this.context.presence.getLocalPresence());
    }
    const t4 = mark();

    // ── Background ───────────────────────────────────────────────────────────
    // A live canvas-background gesture (the `gesture/canvasBackground` keyed
    // awareness slot, written by the panel scrub) overrides the committed theme
    // for the duration of the drag — same overlay channel the chrome/node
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
    const lastBg = this.lastPushedBackground;
    if (
      lastBg === null ||
      lastBg.bg !== background ||
      lastBg.dot !== theme.dotColor ||
      lastBg.pattern !== pattern
    ) {
      this.lastPushedBackground = { bg: background, dot: theme.dotColor, pattern };
      core.setBackground(background, theme.dotColor, pattern);
    }
    const t5 = mark();

    // Capture the per-stage TS-engine timing for the profiler's frame-budget
    // split. `emitFrameMetrics` reads it right after `core.render` returns.
    if (timing) {
      const serializeMs = t1 - t0;
      const viewportMs = t2 - t1;
      const chromeMs = t3 - t2;
      const presenceMs = t4 - t3;
      const backgroundMs = t5 - t4;
      this.lastTsEngineTiming = {
        serializeMs,
        viewportMs,
        chromeMs,
        presenceMs,
        backgroundMs,
        totalMs:
          serializeMs + viewportMs + chromeMs + presenceMs + backgroundMs,
      };
    }

    // ── Render ───────────────────────────────────────────────────────────────
    return core.render(now, RENDER_BUDGET_MS);
  }

  /**
   * Fire the reload-required sink at most ONCE per session (sticky —
   * `reloadRequired` never resets) and flip the hard-stop flag `pushAndRender`
   * checks before every future delta push. See {@link setReloadRequiredSink}
   * and the `reloadRequired` field doc for the full contract.
   */
  private signalReloadRequired(code: number, reason: string): void {
    if (this.reloadRequired) return;
    this.reloadRequired = true;
    this.reloadRequiredSink?.({ code, reason });
  }

  /**
   * DETERMINISTIC drain-to-Full settle (test/capture affordance — NOT part of the
   * live render-on-demand loop). Synchronously drives the render pipeline in a
   * bounded loop until `core.render` returns Full (`0`) — the whole tile schedule
   * drained — or `maxFrames` is hit. Returns whether it fully drained.
   *
   * WHY: the normal loop is render-on-demand + TIMESLICED — a frame whose tile
   * schedule doesn't fit the per-frame budget returns Partial and re-arms rAF to
   * continue next frame. Under a throttled rAF (Playwright, a backgrounded tab) a
   * capture taken before the schedule drains lands on a half-painted frame, so the
   * SSIM corpus's absolute numbers are NOISY. This method bypasses the rAF
   * dependency: it repeats the SAME per-frame push-and-render work back-to-back,
   * with no rAF in between, until the frame is Full — so a capture afterwards sits
   * on a fully-painted framebuffer.
   *
   * IN-PROCESS ONLY, by construction. `core.render` reports a drained schedule
   * because the WASM host paints inside that call. An IPC host answers the frame
   * boundary, not the schedule, and always reports Full — so this loop settles
   * after one pass there and the guarantee it exists to give is a WASM-host
   * guarantee (see `RenderCoreHost.render`).
   *
   * It does NOT touch the rAF loop or the scheduler's wake discipline (`rafId`,
   * `corePartialPending`, `scheduler` are left untouched), so the natural
   * frame-pacing the flip gate's 9d axis measures is unaffected — this is an
   * explicit, opt-in capture step, never run by the engine itself.
   *
   * `now` is advanced by `RENDER_BUDGET_MS` per drive so the argument is
   * monotonically increasing (the core ignores it for budget timing — it
   * timeslices off its own internal monotonic clock — but a monotonic argument
   * keeps the contract honest and future-proofs any animation-timing use).
   *
   * @param maxFrames bound on the drive loop (default {@link SETTLE_MAX_FRAMES}).
   * @returns `true` if a Full frame was reached within the cap, `false` otherwise
   *          (a scene that can't drain in `maxFrames` is itself a finding).
   */
  public settleToFull(maxFrames: number = SETTLE_MAX_FRAMES): boolean {
    if (!this.core || !this.serializer || !this.context) return false;
    // A lost context can never paint — report not-drained without spinning.
    if (this.core.isContextLost()) return false;

    let now = performance.now();
    for (let i = 0; i < maxFrames; i++) {
      const code = this.pushAndRender(now);
      now += RENDER_BUDGET_MS;
      if (code === RENDER_FULL) return true;
      // A negative (uninit) code can never become Full by re-driving — bail.
      if (code < 0) return false;
    }
    return false;
  }

  /**
   * Drain the visible frame and wait for every native `applyDeltas` IPC
   * acknowledgement produced by that drain. A late rejection arms a bulk;
   * drive once more so success means the acknowledged host state matches the
   * current scene rather than merely accepting the optimistic TS frame.
   */
  public async settleToFullApplied(
    maxFrames: number = SETTLE_MAX_FRAMES,
  ): Promise<boolean> {
    for (let pass = 0; pass < 3; pass += 1) {
      const drained = this.settleToFull(maxFrames);
      await this.awaitPendingDeltaApplications();
      if (this.destroyed || this.reloadRequired) return false;
      if (this.needsBulk) continue;
      return drained;
    }
    return false;
  }

  /** Freeze input and wait for all interaction work started before reset. */
  public beginReset(): Promise<void> {
    return this.interactions.beginReset();
  }

  /** Re-enable input after the app-side reset transaction has settled. */
  public endReset(): void {
    this.interactions.endReset();
  }

  private async awaitPendingDeltaApplications(): Promise<void> {
    while (this.pendingDeltaApplications.size > 0) {
      await Promise.allSettled([...this.pendingDeltaApplications]);
    }
  }

  /** Push the camera into render-core from the current viewport + canvas size. */
  pushViewport(): void {
    if (!this.core || !this.canvas || !this.context) return;
    const { x, y, scale } = this.context.state.getViewport();
    this.pushCamera(x, y, scale);
  }

  /**
   * The render-core viewport SINK for `ViewportManager`. The host registers
   * `new ViewportManager(engine.viewportSink)` so viewport changes push
   * `set_viewport` here.
   * Closes over the canvas size + dpr; the system supplies the camera triple.
   */
  get viewportSink(): (x: number, y: number, scale: number) => void {
    return (x, y, scale) => this.pushCamera(x, y, scale);
  }

  /**
   * Push a camera triple to render-core, converting the viewport's SCREEN-CSS pan
   * into render-core's WORLD-space pan. The `ViewportState.x/y` the provider holds
   * is a SCREEN-pixel translation (device pan `x·dpr` under the dpr resolution).
   * render-core's `set_viewport` takes pan in WORLD units
   * (`Viewport.tx/ty`), and composes the on-screen translation as `tx·scale·dpr`
   * at blit time. So to land the same device translation the screen pan must be
   * divided by `scale`: `tx = x / scale` ⇒ `tx·scale·dpr = x·dpr`. Without this
   * the rendered content would diverge from the requested pan by a factor of
   * `scale`. A non-positive
   * scale guards to a 0 pan (degenerate; the camera is unusable anyway).
   */
  private pushCamera(x: number, y: number, scale: number): void {
    if (!this.core || !this.canvas) return;
    const worldTx = scale > 0 ? x / scale : 0;
    const worldTy = scale > 0 ? y / scale : 0;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const dpr = this.dpr;
    // Skip an identical re-push (see `lastPushedCamera`). The surface size + dpr
    // are part of the identity, so a resize always gets through.
    const last = this.lastPushedCamera;
    if (
      last !== null &&
      last.x === worldTx &&
      last.y === worldTy &&
      last.scale === scale &&
      last.w === w &&
      last.h === h &&
      last.dpr === dpr
    ) {
      return;
    }
    this.lastPushedCamera = { x: worldTx, y: worldTy, scale, w, h, dpr };
    this.core.setViewport(worldTx, worldTy, scale, w, h, dpr);
  }

  /**
   * Forget what the core was last told (see `lastPushedCamera`). Call wherever
   * the core's held state is dropped or re-seeded, so the next frame re-pushes
   * everything instead of assuming a core that no longer remembers it.
   */
  /**
   * Forget what the core was last told (see `lastPushedCamera`). Call wherever
   * the core's held state is dropped or re-seeded, so the next frame re-pushes
   * everything instead of assuming a core that no longer remembers it.
   */
  private resetPushMemory(): void {
    this.lastPushedCamera = null;
    this.lastPushedBackground = null;
    this.lastPushedChrome = null;
  }

  public getLocalScene(): LocalScene | null {
    return this.context?.localScene ?? null;
  }

  /**
   * The render-core RASTER-EXPORT channel (X2 → Phase-7 export layer E). Returns
   * a stable {@link ExportChannel} over THIS engine's wasm export exports, whose
   * `exportNode` resolves the interned node id against the LIVE delta serializer
   * AT CALL TIME — so it stays correct across page switches (each page binds a
   * fresh serializer with a fresh interned-id space; see `bindGraph`), and
   * degrades to `null` after `destroy` (the serializer is cleared). A
   * user-initiated ONE-SHOT read (an Export click), never per-frame.
   *
   * The wasm channel is handed this engine's `scheduleExportStep`: an export is
   * a budgeted, resumable render-core job, and this engine owns the frame loop
   * that advances it (see `tick`). The native channel needs no stepping — its
   * host defers the IPC reply until the bake is done.
   *
   * STABLE means the same instance every call, and that is load-bearing now that
   * the channel holds state: render-core QUEUES export requests and answers them
   * one at a time, and the wasm channel's driver holds the matching order on this
   * side. Two channels over the same module would each collect takes the other
   * was owed, and one export's bytes would land on the other's caller.
   *
   * The client product registers the returned channel into its module-level
   * export seam (`setActiveExportChannel`) on init + clears it on destroy — the
   * same lifecycle as the text-layout read-back source, but pulled from OUTSIDE
   * because that seam lives in the product (the renderer can't import it). REUSES
   * {@link createRenderCoreExportChannel} verbatim — no re-implementation.
   *
   * Returns `null` when the handle didn't inject the export exports (an older
   * build, a test stub, or before attachment), so the export op degrades to
   * "raster export unavailable" (never-silent) instead of throwing.
   */
  public getExportChannel(): ExportChannel | null {
    // Resolve the interned id against the CURRENT serializer at call time (not
    // captured) — a page switch swaps `this.serializer` to a fresh interned-id
    // space, and after destroy it's null (→ undefined → the channel returns null).
    // The serializer is fork-owned (backend-agnostic), so this id resolution is
    // identical on the wasm and native hosts.
    const core = this.core;
    if (!core) return null;
    if (this.exportChannel) return this.exportChannel;
    const idResolver = (id: string) => this.serializer?.internedId(id);
    if (core.rasterExport) {
      this.exportChannel = createRenderCoreExportChannel(core.rasterExport, idResolver, {
        scheduleStep: this.scheduleExportStep,
      });
    } else if (core.asyncRasterExport) {
      // Native (Tauri/Metal) host: no shared heap → an async `export_node` IPC channel.
      this.exportChannel = createAsyncRenderCoreExportChannel(core.asyncRasterExport, idResolver);
    }
    return this.exportChannel;
  }

  /** DEV-TOOLS: toggle render-core's tile-boundary debug overlay + repaint. */
  public setDebugTiles(on: boolean): void {
    this.core?.setDebugTiles?.(on);
    this.markDirty();
  }

  /** DEV-TOOLS: toggle render-core's phantom-pixel correctness probe + repaint. */
  public setPhantomCheck(on: boolean): void {
    this.core?.setPhantomCheck?.(on);
    this.markDirty();
  }

  public markDirty(): void {
    this.dirtyTracker?.markAll();
    // markAll already queues tracker work (hasPending → true), but signal the
    // poll too so the diff runs and clears the latch consistently (7f.2).
    this.stateDirtySignaled = true;
    this.scheduler.invalidate();
    this.wake();
  }

  /**
   * Re-seed render-core after a context restore (the fresh `RenderState` has
   * empty pools). Arms a bulk on the next frame + wakes. The host's
   * `onContextRestored` calls this; the renderer never re-acquires GL itself.
   */
  public reapplyAfterRestore(): void {
    this.needsBulk = true;
    // `reinit_gl` dropped the RenderState, so the core no longer holds the
    // camera / background / chrome we last pushed — forget them or the next
    // frame would skip re-pushing and the restored context would paint with a
    // default camera and no chrome.
    this.resetPushMemory();
    // `reinit_gl` dropped the Rust RenderState — its font + asset GPU pools are
    // EMPTY. The bulk re-apply re-seeds the scene mirror, but the font/asset
    // bytes travel on their OWN channels (not the delta), so they must be
    // re-pushed explicitly or text renders in the fallback face + images vanish
    // until the next page switch re-runs `bindGraph`. Re-push BOTH now (each
    // channel no-ops if there's no live serializer).
    this.fontPushChannel.pushAll();
    this.assetPushChannel.pushAll();
    this.markDirty();
  }

  destroy(): void {
    this.destroyed = true;

    // Release any decode acquirers parked on a slot — they re-check `isDestroyed`
    // after the await and bail, so no orphaned image-push runs post-teardown.
    this.assetPushChannel.releaseWaiters();

    // Drop any export caught mid-flight while the core is still reachable — the
    // rAF loop is about to stop, and an unsettled export would leave its caller
    // awaiting forever. An abandon is one `_export_take` per request the core
    // still owes, so teardown costs the queue's length rather than the rest of a
    // bake the user is walking away from.
    for (const step of this.exportStepQueue.splice(0)) step.abandon();
    this.exportChannel = null;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    // Tear down the six pointer listeners + the wake-source subscriptions in one
    // call (the disposer `wireInputAndWakeSources` returned). Null after so a
    // double destroy — or a destroy after a partial init that never wired — is a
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
    }

    this.disposeFontPush?.();
    this.disposeFontPush = null;
    this.disposeAssetPush?.();
    this.disposeAssetPush = null;
    // Drop the read-back text-layout source so the editor/auto-resize fall back
    // to in-thread once this render-core engine is gone (9d.2).
    setActiveTextLayoutSource(null);
    this.serializer?.dispose();
    this.serializer = null;
    this.bridge = null;
    this.chromeProducer?.dispose();
    this.chromeProducer = null;
    // The host owns the render-core handle's GL teardown (it loaded the module);
    // the engine just drops its reference.
    this.core = null;
    this.canvas = null;
    this.context = null;
  }
}
