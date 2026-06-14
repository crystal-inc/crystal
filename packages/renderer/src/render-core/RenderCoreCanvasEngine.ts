// packages/renderer/src/render-core/RenderCoreCanvasEngine.ts
import type { CanvasStateProvider } from '../types';
import type { SharedEngineContext, EnginePlugin, TextEditingShim } from '../core/EnginePlugin';
import type { PresenceProvider } from '../core/PresenceProvider';
import { DirtyTracker } from '../core/DirtyTracker';
import { RenderScheduler } from '../core/RenderScheduler';
import { KeyboardEmitter } from '../core/KeyboardEmitter';
import { SystemLayer } from '../systems/SystemLayer';
import { InteractionLayer } from '../interactions/InteractionLayer';
import { WorldTransformCache, SpatialIndex } from '@repo/engine/geometry';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { FULL_DETAIL } from '../core/lod';
import { DeltaSerializerV2 } from './DeltaSerializerV2';
import { createPresenceModifierBridge, type PresenceModifierBridge } from './PresenceModifierBridge';
import { ChromeProducer } from './ChromeProducer';
import { onFontRegistered, getAllRegistered } from '../shapes/text/harfbuzzjs/fontRegistry';

/**
 * Structural subset of `LoadedRenderCore` (apps/web `spike/loadRenderCore.ts`)
 * the fork drives. Declared HERE so the renderer package stays free of the wasm
 * import + the `@repo/render-core` dependency — apps/web loads the module and
 * injects a handle that satisfies this shape. Mirrors the wasm export surface
 * used by the per-frame loop + the recovery/teardown paths.
 */
export interface RenderCoreHandle {
  /** Apply a scene delta `ArrayBuffer` (bulk or incremental) to the Rust mirror. */
  applyDeltas(buf: ArrayBuffer): void;
  /** Push the camera (world x/y + scale, device w/h, dpr) into the core. */
  setViewport(x: number, y: number, scale: number, w: number, h: number, dpr: number): void;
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
  /** `true` between a context loss and a successful restore (render() no-ops). */
  isContextLost(): boolean;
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
  private destroyed = false;
  /** Re-arm the loop next frame to drain a timesliced (Partial) core render. */
  private corePartialPending = false;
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

    // Keep the GL backing store in step with the container, then repaint
    // synchronously this iteration (resizing clears the backing store; the
    // viewport push next frame re-syncs screen size).
    this.resizeObserver = new ResizeObserver(() => {
      if (!this.canvas || this.destroyed) return;
      const w = Math.round(container.clientWidth * this.dpr);
      const h = Math.round(container.clientHeight * this.dpr);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      this.scheduler.invalidate();
      this.renderFrame();
      this.wake();
    });
    this.resizeObserver.observe(container);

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

    // Pointer input → InteractionLayer, with pointer capture for off-canvas drag.
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointer);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);

    // Wake sources — identical to the PixiJS engine.
    const wake = () => {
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
    this.bridge = createPresenceModifierBridge(
      this.core!,
      (id) => serializer.internedId(id),
      (id) => {
        const node = graph.getNode(id);
        if (!node) return undefined;
        const t = node.components.transform;
        return { x: t.x, y: t.y, width: t.width, height: t.height, rotation: t.rotation };
      },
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
    const push = (family: string, weight: number, italic: boolean, buffer: ArrayBuffer): void => {
      if (!this.core) return;
      const id = serializer.resolveFontId(family, weight, italic);
      this.core.registerFont(id, new Uint8Array(buffer), { weight, italic });
    };
    for (const entry of getAllRegistered()) {
      push(entry.family, entry.weight, entry.italic, entry.buffer);
    }
    return onFontRegistered((entry) => push(entry.family, entry.weight, entry.italic, entry.buffer));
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
    } else {
      // Keep the overlay bound to the active page's graph (no-op when unchanged).
      this.context.localScene.rebind(liveGraph);
    }

    this.dirtyTracker.poll();
    const dirty = this.dirtyTracker.flush();

    const shouldRun = this.scheduler.shouldRun(dirty.isEmpty, this.dirtyTracker.hasPending());
    this.scheduler.consumeRender();

    if (!shouldRun && !this.corePartialPending) return;

    if (!dirty.isEmpty) {
      // Systems run first (LOD flags, spatial index, viewport sink, auto-layout)
      // so their per-frame derived state is current before the delta serializes.
      this.systems.update(dirty);
    }

    // Push delta → viewport → chrome → presence → background → render. Factored
    // into `pushAndRender` so the deterministic `settleToFull` capture affordance
    // shares the EXACT same per-frame work (no second, drifting code path).
    const code = this.pushAndRender(performance.now());
    // A Partial (timesliced) render re-arms the loop next frame to drain.
    this.corePartialPending = code === RENDER_PARTIAL;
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
  private pushAndRender(now: number): number {
    const core = this.core;
    const serializer = this.serializer;
    if (!core || !serializer || !this.context) return -1;

    // ── Scene delta ──────────────────────────────────────────────────────────
    // A bulk re-seed on the first frame / page switch / restore; otherwise the
    // incremental dirty-pull (overlay-aware inside the serializer).
    if (this.needsBulk) {
      core.applyDeltas(serializer.serializeBulk());
      this.needsBulk = false;
    } else {
      core.applyDeltas(serializer.serializeIncremental());
    }

    // ── Viewport ─────────────────────────────────────────────────────────────
    // The ViewportManager system pushes the camera via this engine's render-core
    // sink (the host registers `new ViewportManager(engine.viewportSink)`), which
    // runs inside `systems.update`. We push once more explicitly to cover a
    // drain frame (empty dirty, corePartialPending) where systems didn't run, so
    // the camera is always current for the timesliced continuation.
    this.pushViewport();

    // ── Chrome ───────────────────────────────────────────────────────────────
    if (this.chromeProducer) {
      core.setChrome(this.chromeProducer.serialize());
    }

    // ── Presence (gesture overlays) ──────────────────────────────────────────
    if (this.bridge) {
      this.bridge.apply(this.context.presence.getLocalPresence());
    }

    // ── Background ───────────────────────────────────────────────────────────
    const { background, dotColor, backgroundPattern } = this.context.state.getTheme();
    core.setBackground(background, dotColor, backgroundPattern === 'plain' ? 1 : 0);

    // ── Render ───────────────────────────────────────────────────────────────
    return core.render(now, RENDER_BUDGET_MS);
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

  public markDirty(): void {
    this.dirtyTracker?.markAll();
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
    this.markDirty();
  }

  destroy(): void {
    this.destroyed = true;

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
    this.serializer?.dispose();
    this.serializer = null;
    this.bridge = null;
    this.chromeProducer = null;
    // The host owns the render-core handle's GL teardown (it loaded the module);
    // the engine just drops its reference.
    this.core = null;
    this.canvas = null;
    this.context = null;
  }
}
