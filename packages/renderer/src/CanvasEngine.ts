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

export class CanvasEngine {
  private app: Application | null = null;
  private context: EngineContext | null = null;
  private rafId: number | null = null;
  private dirtyTracker: DirtyTracker | null = null;
  private plugins = new Map<string, EnginePlugin>();
  private textEditing: TextEditingShim | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private container: HTMLDivElement | null = null;
  private destroyed = false;
  private needsStageRender = false;
  /** Timestamp of the previous frame; null until the first frame runs. */
  private lastFrameTime: number | null = null;
  /**
   * Set when a plugin calls requestAnimation() during a frame; consumed (reset)
   * by shouldKeepAnimating() once per frame. When no plugin re-requests, idle
   * frames stay cheap — no continuous repaint.
   */
  private wantsAnimation = false;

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
      requestAnimation: () => { this.requestAnimation(); },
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
    this.renderFrame(performance.now());
  };

  /**
   * Compute the milliseconds elapsed since the previous frame. Returns 0 on
   * the very first frame (no prior timestamp), then the delta thereafter.
   * Exposed for testing the deltaMs math without driving a full rAF loop.
   */
  computeFrameDelta(now: number): number {
    const delta = this.lastFrameTime === null ? 0 : now - this.lastFrameTime;
    this.lastFrameTime = now;
    return delta;
  }

  /**
   * Dispatch tick(deltaMs) to every registered plugin (across all three
   * layers) that defines it. Plugins without a tick method are skipped.
   * Exposed for testing the dispatch + keep-animating path without a real
   * PixiJS Application.
   */
  tickPlugins(deltaMs: number): void {
    for (const layer of [this.systems, this.interactions, this.rendering]) {
      for (const plugin of layer.getPlugins()) {
        plugin.tick?.(deltaMs);
      }
    }
  }

  /** Plugins call this from tick() to keep the loop rendering while animating. */
  requestAnimation(): void {
    this.wantsAnimation = true;
  }

  /**
   * Returns whether the loop should render the next frame even on an idle
   * scene, and CONSUMES the flag (resets it) so a single requestAnimation()
   * keeps exactly one extra frame alive. Animating plugins re-request every
   * frame; when none does, this returns false and idle frames stay cheap.
   */
  shouldKeepAnimating(): boolean {
    const wants = this.wantsAnimation;
    this.wantsAnimation = false;
    return wants;
  }

  /**
   * One pass of the per-frame work — polling dirty state, updating systems,
   * running renderers, ticking plugins, and submitting the stage to the GPU.
   * Extracted from tick() so the ResizeObserver can drive a synchronous render
   * in the same event-loop iteration as the resize (avoids the blank-canvas
   * flicker).
   */
  private renderFrame(now: number = performance.now()): void {
    if (!this.app || !this.dirtyTracker || !this.context) return;

    const deltaMs = this.computeFrameDelta(now);

    // An animating plugin asked us to render this frame on the previous tick;
    // consume the request so the GPU submit below runs even on an idle scene.
    const keepAnimating = this.shouldKeepAnimating();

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

    // Plugin per-frame timers run after the scene render. A plugin that wants
    // continuous animation re-arms wantsAnimation here, which keeps the next
    // frame's GPU submit alive even with an empty dirty set.
    this.tickPlugins(deltaMs);

    if (this.needsStageRender || keepAnimating) {
      this.needsStageRender = false;
      try {
        this.app.renderer.render(this.app.stage);
      } catch {
        // Intentionally swallow: next frame retries with fresh state.
      }
    }
  }

  public getLocalScene(): LocalScene | null {
    return this.context?.localScene ?? null;
  }

  /**
   * Capture a node's rendered subtree (e.g. a screen frame) as an image data
   * URL via the PixiJS extract system. Returns `null` when no app is mounted or
   * the node has no live shape (not on the active page, or not yet synced).
   * Used by the AI agent's vision self-correction — it screenshots a committed
   * screen and feeds it to a multimodal model for a layout critique.
   */
  async captureNode(
    nodeId: string,
    opts: { resolution?: number; format?: 'png' | 'jpg' | 'webp'; quality?: number } = {},
  ): Promise<string | null> {
    if (!this.app) return null;
    const nodeSync = this.plugins.get('nodeSync') as
      | { getShape(id: string): { container: Container } | undefined }
      | undefined;
    const shape = nodeSync?.getShape(nodeId);
    if (!shape) return null;
    try {
      return await this.app.renderer.extract.base64({
        target: shape.container,
        resolution: opts.resolution ?? 1,
        format: opts.format ?? 'png',
        quality: opts.quality ?? 0.9,
      });
    } catch {
      // Extract can throw on a cross-origin-tainted texture or a torn-down
      // target — degrade to "no snapshot" rather than crash the agent.
      return null;
    } finally {
      // `extract` renders the target to an offscreen RenderTexture on the SAME
      // live renderer and leaves the screen render target out of sync (the GL
      // viewport stays at the capture-texture size; PixiJS's render-target cache
      // still believes it's the screen, so every later frame skips re-applying
      // the viewport and the live canvas renders into a wrong-sized viewport — a
      // persistent blank canvas, NOT a context loss). Poking the raw GL viewport
      // doesn't stick (PixiJS re-applies its cached value), so force PixiJS's OWN
      // screen reconfigure — the same `resize` path the ResizeObserver uses,
      // which rebuilds the root render target + viewport + cache. Toggle the size
      // to defeat any same-size short-circuit; the +1 frame is never rendered.
      try {
        const renderer = this.app?.renderer;
        const el = this.container;
        if (renderer && el) {
          const w = el.clientWidth;
          const h = el.clientHeight;
          if (w > 0 && h > 0) {
            renderer.resize(w, h + 1);
            renderer.resize(w, h);
          }
        }
      } catch {
        /* renderer torn down mid-capture — nothing to reset */
      }
      this.dirtyTracker?.markAll();
      this.needsStageRender = true;
    }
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
