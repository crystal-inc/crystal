import { Application, Container, GraphicsContextSystem } from 'pixi.js';
import type { CanvasStateProvider } from './types';
import type { EngineContext } from './core/EnginePlugin';
import type { PresenceProvider } from './core/PresenceProvider';
import { DirtyTracker } from './core/DirtyTracker';
import { KeyboardEmitter } from './core/KeyboardEmitter';
import { SystemLayer } from './systems/SystemLayer';
import { InteractionLayer } from './interactions/InteractionLayer';
import { RenderingLayer } from './rendering/RenderingLayer';
import { clearPatternCache } from './shapes/BaseShape';
import type { EnginePlugin, TextEditingShim } from './core/EnginePlugin';
import { WorldTransformCache } from '@repo/engine/geometry';
import { LocalScene } from '@repo/engine/scene';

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
  private plugins = new Map<string, EnginePlugin>();
  private textEditing: TextEditingShim | null = null;
  private resizeObserver: ResizeObserver | null = null;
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
    this.resizeObserver = new ResizeObserver(() => {
      if (!this.app || !this.container || this.destroyed) return;
      this.app.renderer.resize(this.container.clientWidth, this.container.clientHeight);
      this.renderFrame();
    });
    this.resizeObserver.observe(container);
    container.appendChild(app.canvas);
    this.app = app;

    // Disable Pixi's built-in ticker — we render manually from our rAF loop
    app.ticker.autoStart = false;
    app.ticker.stop();

    const backgroundLayer = new Container();
    const contentLayer = new Container();
    const uiLayer = new Container();
    app.stage.addChild(backgroundLayer, contentLayer, uiLayer);

    this.dirtyTracker = new DirtyTracker(stateProvider, app, presence);

    const keyboard = new KeyboardEmitter();
    keyboard.start();

    const worldTransformCache = new WorldTransformCache();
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
      requestRender: () => { this.needsStageRender = true; },
      textEditing: null,
      worldTransformCache,
      localScene,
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
    canvas.addEventListener('pointerleave', this.onPointerLeave);

    // Initial full render
    this.dirtyTracker.markAll();
    this.tick();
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

  private tick = (): void => {
    this.rafId = requestAnimationFrame(this.tick);
    this.renderFrame();
  };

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

    this.dirtyTracker.poll();
    const dirty = this.dirtyTracker.flush();

    if (!dirty.isEmpty) {
      try {
        this.systems.update();
        this.rendering.render(dirty);
      } catch (err) {
        // If sync/render pipeline threw (e.g. PixiJS TexturePool crash during
        // shape destroy), re-mark everything dirty so the next frame retries
        // from a consistent state. Otherwise the canvas would freeze with
        // stale display objects until the next external change.
        console.warn('Render pipeline error, re-marking dirty:', err);
        this.dirtyTracker.markAll();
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
   * Generic, type-agnostic recovery for a PixiJS stage-render exception — we never
   * inspect what threw. A render can abort mid-pass and leave renderer-internal
   * state half-built, blanking the WHOLE canvas every frame after. Force a full
   * `markAll()` re-sync so the render groups rebuild from scratch and retry next
   * frame; a one-off transient fault clears this way.
   *
   * The KNOWN deterministic crash — live `BlurFilter`s on shadow containers
   * corrupting PixiJS's batcher mid-build (`Batcher.break` → `null.textures`) — is
   * PREVENTED at the source: shadows are baked to a texture (`cacheAsTexture`, see
   * `applyEffects`) so no live shadow filter runs during frame collection. We do NOT
   * flush PixiJS's resource pools here: it doesn't help a per-build-regenerating
   * corruption and is actively harmful — it destroys in-use pooled textures and
   * bricks the renderer.
   *
   * `renderFailures` resets on the first clean frame, so a future transient crash
   * gets the full budget again. A hard frame cap stops a deterministic crash from
   * busy-looping markAll()+render every frame: past it we stop re-scheduling, so the
   * canvas holds its last good frame and the rAF loop + rest of the app stay
   * fully responsive.
   */
  private recoverFromRenderCrash(err: unknown): void {
    this.renderFailures += 1;
    if (this.renderFailures > MAX_RENDER_RECOVERY_FRAMES) return;

    console.warn(`Canvas render failed (attempt ${this.renderFailures}); re-syncing:`, err);
    this.dirtyTracker?.markAll();
    this.needsStageRender = true;
  }

  public getLocalScene(): LocalScene | null {
    return this.context?.localScene ?? null;
  }

  public markDirty(): void {
    this.dirtyTracker?.markAll();
  }

  destroy(): void {
    this.destroyed = true;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    const canvas = this.app?.canvas;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this.onPointerDown);
      canvas.removeEventListener('pointermove', this.onPointer);
      canvas.removeEventListener('pointerup', this.onPointerUp);
      canvas.removeEventListener('pointercancel', this.onPointerUp);
      canvas.removeEventListener('pointerleave', this.onPointerLeave);
    }

    // Disconnect our resize observer BEFORE destroying containers.
    // Any pending resize callbacks become no-ops once disconnected.
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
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
