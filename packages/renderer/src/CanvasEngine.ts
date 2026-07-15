import { Application, Container, GraphicsContextSystem, GlobalResourceRegistry, Rectangle } from 'pixi.js';
import type { CanvasStateProvider } from './types';
import type { EngineContext } from './core/EnginePlugin';
import type { PresenceProvider } from './core/PresenceProvider';
import { DirtyTracker } from './core/DirtyTracker';
import { RenderScheduler } from './core/RenderScheduler';
import { KeyboardEmitter } from './core/KeyboardEmitter';
import { SystemLayer } from './systems/SystemLayer';
import { InteractionLayer } from './interactions/InteractionLayer';
import { RenderingLayer } from './rendering/RenderingLayer';
import { clearPatternCache } from './shapes/BaseShape';
import type { EnginePlugin, TextEditingShim } from './core/EnginePlugin';
import { WorldTransformCache, SpatialIndex } from '@repo/engine/geometry';
import { LocalScene } from '@repo/engine/scene';
import { FULL_DETAIL } from './core/lod';

// Maximize bezier curve tessellation quality for smooth squircle corners.
GraphicsContextSystem.defaultOptions.bezierSmoothness = 0.99;

/**
 * Hard cap on consecutive recovery frames. Past this we stop re-scheduling renders
 * so a deterministic crash can't busy-loop markAll()+render every frame — the canvas
 * holds its last good frame and the rAF loop stays responsive.
 */
const MAX_RENDER_RECOVERY_FRAMES = 12;

export class CanvasEngine {
  private app: Application | null = null;
  private context: EngineContext | null = null;
  private rafId: number | null = null;
  private dirtyTracker: DirtyTracker | null = null;
  private scheduler = new RenderScheduler();
  private plugins = new Map<string, EnginePlugin>();
  private textEditing: TextEditingShim | null = null;
  private resizeObserver: ResizeObserver | null = null;
  /** Armed `(resolution: Ndppx)` query — fires on devicePixelRatio changes that
   *  ResizeObserver misses (monitor move / browser zoom); re-armed per change. */
  private dprQuery: MediaQueryList | null = null;
  private dprQueryListener: (() => void) | null = null;
  /**
   * Generic render-crash recovery state. A PixiJS stage render can throw
   * mid-pass and corrupt renderer-internal pooled state, blanking the WHOLE
   * canvas every frame thereafter. `renderFailures` counts CONSECUTIVE crashes
   * (reset on the first clean frame). See `recoverFromRenderCrash`.
   */
  private renderFailures = 0;
  private container: HTMLDivElement | null = null;
  private destroyed = false;
  private needsStageRender = false;
  /** Teardown callbacks for the wake-source subscriptions wired in init(). */
  private wakeUnsubs: Array<() => void> = [];

  readonly systems = new SystemLayer();
  readonly interactions = new InteractionLayer();
  readonly rendering = new RenderingLayer();

  async init(
    container: HTMLDivElement,
    stateProvider: CanvasStateProvider,
    presence: PresenceProvider,
  ): Promise<void> {
    const app = new Application();
    const { background } = stateProvider.getTheme();
    // NOTE: do not pass `resizeTo` — PixiJS's built-in resize observer
    // schedules render via rAF which can fire after destroy and crash on
    // destroyed containers. We manage resize manually via our own observer.
    await app.init({
      width: container.clientWidth,
      height: container.clientHeight,
      backgroundColor: background,
      antialias: true,
      resolution: window.devicePixelRatio ?? 1,
      autoDensity: true,
      bezierSmoothness: 0.99,
    });

    // If destroy() was called while we were awaiting init (e.g. React Strict
    // Mode cleanup), abort setup and tear down this half-initialized app.
    if (this.destroyed) {
      app.destroy(true);
      return;
    }

    this.container = container;

    // Manual resize observer. Resizing the canvas backing store clears it
    // (HTMLCanvasElement spec: setting width/height resets pixels), and the
    // event-loop order is rAF → ResizeObserver → paint — so the current frame's
    // tick has already run before this callback fires. Without a synchronous
    // re-render here, the browser would paint a blank canvas for one frame and
    // the next rAF wouldn't catch up until the following frame, producing a
    // visible flicker on every resize event during a continuous drag.
    const applyDensity = (): void => {
      if (!this.app || !this.container || this.destroyed) return;
      // Track the LIVE display density — a monitor move / browser-zoom step
      // changes devicePixelRatio without a CSS resize, and a stale resolution
      // upscales the whole frame (uniform blur on every node kind).
      this.app.renderer.resolution = window.devicePixelRatio ?? 1;
      this.app.renderer.resize(this.container.clientWidth, this.container.clientHeight);
      // Resizing clears the backing store — paint synchronously THIS iteration
      // to avoid a one-frame blank flicker. poll() inside renderFrame picks up
      // the new screen size (DirtyTracker compares app.screen w/h) and re-syncs
      // viewport-dependent work.
      this.scheduler.invalidate();
      this.renderFrame();
      // The sync render above handled the immediate paint; wake() guards any
      // follow-up work the resize queued (e.g. a markAll fired during render)
      // so the loop doesn't stay asleep with pending state.
      this.wake();
    };
    this.resizeObserver = new ResizeObserver(applyDensity);
    this.resizeObserver.observe(container);
    // ResizeObserver misses a pure-density change (CSS size unchanged) — watch
    // the dpr via a resolution media query, re-armed per change (the query
    // string encodes the CURRENT dpr). Mirrors RenderCoreCanvasEngine.
    const armDprWatch = (): void => {
      if (typeof window.matchMedia !== 'function') return;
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
    container.appendChild(app.canvas);
    this.app = app;

    // Disable Pixi's built-in ticker — we render manually from our rAF loop
    app.ticker.autoStart = false;
    app.ticker.stop();

    const backgroundLayer = new Container();
    const contentLayer = new Container();
    const uiLayer = new Container();
    app.stage.addChild(backgroundLayer, contentLayer, uiLayer);

    // All pointer input arrives as raw DOM events on the canvas and is
    // hit-tested through the engine's own `hitTest` — the stage's federated
    // event system is never read. Disable it so Pixi doesn't walk the display
    // list on every pointermove.
    this.app.stage.eventMode = 'none';
    this.app.stage.interactiveChildren = false;

    this.dirtyTracker = new DirtyTracker(stateProvider, app, presence);

    const keyboard = new KeyboardEmitter();
    keyboard.start();

    const worldTransformCache = new WorldTransformCache();
    const spatialIndex = new SpatialIndex();
    const localScene = new LocalScene(stateProvider.getGraph());

    this.context = {
      app,
      canvas: app.canvas,
      layers: { background: backgroundLayer, content: contentLayer, ui: uiLayer },
      state: stateProvider,
      presence,
      keyboard,
      dirtyTracker: this.dirtyTracker,
      getPlugin: <T>(name: string) => this.plugins.get(name) as T | undefined,
      // Preview renderers (marquee, snap, pen, pencil) + the text-doc Yjs
      // observer call this to paint while the loop may be asleep. Flag a stage
      // render, mark the scheduler dirty, and wake the rAF loop.
      requestRender: () => {
        this.needsStageRender = true;
        this.scheduler.invalidate();
        this.wake();
      },
      textEditing: null,
      worldTransformCache,
      spatialIndex,
      localScene,
      // All-on by default (scale 1). LodSystem mutates this in place when the
      // quantized zoom step changes.
      lodFlags: { ...FULL_DETAIL },
    };

    // Text editing is handled by the PM EditorView overlay mounted in apps/web.
    // We install a thin shim here that forwards state-mutating calls to the
    // CanvasStateProvider and stubs the pointer/metrics methods now owned by
    // the PM overlay.
    const ctx = this.context;
    const shim: TextEditingShim = {
      enterEditing: (nodeId: string) => {
        ctx.state.enterEditing(nodeId);
      },
      exitEditing: () => {
        ctx.state.exitEditing();
      },
      destroy: () => {},
    };
    this.textEditing = shim;
    this.context.textEditing = this.textEditing;

    this.systems.initAll(this.context);
    this.interactions.initAll(this.context);
    this.rendering.initAll(this.context);

    // Collect named plugins for getPlugin lookup
    for (const layer of [this.systems, this.interactions, this.rendering]) {
      for (const plugin of layer.getPlugins()) {
        this.plugins.set(plugin.name, plugin);
      }
    }

    // Wire pointer events with pointer capture so drag outside canvas still works.
    // Note: keyboard, wheel, and blur events are wired by individual handlers
    // (NavigationHandler, KeyboardHandler) in their init() methods.
    const canvas = app.canvas;
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointer);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('lostpointercapture', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);

    // ── Wake sources ─────────────────────────────────────────────────────────
    // The rAF loop sleeps when idle (see tick/renderFrame). EVERY change path
    // must wake it or the canvas silently goes stale. Three subscriptions cover
    // the gaps the DirtyTracker polls but can't push from:
    //
    //   1. state.subscribe — the 8 Zustand stores + canvas background + scene
    //      (scene reaches it via the scene store, bumped by attachSceneGraph's
    //      subscribeAll). This is the bulk of the dirty sources.
    //   2. presence.subscribe — gesture presence. Each pointermove writes a
    //      fresh presence object; this fires the wake so a drag re-renders
    //      every frame and sleeps on release.
    //   3. variableStore.subscribe — variable edits (mode switch, token value
    //      change). The store reference is stable for the doc's lifetime; the
    //      engine is recreated on doc remount, so a one-time subscribe is safe.
    //
    // requestRender() (preview renderers + text observer) and markAll/markNode
    // are the remaining push paths — they wake directly. A markAll fired DURING
    // a frame (LOD step, error recovery) is caught by hasPending() keeping the
    // loop alive into the next frame.
    //
    // NOTE: the LocalScene preview overlay is NOT polled by the DirtyTracker —
    // it must be waked externally. apps/web does this in useCanvasEngine via
    // `localScene.subscribe(() => engine.markDirty())`; a renderer-only consumer
    // that drives the LocalScene must replicate that wiring or overlay edits
    // won't trigger a frame.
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

    // Initial full render. markAll() queues a full resync; wake() arms the loop
    // for one frame, which then re-arms or sleeps based on the scheduler's
    // decision so the engine settles into the correct awake/asleep state.
    // Using wake() (not tick() directly) keeps the start idempotent if a wake
    // source fired synchronously while wiring the subscriptions above.
    this.dirtyTracker.markAll();
    this.scheduler.invalidate();
    this.wake();
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.app!.canvas.setPointerCapture(e.pointerId);
    this.interactions.route(e, this.app!.canvas);
  };

  private onPointer = (e: PointerEvent): void => {
    this.interactions.route(e, this.app!.canvas);
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.interactions.route(e, this.app!.canvas);
    const canvas = this.app!.canvas;
    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
  };

  private onPointerLeave = (): void => {
    // Clear hover whenever the cursor leaves the canvas — the renderer would
    // otherwise keep the last outline visible after the user moved away.
    const state = this.context?.state;
    if (state && state.getSelection().hoveredId !== null) {
      state.setHovered(null);
    }
  };

  /**
   * Render-on-demand rAF loop: run one frame, then re-arm ONLY if more work is
   * queued — otherwise sleep (rafId = null). The loop wakes again via `wake()`
   * from any wake source (store/presence/variable subscriptions, requestRender,
   * markAll/markNode). When idle, no rAF is scheduled and zero frames run.
   */
  private tick = (): void => {
    this.renderFrame();
    if (!this.dirtyTracker) {
      this.rafId = null;
      return;
    }
    if (this.scheduler.shouldKeepLooping(this.dirtyTracker.hasPending())) {
      this.rafId = requestAnimationFrame(this.tick);
    } else {
      this.rafId = null; // sleep
    }
  };

  /** Restart the rAF loop if it's currently asleep. No-op while running. */
  private wake(): void {
    if (this.destroyed) return;
    if (this.rafId === null) {
      this.rafId = requestAnimationFrame(this.tick);
    }
  }

  /**
   * One pass of the per-frame work — polling dirty state, updating systems,
   * running renderers, and submitting the stage to the GPU. Extracted from
   * tick() so the ResizeObserver can drive a synchronous render in the same
   * event-loop iteration as the resize (avoids the blank-canvas flicker).
   */
  private renderFrame(): void {
    if (!this.app || !this.dirtyTracker || !this.context) return;

    // Keep the overlay bound to the active page's scene. The active SceneGraph
    // reference changes on page switch; without this the LocalScene would keep
    // resolving structure (roots, effective nodes) against the previous page's
    // graph — which the renderer reads through — so the canvas would show
    // stale or merged page content. No-ops while the graph is unchanged.
    this.context.localScene.rebind(this.context.state.getGraph());

    // poll() is the precise diff against the last snapshot — always run it on a
    // woken frame so a change that woke us (or arrived since) is captured.
    this.dirtyTracker.poll();
    const dirty = this.dirtyTracker.flush();

    // Single source of truth: ask the RenderScheduler whether this woken frame
    // does any work. Capture the decision BEFORE consumeRender() clears the
    // one-shot needsRender flag — consume must run before the render work so an
    // invalidate() arriving mid-frame (a subscription firing synchronously
    // during render) re-arms the loop for next frame instead of being cleared.
    const shouldRun = this.scheduler.shouldRun(dirty.isEmpty, this.dirtyTracker.hasPending());
    this.scheduler.consumeRender();

    if (shouldRun) {
      // The pipeline only has work when the diff is non-empty; an explicit paint
      // (requestRender / external markDirty) or an active animation still wants a
      // bare stage render even with an empty diff.
      if (!dirty.isEmpty) {
        try {
          this.systems.update(dirty);
          this.rendering.render(dirty);
        } catch (err) {
          // If sync/render pipeline threw (e.g. PixiJS TexturePool crash during
          // shape destroy), re-mark everything dirty so the next frame retries
          // from a consistent state. Otherwise the canvas would freeze with
          // stale display objects until the next external change. hasPending()
          // now reports true, so tick() re-arms the loop to run that retry.
          console.warn('Render pipeline error, re-marking dirty:', err);
          this.dirtyTracker.markAll();
        }
      }
      this.needsStageRender = true;
    }

    if (this.needsStageRender) {
      this.needsStageRender = false;
      try {
        this.app.renderer.render(this.app.stage);
        // A clean frame means any prior corruption is gone — reset the counter
        // so a future transient crash gets the full generic-recovery budget again.
        if (this.renderFailures > 0) this.renderFailures = 0;
      } catch (err) {
        this.recoverFromRenderCrash(err);
      }
    }
  }

  /**
   * Generic, type-agnostic recovery for a PixiJS stage-render exception — a defensive
   * backstop, not a fix. On the first crash flush PixiJS's idle module-global resource pools
   * once (`GlobalResourceRegistry.release()` — a render crash can strand corrupted state
   * there that a re-sync alone can't clear; touches only idle/checked-in entries, so it's
   * safe between frames), then `markAll()` re-sync and retry. The known render crash is
   * PREVENTED at the source — see `applyEffects` for the mechanism + the proper-fix note.
   * `renderFailures` resets on the first clean frame; a hard frame cap stops a never-clearing
   * crash from busy-looping (canvas holds its last good frame, the app stays responsive).
   */
  private recoverFromRenderCrash(err: unknown): void {
    this.renderFailures += 1;
    if (this.renderFailures > MAX_RENDER_RECOVERY_FRAMES) return;

    if (this.renderFailures === 1) GlobalResourceRegistry.release();
    console.warn(`Canvas render failed (attempt ${this.renderFailures}); flushed pools + re-syncing:`, err);
    this.dirtyTracker?.markAll();
    this.needsStageRender = true;
  }

  public getLocalScene(): LocalScene | null {
    return this.context?.localScene ?? null;
  }

  /**
   * The live PixiJS Application, or null before init / after destroy. Exposed
   * for the consuming app's dev tooling (e.g. registering the PixiJS DevTools
   * `__PIXI_APP__` hook) — the renderer itself never touches globals.
   */
  public getApplication(): Application | null {
    return this.app;
  }

  public markDirty(): void {
    this.dirtyTracker?.markAll();
    this.scheduler.invalidate();
    this.wake();
  }

  /** Look up a registered plugin by name — same registry `EngineContext.getPlugin`
   *  reads; exposed publicly for harness/diagnostic consumers that hold the
   *  engine but not a plugin context (e.g. the SSIM harness reading live text
   *  layouts off `nodeSync`). */
  public getPlugin<T>(name: string): T | undefined {
    return this.plugins.get(name) as T | undefined;
  }

  /**
   * VERIFICATION-ONLY (Task 9c.1 shadow-SSIM harness). Force a synchronous full
   * render of the current scene, then extract the painted stage as a tightly-
   * packed RGBA8888 device-pixel buffer (top-left origin, row-major). Used by the
   * dual-render parity harness to SSIM-diff the PixiJS frame against render-core's
   * — the PixiJS reference capture. Returns `null` before `init()` completes.
   *
   * NOT a production path: the render-on-demand loop never calls this. It marks
   * the scene dirty + renders inline so the extract sees the up-to-date frame
   * (PixiJS's `extract` re-renders the target into an offscreen RT, so it does not
   * depend on `preserveDrawingBuffer` of the on-screen canvas).
   */
  public captureFrame(): {
    data: Uint8ClampedArray;
    width: number;
    height: number;
  } | null {
    if (!this.app || !this.context || this.destroyed) return null;
    // Drain any pending state into a fresh paint so the extract is current.
    this.dirtyTracker?.markAll();
    this.scheduler.invalidate();
    this.renderFrame();
    // Extract the FULL SCREEN region (not the stage content bbox) so the buffer
    // is the same device size as the render-core read-back. `extract.pixels`
    // (synchronous in Pixi 8) renders the target into an offscreen RT and reads
    // it back — independent of on-screen drawing-buffer preservation. The `frame`
    // is in renderer CSS units; the returned buffer is device-pixel sized
    // (frame × resolution), RGBA8888, top-left origin.
    const screen = this.app.renderer.screen;
    const { pixels, width, height } = this.app.renderer.extract.pixels({
      target: this.app.stage,
      frame: new Rectangle(0, 0, screen.width, screen.height),
    });
    return { data: Uint8ClampedArray.from(pixels), width, height };
  }

  destroy(): void {
    this.destroyed = true;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    // Detach all wake-source subscriptions so a late store/presence/variable
    // notification can't call wake() on a torn-down engine.
    for (const unsub of this.wakeUnsubs) unsub();
    this.wakeUnsubs = [];

    const canvas = this.app?.canvas;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('pointermove', this.onPointer);
      canvas.removeEventListener('pointerup', this.onPointerUp);
      canvas.removeEventListener('pointercancel', this.onPointerUp);
      canvas.removeEventListener('lostpointercapture', this.onPointerUp);
      canvas.removeEventListener('pointerleave', this.onPointerLeave);
    }

    // Disconnect our resize observer BEFORE destroying containers.
    // Any pending resize callbacks become no-ops once disconnected.
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.dprQuery && this.dprQueryListener) {
      this.dprQuery.removeEventListener('change', this.dprQueryListener);
      this.dprQuery = null;
      this.dprQueryListener = null;
    }
    this.container = null;

    // Only destroy layers if init() completed (plugins received their init call).
    // Order matters: interactions may reference renderers during cleanup,
    // so destroy interactions first, then renderers, then systems.
    if (this.context) {
      this.textEditing?.destroy();
      this.textEditing = null;
      this.interactions.destroy();
      this.rendering.destroy();
      this.systems.destroy();
      this.plugins.clear();
      this.context.keyboard.destroy();
    }

    clearPatternCache();
    this.app?.destroy(true);
    this.app = null;
    this.context = null;
  }
}
