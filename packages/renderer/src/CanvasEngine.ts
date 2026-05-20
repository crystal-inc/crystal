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
import type { EnginePlugin } from './core/EnginePlugin';
import { TextEditingManager } from './interactions/TextEditingManager';
import { WorldTransformCache } from '@repo/engine/geometry';

// Maximize bezier curve tessellation quality for smooth squircle corners.
GraphicsContextSystem.defaultOptions.bezierSmoothness = 0.99;

export class CanvasEngine {
  private app: Application | null = null;
  private context: EngineContext | null = null;
  private rafId: number | null = null;
  private dirtyTracker: DirtyTracker | null = null;
  private plugins = new Map<string, EnginePlugin>();
  private textEditing: TextEditingManager | null = null;
  private resizeObserver: ResizeObserver | null = null;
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

    // Manual resize observer — fires renderer.resize without triggering a render.
    // Our tick loop will pick up the new screen size via DirtyTracker.
    this.resizeObserver = new ResizeObserver(() => {
      if (!this.app || !this.container) return;
      this.app.renderer.resize(this.container.clientWidth, this.container.clientHeight);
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
    };

    // Phase 4 bridge: the old textarea-based TextEditingManager is replaced by
    // the React PM overlay in apps/web. We install a thin shim here that
    // forwards the two state-mutating calls to the CanvasStateProvider and
    // stubs the cursor/metrics methods that the PM overlay now owns.
    // Phase 7 deletes TextEditingManager and replaces this shim with a
    // typed interface on EngineContext.
    this.textEditing = {
      enterEditing: (nodeId: string) => this.context!.state.enterEditing(nodeId),
      exitEditing: () => this.context!.state.exitEditing(),
      handlePointerDown: () => {},
      handlePointerDrag: () => {},
      handlePointerUp: () => {},
      handleDoubleClickWord: () => {},
      handleTripleClick: () => {},
      pollAutoResize: () => {},
      destroy: () => {},
      // Remaining getters/methods from TextEditingManager that other call sites
      // may reference — stubbed until Phase 7 removes the class entirely.
      get isEditing() { return false; },
      get editingNodeId() { return null; },
      getMetrics: () => null,
      resizeToFit: () => {},
    } as unknown as TextEditingManager;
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

  private tick = (): void => {
    this.rafId = requestAnimationFrame(this.tick);
    if (!this.app || !this.dirtyTracker || !this.context) return;

    this.dirtyTracker.poll();
    const dirty = this.dirtyTracker.flush();

    if (!dirty.isEmpty) {
      try {
        this.textEditing?.pollAutoResize(dirty.nodes);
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
        this.app!.renderer.render(this.app!.stage);
      } catch {
        // Intentionally swallow: next frame retries with fresh state.
      }
    }
  };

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
