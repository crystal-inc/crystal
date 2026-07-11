// packages/renderer/src/render-core/RenderCoreCanvasEngine.ts
import type { CanvasStateProvider } from '../types';
import type { SharedEngineContext, EnginePlugin, TextEditingShim } from '../core/EnginePlugin';
import type { PresenceProvider } from '../core/PresenceProvider';
import { readCanvasBackgroundGesture } from '../core/canvasBackgroundGesture';
import { cssToPixi } from '@repo/paint';
import { DirtyTracker, ALL_SENTINEL as ALL_NODES_SENTINEL } from '../core/DirtyTracker';
import type { DirtyFlags } from '../types';
import { RenderScheduler } from '../core/RenderScheduler';
import { KeyboardEmitter } from '../core/KeyboardEmitter';
import { SystemLayer } from '../systems/SystemLayer';
import { InteractionLayer } from '../interactions/InteractionLayer';
import { WorldTransformCache, SpatialIndex } from '@repo/engine/geometry';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { FULL_DETAIL } from '../core/lod';
import { DeltaSerializerV2 } from './DeltaSerializerV2';
import { createPresenceModifierBridge, type PresenceModifierBridge } from './PresenceModifierBridge';
import { effectiveBodyParentOffset } from './effectiveBodyParentOffset';
import { ChromeProducer } from './ChromeProducer';
import { onFontRegistered, getAllRegistered } from '../shapes/text/harfbuzzjs/fontRegistry';
import { onAssetRegistered, getAllRegisteredAssets } from './assetRegistry';
import { decodeToRgba, isOffThreadDecodeAvailable } from './decodeImageBitmap';
import {
  reportImageDecodeEnqueued,
  reportImageDecodeComplete,
  reportDeltaApplyError,
} from './renderInstrumentation';
import {
  createRenderCoreReadbackChannel,
  type RenderCoreReadbackExports,
} from './ReadbackChannel';
import {
  createRenderCoreExportChannel,
  type RenderCoreExportExports,
  type ExportChannel,
} from './ExportChannel';
import {
  setActiveTextLayoutSource,
  type TextLayoutSource,
} from './activeTextLayoutSource';
import type { FrameMetricsSnapshot } from './FrameMetricsSnapshot';
import {
  DELTA_APPLY_OK,
  deltaApplyStatusName,
  isDeploymentSkewStatus,
} from './deltaApplyStatus';

/**
 * Structural subset of `LoadedRenderCore` (apps/web `spike/loadRenderCore.ts`)
 * the fork drives. Declared HERE so the renderer package stays free of the wasm
 * import + the `@repo/render-core` dependency — apps/web loads the module and
 * injects a handle that satisfies this shape. Mirrors the wasm export surface
 * used by the per-frame loop + the recovery/teardown paths.
 */
export interface RenderCoreHandle {
  /**
   * Apply a scene delta `ArrayBuffer` (bulk or incremental) to the Rust mirror.
   *
   * Returns the render-core-audit P0 #19 status code: `0` on success, a
   * negative `DeltaError` code (see `deltaApplyStatus.ts`) when the buffer was
   * rejected, or `-9` if the core isn't initialized. `RenderCoreCanvasEngine`
   * owns the recovery ladder (log → one re-BULK → reload-required signal on a
   * deployment-skew code) — callers of `applyDeltas` itself never need to
   * branch on the return value beyond forwarding it.
   */
  applyDeltas(buf: ArrayBuffer): number;
  /** Push the camera (world x/y + scale, device w/h, dpr) into the core. */
  setViewport(x: number, y: number, scale: number, w: number, h: number, dpr: number): void;
  /**
   * Recreate the on-screen surface at a new framebuffer size (`width`/`height` in
   * device px), reusing the GL context + every cache. The shell calls this AFTER
   * resizing the canvas backing store on a container resize — `setViewport` alone
   * only updates the cull math, leaving Skia drawing into the init-time-sized
   * target (content stops tracking the canvas). Optional — an older build / test
   * stub omits it, in which case the engine skips the re-wrap (a graceful degrade).
   */
  resizeSurface?(width: number, height: number): void;
  /** DEV-TOOLS: toggle render-core's tile-boundary debug overlay. Optional. */
  setDebugTiles?(on: boolean): void;
  /** DEV-TOOLS: toggle render-core's phantom-pixel correctness probe. Optional. */
  setPhantomCheck?(on: boolean): void;
  /** Render one (possibly timesliced) frame. Returns 0 = Full, 1 = Partial, -1 = uninit. */
  render(nowMs: number, budgetMs: number): number;
  /** Push the per-frame chrome buffer (encoded by `serializeChrome`). Empty clears. */
  setChrome(bytes: Uint8Array): void;
  /** Push the canvas background: page color + dot color (0xRRGGBB) + pattern (0/1). */
  setBackground(bgColor: number, dotColor: number, pattern: number): void;
  /** Set a per-node drag override (interned id, world translation). */
  setModifier(internedId: number, tx: number, ty: number): void;
  /** Set a per-node full-box override (interned id, LOCAL box + rotation°). */
  setModifierBox(
    internedId: number,
    x: number,
    y: number,
    w: number,
    h: number,
    rotation: number,
  ): void;
  /** Set a per-node corner-radius override (interned id, [tl, tr, br, bl]). */
  setModifierCorner(internedId: number, r0: number, r1: number, r2: number, r3: number): void;
  /** Drop all gesture overrides. */
  cleanModifiers(): void;
  /**
   * Register a font face's TTF bytes under the serializer's `fontId` (the font
   * channel — bytes do NOT travel in the scene delta). Keyed on
   * `{fontId}-{weight}-{style}` so a span carrying `fontId` resolves to it.
   */
  registerFont(
    fontId: number,
    bytes: Uint8Array,
    opts: { weight: number; italic: boolean; isFallback?: boolean; isEmoji?: boolean },
  ): void;
  /**
   * Register an image asset's ENCODED bytes (PNG/JPEG/…) under the serializer's
   * `assetId` (the asset channel — bytes do NOT travel in the scene delta, only
   * the id). The core copies the bytes off the heap and lazily decodes them at
   * first paint; re-registering an id replaces it (stale-asset recovery). Keyed
   * on the SAME id the wire emits (`serializer.resolveAssetId(src)`).
   */
  registerAsset(assetId: number, bytes: Uint8Array): void;
  /**
   * Register an image asset's ALREADY-DECODED raw RGBA8888 pixels under the
   * serializer's `assetId` — the OFF-THREAD-DECODE web fast path that kills the
   * render-thread `from_encoded` stall (the C.5 60–326 ms jank). The shell
   * decodes the encoded image OFF the render thread in TS (browser
   * `createImageBitmap`) and hands the tightly-packed UNPREMULTIPLIED RGBA
   * (`w·h·4` bytes, row-major, top-left origin) here; render-core wraps them
   * with NO decode (`decodeUs` ≈ 0). Optional — a handle that omits it (an older
   * build / a test stub) makes the engine fall back to the encoded
   * `registerAsset` path, so the wire stays compatible.
   */
  registerAssetRgba?(assetId: number, rgba: Uint8Array, width: number, height: number): void;
  /** `true` between a context loss and a successful restore (render() no-ops). */
  isContextLost(): boolean;
  /**
   * Read the LAST `render` frame's per-frame metrics + VRAM report (8a.3). The
   * dev-tools profiler sink (`setFrameMetricsSink`) polls this AFTER each
   * `render`. Optional — the host's `loadRenderCore` provides it; when absent
   * the engine emits no metrics (a graceful degrade, e.g. a test stub).
   */
  readFrameMetrics?(): FrameMetricsSnapshot;
  /**
   * The render-core wasm exports the text-layout READ-BACK channel reaches
   * (9d.2): `_text_layout_snapshot` / `_text_extents` / `HEAPU8` / `_malloc` /
   * `_free`. The host's `loadRenderCore` module satisfies this shape directly.
   * Optional — when omitted, the engine registers no text-layout source and the
   * editor/auto-resize stay on their in-thread path (a graceful degrade).
   */
  readback?: RenderCoreReadbackExports;
  /**
   * The render-core wasm exports the RASTER-EXPORT channel reaches (X2 →
   * Phase-7 export layer E): `_export_node` / `_export_node_len` / `HEAPU8`. The
   * host's `loadRenderCore` module satisfies this shape directly — the SAME
   * object as `readback`. Optional — when omitted (an older build without the
   * `export_node` export, a test stub, or the PixiJS fallback),
   * `getExportChannel()` returns `null` and apps/web's export op reports "raster
   * export unavailable" (never-silent), a graceful degrade.
   */
  rasterExport?: RenderCoreExportExports;
}

/**
 * The TS-ENGINE per-stage timing (ms) the shell measures around its own per-frame
 * work — the costs the render-core read-back can't see because they happen in JS
 * BEFORE (and the chrome/presence pushes around) the wasm `render()` call. The
 * profiler v2 uses these to split the rAF frame budget into `wasm render` (the
 * read-back's `totalFrameUs`), `ts engine` (Σ of these), and the unexplained
 * `browser/other` gap (`dt − wasm − ts`). Measured with `performance.now()`.
 */
export interface TsEngineTiming {
  /** Serializing the scene delta (`serializeBulk` / `serializeIncremental`). */
  serializeMs: number;
  /** Pushing the camera (`set_viewport`). */
  viewportMs: number;
  /** Building + encoding the screen-space chrome (`ChromeProducer` + `set_chrome`). */
  chromeMs: number;
  /** Pushing presence gesture overlays (`PresenceModifierBridge.apply`). */
  presenceMs: number;
  /** Pushing the canvas background (`set_background`). */
  backgroundMs: number;
  /** Σ of the above — the whole TS-engine frame cost (excludes `core.render`). */
  totalMs: number;
}

/**
 * One per-frame metrics sample handed to a registered {@link FrameMetricsSink}.
 * The render-core snapshot plus the JS-side timings the dev-tools profiler needs
 * but render-core can't know: the `performance.now()` timestamp the frame was
 * sampled at, the rAF inter-frame delta (ms) since the previous emitted frame
 * (`0` for the first), and the {@link TsEngineTiming} per-stage split of the
 * shell's own per-frame work. DEV-tools only; never read in production.
 */
export interface FrameMetricsSample {
  /** render-core's decoded last-frame snapshot (counters + per-pass µs + VRAM). */
  snapshot: FrameMetricsSnapshot;
  /** `performance.now()` at the moment of the read-back (ms). */
  timestampMs: number;
  /** Inter-frame delta since the previous emitted sample (ms; `0` on the first). */
  deltaMs: number;
  /** The TS-engine per-stage timings measured around this frame's shell work. */
  tsEngine: TsEngineTiming;
}

/** A registered per-frame metrics consumer (the dev-tools profiler overlay). */
export type FrameMetricsSink = (sample: FrameMetricsSample) => void;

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

/** The all-zero TS-engine timing — the baseline before the first metrics frame. */
const ZERO_TS_ENGINE_TIMING: TsEngineTiming = {
  serializeMs: 0,
  viewportMs: 0,
  chromeMs: 0,
  presenceMs: 0,
  backgroundMs: 0,
  totalMs: 0,
};

/**
 * FORKED render-on-demand engine that drives `@repo/render-core` (Skia/Rust/WASM)
 * as the live renderer instead of PixiJS. It is a SIBLING of `CanvasEngine`, NOT
 * a plugin swap: `CanvasEngine` itself IS PixiJS (it owns the `Application` + the
 * `app.renderer.render(stage)` loop), so render-core needs its own shell.
 *
 * What it SHARES with the PixiJS engine, verbatim:
 *   - the `systems` + `interactions` registries (the host registers the SAME set
 *     via the flip seam — see `setupEngine`),
 *   - the render-agnostic interaction HANDLERS (they hit-test via the engine
 *     `SpatialIndex`, never Pixi picking) and SYSTEMS,
 *   - the `DirtyTracker` poll/flush, the `RenderScheduler` state machine, and the
 *     render-on-demand wake discipline (sleep when idle, re-arm on pending work).
 *
 * What it REPLACES:
 *   - the PixiJS `Application` + frame loop → the render-core drive loop (delta →
 *     viewport → chrome → presence → background → `core.render`),
 *   - the `rendering/` PixiJS display-object plugins → render-core paints from the
 *     delta + the `ChromeProducer` + the `PresenceModifierBridge`.
 *
 * The host supplies the loaded render-core handle + the GL canvas (render-core
 * owns the WebGL surface — this engine never creates a PixiJS `Application`).
 */
export class RenderCoreCanvasEngine {
  private context: SharedEngineContext | null = null;
  private rafId: number | null = null;
  private dirtyTracker: DirtyTracker | null = null;
  private readonly scheduler = new RenderScheduler();
  private readonly plugins = new Map<string, EnginePlugin>();
  private textEditing: TextEditingShim | null = null;
  private resizeObserver: ResizeObserver | null = null;
  /** The armed `(resolution: Ndppx)` media query — fires when devicePixelRatio
   *  changes (monitor move / browser zoom), which ResizeObserver misses when
   *  the CSS size stays identical. Re-armed per change (the query string
   *  encodes the CURRENT dpr). */
  private dprQuery: MediaQueryList | null = null;
  private dprQueryListener: (() => void) | null = null;
  private destroyed = false;
  /** Re-arm the loop next frame to drain a timesliced (Partial) core render. */
  private corePartialPending = false;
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
  private wakeUnsubs: Array<() => void> = [];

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
   * Max image decodes whose MAIN-THREAD tail runs concurrently (the LoAF fix).
   * `createImageBitmap` decodes off-thread, but the `getImageData` pixel
   * extraction + the RGBA→wasm-heap copy run on the MAIN thread once it resolves.
   * Firing a whole page's images at once drains all those continuations back-to-
   * back in ONE microtask turn → a multi-hundred-ms main-thread block (a Long
   * Animation Frame). Capping the burst width spreads that tail across frames so
   * the main thread keeps breathing between decodes.
   */
  private static readonly MAX_CONCURRENT_IMAGE_DECODES = 3;
  /** Decodes whose main-thread tail is currently in flight (≤ the cap above). */
  private decodeInFlight = 0;
  /** Parked acquirers waiting for a decode slot; resolved FIFO as slots free. */
  private readonly decodeWaiters: Array<() => void> = [];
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

    // Keep the GL backing store in step with the container AND the display
    // density, then repaint synchronously this iteration (resizing clears the
    // backing store; the viewport push next frame re-syncs screen size).
    // Re-reads the device pixel ratio on every application (A#4).
    const applyDensity = (): void => {
      if (!this.canvas || this.destroyed) return;
      this.dpr = window.devicePixelRatio || 1;
      const w = Math.round(container.clientWidth * this.dpr);
      const h = Math.round(container.clientHeight * this.dpr);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
        // The backing store (the GL default framebuffer) just resized + cleared.
        // Re-wrap Skia's on-screen surface to the new size so the core stops
        // drawing into the stale init-time region (content tracks the canvas).
        // Caches survive — the next render recomposites onto the fresh surface.
        this.core?.resizeSurface?.(w, h);
      }
      // A resize changes the screen size the poll reads — signal it (7f.2).
      this.stateDirtySignaled = true;
      this.scheduler.invalidate();
      this.renderFrame();
      this.wake();
    };
    this.resizeObserver = new ResizeObserver(applyDensity);
    this.resizeObserver.observe(container);

    // ResizeObserver fires only on CSS-size changes — a monitor move between
    // displays of different density (or a browser-zoom step) changes the dpr
    // with the CSS size UNCHANGED, leaving the canvas at the old density and
    // the browser upscaling the whole frame (uniform blur on every node kind).
    // Watch the dpr via a resolution media query, re-arming per change (the
    // query string encodes the CURRENT dpr, so each change needs a new query).
    const armDprWatch = (): void => {
      if (typeof window.matchMedia !== 'function') return; // no-mq env: RO-only
      if (this.dprQuery && this.dprQueryListener) {
        this.dprQuery.removeEventListener('change', this.dprQueryListener);
      }
      const listener = (): void => {
        if (this.destroyed) return;
        applyDensity();
        armDprWatch();
      };
      this.dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      this.dprQueryListener = listener;
      this.dprQuery.addEventListener('change', listener);
    };
    armDprWatch();

    this.dirtyTracker = new DirtyTracker(stateProvider, undefined, presence);

    const keyboard = new KeyboardEmitter();
    keyboard.start();

    const worldTransformCache = new WorldTransformCache();
    const spatialIndex = new SpatialIndex();
    const localScene = new LocalScene(stateProvider.getGraph());

    this.context = {
      canvas,
      state: stateProvider,
      presence,
      keyboard,
      dirtyTracker: this.dirtyTracker,
      getPlugin: <T>(name: string) => this.plugins.get(name) as T | undefined,
      requestRender: () => {
        // A push-path wake (preview renderers, text-doc observer): signal the
        // poll so the next frame re-diffs (7f.2).
        this.stateDirtySignaled = true;
        this.scheduler.invalidate();
        this.wake();
      },
      textEditing: null,
      worldTransformCache,
      spatialIndex,
      localScene,
      lodFlags: { ...FULL_DETAIL },
    };

    const ctx = this.context;
    const shim: TextEditingShim = {
      enterEditing: (nodeId: string) => ctx.state.enterEditing(nodeId),
      exitEditing: () => ctx.state.exitEditing(),
      destroy: () => {},
    };
    this.textEditing = shim;
    this.context.textEditing = shim;

    // Bind the render-core scene pipeline to the active page's graph.
    this.bindGraph(stateProvider.getGraph() as unknown as SceneGraph);
    this.chromeProducer = new ChromeProducer(ctx);

    // The fork omits the PixiJS `rendering/` layer — render-core paints from the
    // delta + chrome + presence. Only systems + interactions run.
    this.systems.initAll(this.context);
    this.interactions.initAll(this.context);

    for (const layer of [this.systems, this.interactions]) {
      for (const plugin of layer.getPlugins()) {
        this.plugins.set(plugin.name, plugin);
      }
    }

    // Container-label click-to-select: `SelectionHandler` resolves
    // `getPlugin('containerLabels').hitTestLabel` to select a frame/section by
    // clicking its NAME label. Under PixiJS that provider was the
    // `ContainerLabelRenderer`; the fork paints labels from render-core, so the
    // label-layout owner (`ChromeProducer`) answers the hit test. Registered as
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

    // Pointer input → InteractionLayer, with pointer capture for off-canvas drag.
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointer);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);

    // Wake sources — the JS shell PUSHES a change signal (7f.2) so the loop
    // polls only on a real change, not on every woken (e.g. drain) frame.
    const wake = () => {
      this.stateDirtySignaled = true;
      this.scheduler.invalidate();
      this.wake();
    };
    this.wakeUnsubs.push(stateProvider.subscribe(wake));
    this.wakeUnsubs.push(presence.subscribe(wake));
    const varStore = stateProvider.getVariableStore?.();
    if (varStore?.subscribe) {
      this.wakeUnsubs.push(varStore.subscribe(wake));
    }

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
    // Font push: a fresh serializer means a fresh fontId space, so re-register
    // every loaded face under THIS serializer's ids (the prior listener pushed
    // under the dead id space). Detach the old one first.
    this.disposeFontPush?.();
    this.disposeFontPush = this.installFontPush(serializer);
    // Asset push: the twin of the font push for image bytes. A fresh serializer
    // means a fresh assetId space, so re-register every loaded asset under THIS
    // serializer's ids + keep pushing as more load. Detach the old listener first.
    this.disposeAssetPush?.();
    this.disposeAssetPush = this.installAssetPush(serializer);
    // Register the read-back text-layout source against THIS serializer's
    // interned-id space (9d.2). A fresh serializer means fresh ids, so the
    // source must rebind on every page switch — same lifecycle as the font push.
    this.installTextLayoutSource(serializer);
    this.bridge = createPresenceModifierBridge(
      this.core!,
      (id) => serializer.internedId(id),
      (id) => {
        const node = graph.getNode(id);
        if (!node) return undefined;
        const t = node.components.transform;
        return { x: t.x, y: t.y, width: t.width, height: t.height, rotation: t.rotation };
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

  /**
   * Push every loaded font face into render-core under `serializer`'s wire
   * fontId (the font channel — bytes don't travel in the scene delta), then keep
   * pushing as more faces load. The serializer is the source of truth for the id
   * (`resolveFontId`), so the push + the wire stay in lockstep. Returns a
   * disposer detaching the `onFontRegistered` listener. Without this, every text
   * span resolves to render-core's fallback face (the scheme is numeric — a span
   * never resolves to the bundled-Inter literal aliases).
   */
  private installFontPush(serializer: DeltaSerializerV2): () => void {
    // Push EVERY already-loaded face now (factored so the GL-restore re-push
    // can reuse it — the fresh RenderState has an empty font pool).
    this.pushAllFonts(serializer);
    return onFontRegistered((entry) => this.pushFont(serializer, entry));
  }

  /** Push every face currently in the font registry under `serializer`'s ids. */
  private pushAllFonts(serializer: DeltaSerializerV2): void {
    for (const entry of getAllRegistered()) this.pushFont(serializer, entry);
  }

  /** Push one font face's bytes under `serializer`'s wire fontId. */
  private pushFont(
    serializer: DeltaSerializerV2,
    entry: { family: string; weight: number; italic: boolean; buffer: ArrayBuffer },
  ): void {
    if (!this.core) return;
    const id = serializer.resolveFontId(entry.family, entry.weight, entry.italic);
    this.core.registerFont(id, new Uint8Array(entry.buffer), {
      weight: entry.weight,
      italic: entry.italic,
    });
  }

  /**
   * The ASSET-byte twin of {@link installFontPush}. Push every image asset's
   * encoded bytes into render-core under `serializer`'s wire assetId (the asset
   * channel — bytes don't travel in the scene delta), then keep pushing as more
   * assets load. The serializer is the source of truth for the id
   * (`resolveAssetId`), keyed by the image node's `src` — the SAME value the
   * wire interns (`assetIdFor`) — so the push + the wire stay in lockstep. Each
   * push `markDirty()`s so the image node repaints off its placeholder (the
   * bytes arrive async, often after the render-on-demand loop slept). Returns a
   * disposer detaching the `onAssetRegistered` listener. Without this, every
   * image node renders as render-core's placeholder (the assetId resolves to no
   * registered bitmap).
   *
   * OFF-THREAD DECODE (the perf fix): on the web the bytes are decoded OFF the
   * render thread in TS (`createImageBitmap`) and pushed as RAW RGBA via
   * `registerAssetRgba`, so render-core never runs the C.5 `from_encoded` stall
   * (`decodeUs` ≈ 0). The placeholder shows while the async decode is in flight;
   * each push `markDirty()`s AFTER the pixels land so the image node repaints off
   * its placeholder. A non-`createImageBitmap` environment / a handle without
   * `registerAssetRgba` falls back to the synchronous encoded push.
   */
  private installAssetPush(serializer: DeltaSerializerV2): () => void {
    this.pushAllAssets(serializer);
    return onAssetRegistered((entry) => {
      // The bytes arrived outside a frame — `pushAsset` markDirty()s once the
      // pixels are registered (synchronously for the encoded fallback, after the
      // off-thread decode resolves for the RGBA path). Throttled so a burst of
      // late-loading images doesn't stall the main thread (see LoAF note above).
      void this.pushAssetThrottled(serializer, entry.src, entry.bytes);
    });
  }

  /** Push every asset currently in the asset registry under `serializer`'s ids. */
  private pushAllAssets(serializer: DeltaSerializerV2): void {
    for (const entry of getAllRegisteredAssets()) {
      void this.pushAssetThrottled(serializer, entry.src, entry.bytes);
    }
  }

  /**
   * {@link pushAsset} bounded to `MAX_CONCURRENT_IMAGE_DECODES` in-flight at once.
   * A page-open or page-switch pushes every image asset simultaneously; each one's
   * `getImageData` + heap-copy tail runs on the MAIN thread when its decode
   * resolves, and unbounded they all drain in one microtask turn (the 441ms LoAF).
   * Acquiring a slot before the decode (and releasing in `finally`, handing the
   * slot to the next FIFO waiter) caps how many of those main-thread tails land
   * together, so the burst is spread across frames. No effect on a single image.
   */
  private async pushAssetThrottled(
    serializer: DeltaSerializerV2,
    src: string,
    bytes: Uint8Array,
  ): Promise<void> {
    if (this.decodeInFlight >= RenderCoreCanvasEngine.MAX_CONCURRENT_IMAGE_DECODES) {
      await new Promise<void>((resolve) => this.decodeWaiters.push(resolve));
    }
    if (this.destroyed || !this.core) return;
    this.decodeInFlight++;
    try {
      await this.pushAsset(serializer, src, bytes);
    } finally {
      this.decodeInFlight--;
      // Hand the freed slot to the next parked acquirer (FIFO), if any.
      this.decodeWaiters.shift()?.();
    }
  }

  /**
   * Push one asset under `serializer`'s wire assetId for its src, then wake the
   * loop so the image node repaints off its placeholder. On the web the encoded
   * bytes are decoded OFF the render thread (`decodeToRgba` → `createImageBitmap`)
   * and pushed as RAW RGBA via `registerAssetRgba` (render-core skips the decode
   * → `decodeUs` ≈ 0). A failed/unavailable off-thread decode falls back to the
   * synchronous encoded push (`registerAsset`), so the image still paints (the
   * decode just lands back on the render thread for that asset). `markDirty()`
   * fires AFTER the pixels are registered, not before — the async decode means a
   * premature wake would paint a frame that still resolves to the placeholder.
   */
  private async pushAsset(
    serializer: DeltaSerializerV2,
    src: string,
    bytes: Uint8Array,
  ): Promise<void> {
    if (!this.core) return;
    const assetId = serializer.resolveAssetId(src);

    // Web fast path: decode off-thread, push raw RGBA (no render-thread decode).
    if (this.core.registerAssetRgba && isOffThreadDecodeAvailable()) {
      // Instrument the off-thread image-decode lane (profiler thread view).
      reportImageDecodeEnqueued();
      const decodeStart = performance.now();
      const decoded = await decodeToRgba(bytes);
      reportImageDecodeComplete(performance.now() - decodeStart);
      // The engine may have been torn down / re-bound while the decode ran.
      if (this.destroyed || !this.core) return;
      if (decoded) {
        // `getImageData` yields a `Uint8ClampedArray`; the wasm heap copy takes a
        // plain `Uint8Array` view over the SAME bytes (no copy — same buffer).
        const rgba = new Uint8Array(
          decoded.rgba.buffer,
          decoded.rgba.byteOffset,
          decoded.rgba.byteLength,
        );
        this.core.registerAssetRgba(assetId, rgba, decoded.width, decoded.height);
        this.markDirty();
        return;
      }
      // Off-thread decode failed (malformed / unsupported) — fall through to the
      // encoded push so render-core gets a chance to decode it itself.
    }

    // Encoded fallback (native, jsdom tests, or a failed off-thread decode):
    // render-core decodes the bytes on its render thread (the original C.5 path).
    this.core.registerAsset(assetId, bytes);
    this.markDirty();
  }

  /**
   * Register the SYNCHRONOUS text-layout READ-BACK source (9d.2) against
   * `serializer`'s interned-id space, so the editor caret/selection geometry +
   * the auto-resize box-fit read render-core's glyph-complete layout snapshot
   * (`getLayoutSnapshot`, 9b.8) and extents (`textExtents`, C.2) instead of an
   * in-thread `layoutTextDoc`. Both reads return `null` on a cache miss (the
   * node hasn't been laid out by render-core's render pre-pass yet — the
   * first-edit-frame race), at which point the consumers fall back to in-thread
   * THAT frame — so geometry is never missing.
   *
   * No-op when the host didn't inject `readback` exports (the source stays
   * unset → consumers run their in-thread path, a graceful degrade). The
   * registration is a module-level singleton; `destroy` clears it.
   */
  private installTextLayoutSource(serializer: DeltaSerializerV2): void {
    const exports = this.core?.readback;
    if (!exports) {
      setActiveTextLayoutSource(null);
      return;
    }
    const channel = createRenderCoreReadbackChannel(exports, (id) =>
      serializer.internedId(id),
    );
    const source: TextLayoutSource = {
      getLayoutSnapshot: (nodeId) => channel.getLayoutSnapshot(nodeId),
      getExtents: (nodeId) => {
        // Synchronous extents read off the same exports the channel's async
        // `textExtents` decodes — the per-frame auto-resize system reads inline.
        // `null` on an unknown / not-yet-laid-out id so the system falls back to
        // an in-thread measurement (never collapsing the box to zero).
        const interned = serializer.internedId(nodeId);
        if (interned === undefined) return null;
        const ptr = exports._text_extents(interned);
        if (ptr === 0) return null;
        // Copy off the heap before reading — `HEAPU8.buffer` detaches on wasm
        // memory growth (see ReadbackChannel.textExtents for the same guard).
        const view = new DataView(exports.HEAPU8.slice(ptr, ptr + 8).buffer);
        const width = view.getFloat32(0, true);
        const height = view.getFloat32(4, true);
        // A zero-size read on a non-empty node means the layout cache hasn't
        // been populated for it this frame — treat it as a miss so the caller
        // falls back rather than collapsing the box.
        if (width === 0 && height === 0) return null;
        return { width, height };
      },
    };
    setActiveTextLayoutSource(source);
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.canvas!.setPointerCapture(e.pointerId);
    this.interactions.route(e, this.canvas!);
  };

  private onPointer = (e: PointerEvent): void => {
    this.interactions.route(e, this.canvas!);
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.interactions.route(e, this.canvas!);
    const canvas = this.canvas!;
    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
  };

  private onPointerLeave = (): void => {
    const state = this.context?.state;
    if (state && state.getSelection().hoveredId !== null) {
      state.setHovered(null);
    }
  };

  private tick = (): void => {
    this.renderFrame();
    if (!this.dirtyTracker) {
      this.rafId = null;
      return;
    }
    // Keep looping while the tracker has pending work OR the core's last render
    // was timesliced (Partial) and still needs draining.
    if (this.scheduler.shouldKeepLooping(this.dirtyTracker.hasPending()) || this.corePartialPending) {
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
    if (!this.dirtyTracker || !this.context || !this.core || !this.serializer) return;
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

    const shouldRun = this.scheduler.shouldRun(dirty.isEmpty, this.dirtyTracker.hasPending());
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
   * No-op / zero-cost when cleared. The host (apps/web) wires the profiler overlay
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
   * the host (apps/web) decides how to act: show a "please reload" banner,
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
    const deltaMs = this.lastMetricsTimestamp > 0 ? timestampMs - this.lastMetricsTimestamp : 0;
    this.lastMetricsTimestamp = timestampMs;
    sink({ snapshot, timestampMs, deltaMs, tsEngine: this.lastTsEngineTiming });
  }

  /**
   * One push-and-render pass: serialize the scene delta (bulk on first
   * frame/page-switch/restore, else incremental), push viewport + chrome +
   * presence + background, then `core.render(now, budget)`. Returns the render
   * code (0 Full / 1 Partial / -1 uninit). Shared by the live `renderFrame` loop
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
        const status = this.applyDeltaWithRecovery(
          core,
          serializer,
          serializer.serializeBulk(),
          true,
        );
        this.needsBulk = status !== DELTA_APPLY_OK;
      } else {
        const status = this.applyDeltaWithRecovery(
          core,
          serializer,
          serializer.serializeIncremental(changedNodeIds),
          false,
        );
        if (status !== DELTA_APPLY_OK && !this.reloadRequired) this.needsBulk = true;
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
      core.setChrome(this.chromeProducer.serialize(dirty));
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
    const background = bgOverride ? cssToPixi(bgOverride.color) : theme.background;
    const backgroundPattern = bgOverride ? bgOverride.pattern : theme.backgroundPattern;
    core.setBackground(background, theme.dotColor, backgroundPattern === 'plain' ? 1 : 0);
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
        totalMs: serializeMs + viewportMs + chromeMs + presenceMs + backgroundMs,
      };
    }

    // ── Render ───────────────────────────────────────────────────────────────
    return core.render(now, RENDER_BUDGET_MS);
  }

  /**
   * Push one delta buffer to render-core and react to a rejection per the
   * render-core-audit P0 #19 status-code contract. `0` (success) returns
   * immediately. On a negative status:
   *
   * 1. Log a `console.error` with full context (code, variant name, buffer
   *    length, whether this push was BULK) and report it to
   *    {@link reportDeltaApplyError} for the dev-tools profiler.
   * 2. If the REJECTED push was incremental, attempt EXACTLY ONE recovery: a
   *    full resync (`serializer.serializeBulk()` — the same buffer a page
   *    switch sends). It unconditionally rebuilds both the Rust scene pool
   *    and the tile grid, so the partial-apply state a body-level failure can
   *    leave behind (see `RenderState::apply_deltas`'s Rust-side doc comment)
   *    is never something this layer has to reconcile field-by-field.
   * 3. If the REJECTED push was already a BULK (either the top-level call or
   *    step 2's recovery attempt), there is no further retry within this
   *    call — recursion stops here (the guard against an unbounded loop). A
   *    `Magic`/`Version` code (a deployment skew — the wasm binary and the JS
   *    bundle disagree on the wire format) can never be fixed by resyncing,
   *    so it fires {@link signalReloadRequired} instead.
   *
   * Returns the FINAL status: the recovery bulk's status when one ran, else
   * the original call's.
   */
  private applyDeltaWithRecovery(
    core: RenderCoreHandle,
    serializer: DeltaSerializerV2,
    buf: ArrayBuffer,
    isBulk: boolean,
  ): number {
    const status = core.applyDeltas(buf);
    if (status === DELTA_APPLY_OK) return status;

    const reason = deltaApplyStatusName(status);
    console.error(
      `render-core: apply_deltas rejected a ${isBulk ? 'BULK' : 'incremental'} delta ` +
        `(code=${status}, variant=${reason}, bufLen=${buf.byteLength}, wasBulk=${isBulk}). ` +
        (isBulk
          ? 'This was already the recovery attempt — no further retry this call.'
          : 'Attempting one full re-BULK resync.'),
    );
    reportDeltaApplyError(status, reason, isBulk);

    if (isBulk) {
      if (isDeploymentSkewStatus(status)) {
        this.signalReloadRequired(status, reason);
      }
      return status;
    }

    return this.applyDeltaWithRecovery(core, serializer, serializer.serializeBulk(), true);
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

  /** Push the camera into render-core from the current viewport + canvas size. */
  pushViewport(): void {
    if (!this.core || !this.canvas || !this.context) return;
    const { x, y, scale } = this.context.state.getViewport();
    this.pushCamera(x, y, scale);
  }

  /**
   * The render-core viewport SINK for `ViewportManager`. The host registers
   * `new ViewportManager(engine.viewportSink)` so the SAME system that mutates a
   * Pixi container transform under the PixiJS engine pushes `set_viewport` here.
   * Closes over the canvas size + dpr; the system supplies the camera triple.
   */
  get viewportSink(): (x: number, y: number, scale: number) => void {
    return (x, y, scale) => this.pushCamera(x, y, scale);
  }

  /**
   * Push a camera triple to render-core, converting the viewport's SCREEN-CSS pan
   * into render-core's WORLD-space pan. The `ViewportState.x/y` the provider holds
   * is a SCREEN-pixel translation — the PixiJS engine applies it verbatim as the
   * content container's `position.set(x, y)` (device pan `x·dpr` under the dpr
   * resolution). render-core's `set_viewport` instead takes pan in WORLD units
   * (`Viewport.tx/ty`), and composes the on-screen translation as `tx·scale·dpr`
   * at blit time. So to land the same device translation the screen pan must be
   * divided by `scale`: `tx = x / scale` ⇒ `tx·scale·dpr = x·dpr`. Without this
   * the two renderers' content diverges by a factor of `scale` on every pan — the
   * exact misalignment the 9c.1 shadow-SSIM harness surfaced. A non-positive
   * scale guards to a 0 pan (degenerate; the camera is unusable anyway).
   */
  private pushCamera(x: number, y: number, scale: number): void {
    if (!this.core || !this.canvas) return;
    const worldTx = scale > 0 ? x / scale : 0;
    const worldTy = scale > 0 ? y / scale : 0;
    this.core.setViewport(worldTx, worldTy, scale, this.canvas.width, this.canvas.height, this.dpr);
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
   * The host (apps/web) registers the returned channel into its module-level
   * export seam (`setActiveExportChannel`) on init + clears it on destroy — the
   * same lifecycle as the text-layout read-back source, but pulled from OUTSIDE
   * because that seam lives in apps/web (the renderer can't import it). REUSES
   * {@link createRenderCoreExportChannel} verbatim — no re-implementation.
   *
   * Returns `null` when the handle didn't inject the export exports (an older
   * build / a test stub / the PixiJS fallback), so the export op degrades to
   * "raster export unavailable" (never-silent) instead of throwing.
   */
  public getExportChannel(): ExportChannel | null {
    const exports = this.core?.rasterExport;
    if (!exports) return null;
    // Resolve the interned id against the CURRENT serializer at call time (not
    // captured) — a page switch swaps `this.serializer` to a fresh interned-id
    // space, and after destroy it's null (→ undefined → the channel returns null).
    return createRenderCoreExportChannel(exports, (id) => this.serializer?.internedId(id));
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
    // `reinit_gl` dropped the Rust RenderState — its font + asset GPU pools are
    // EMPTY. The bulk re-apply re-seeds the scene mirror, but the font/asset
    // bytes travel on their OWN channels (not the delta), so they must be
    // re-pushed explicitly or text renders in the fallback face + images vanish
    // until the next page switch re-runs `bindGraph`. Re-push BOTH now.
    if (this.serializer) {
      this.pushAllFonts(this.serializer);
      this.pushAllAssets(this.serializer);
    }
    this.markDirty();
  }

  destroy(): void {
    this.destroyed = true;

    // Release any decode acquirers parked on a slot — they re-check `destroyed`
    // after the await and bail, so no orphaned image-push runs post-teardown.
    this.decodeWaiters.splice(0).forEach((resolve) => resolve());

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    for (const unsub of this.wakeUnsubs) unsub();
    this.wakeUnsubs = [];

    const canvas = this.canvas;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('pointermove', this.onPointer);
      canvas.removeEventListener('pointerup', this.onPointerUp);
      canvas.removeEventListener('pointercancel', this.onPointerUp);
      canvas.removeEventListener('pointerleave', this.onPointerLeave);
    }

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.dprQuery && this.dprQueryListener) {
      this.dprQuery.removeEventListener('change', this.dprQueryListener);
      this.dprQuery = null;
      this.dprQueryListener = null;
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
