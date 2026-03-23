import { Application, Container } from 'pixi.js';
import { useThemeColor } from '@/hooks/useThemeColor';
import { DirtyTracker } from './systems/DirtyTracker';
import { RenderLoop } from './systems/RenderLoop';
import { ViewportManager } from './systems/ViewportManager';
import { CursorManager } from './systems/CursorManager';
import { EventRouter } from './systems/EventRouter';
import { NavigationHandler } from './handlers/NavigationHandler';
import { InteractionHandler } from './handlers/InteractionHandler';
import { CreationHandler } from './handlers/CreationHandler';
import { CornerRadiusRenderer } from './renderers/CornerRadiusRenderer';
import { ClipboardHandler } from './handlers/ClipboardHandler';
import { NodeRegistry } from './renderers/NodeRegistry';
import { NodeSync } from './renderers/NodeSync';
import { BackgroundRenderer } from './renderers/BackgroundRenderer';
import { SelectionRenderer } from './renderers/SelectionRenderer';
import { MarqueeRenderer } from './renderers/MarqueeRenderer';
import { CreationPreviewRenderer } from './renderers/CreationPreview';

export class CanvasEngine {
  app: Application | null = null;
  dirtyTracker: DirtyTracker;
  renderLoop: RenderLoop | null = null;
  viewportManager: ViewportManager | null = null;
  cursorManager: CursorManager | null = null;
  eventRouter: EventRouter | null = null;
  navigationHandler: NavigationHandler | null = null;
  interactionHandler: InteractionHandler | null = null;
  creationHandler: CreationHandler | null = null;
  clipboardHandler: ClipboardHandler | null = null;
  nodeRegistry: NodeRegistry;
  nodeSync: NodeSync | null = null;
  backgroundRenderer: BackgroundRenderer | null = null;
  selectionRenderer: SelectionRenderer | null = null;
  cornerRadiusRenderer: CornerRadiusRenderer | null = null;
  marqueeRenderer: MarqueeRenderer | null = null;
  creationPreview: CreationPreviewRenderer | null = null;

  backgroundLayer: Container | null = null;
  contentLayer: Container | null = null;
  uiLayer: Container | null = null;

  constructor() {
    this.dirtyTracker = new DirtyTracker();
    this.nodeRegistry = new NodeRegistry();
  }

  async init(container: HTMLDivElement): Promise<void> {
    await this.initPixiApp(container);
    this.setupLayers();
    this.createRenderers();
    this.createSystemsAndHandlers();

    this.dirtyTracker.subscribe();
    this.renderLoop!.start();
  }

  private async initPixiApp(container: HTMLDivElement): Promise<void> {
    this.app = new Application();
    await this.app.init({
      resizeTo: container,
      backgroundAlpha: 1,
      backgroundColor: useThemeColor.getCssVar('--canvas-bg'),
      antialias: true,
      autoDensity: true,
      resolution: window.devicePixelRatio || 1,
    });

    container.appendChild(this.app.canvas);

    // Disable Pixi's built-in ticker — we render manually from our rAF loop
    this.app.ticker.autoStart = false;
    this.app.ticker.stop();
  }

  private setupLayers(): void {
    this.backgroundLayer = new Container();
    this.contentLayer = new Container();
    this.uiLayer = new Container();

    this.app!.stage.addChild(this.backgroundLayer);
    this.app!.stage.addChild(this.contentLayer);
    this.app!.stage.addChild(this.uiLayer);
  }

  private createRenderers(): void {
    this.backgroundRenderer = new BackgroundRenderer();
    this.selectionRenderer = new SelectionRenderer();
    this.cornerRadiusRenderer = new CornerRadiusRenderer();
    this.marqueeRenderer = new MarqueeRenderer();
    this.creationPreview = new CreationPreviewRenderer();

    this.backgroundLayer!.addChild(this.backgroundRenderer.graphics);
    this.uiLayer!.addChild(this.selectionRenderer.container);
    this.uiLayer!.addChild(this.cornerRadiusRenderer.container);
    this.uiLayer!.addChild(this.marqueeRenderer.graphics);
    this.uiLayer!.addChild(this.creationPreview.graphics);
  }

  private createSystemsAndHandlers(): void {
    const canvas = this.app!.canvas as HTMLCanvasElement;

    this.viewportManager = new ViewportManager(this.contentLayer!);
    this.cursorManager = new CursorManager(canvas);
    this.nodeSync = new NodeSync(this.nodeRegistry, this.contentLayer!);

    this.navigationHandler = new NavigationHandler(canvas, this.cursorManager);
    this.interactionHandler = new InteractionHandler(
      this.contentLayer!,
      this.nodeRegistry,
      this.dirtyTracker,
      this.selectionRenderer!,
      this.cornerRadiusRenderer!,
      this.cursorManager,
    );
    this.creationHandler = new CreationHandler();
    this.clipboardHandler = new ClipboardHandler(this.app!.canvas as HTMLCanvasElement);

    this.eventRouter = new EventRouter(
      canvas,
      this.navigationHandler,
      this.interactionHandler,
      this.creationHandler,
      this.dirtyTracker,
    );

    this.renderLoop = new RenderLoop({
      dirtyTracker: this.dirtyTracker,
      viewportManager: this.viewportManager,
      cursorManager: this.cursorManager,
      nodeSync: this.nodeSync,
      backgroundRenderer: this.backgroundRenderer!,
      selectionRenderer: this.selectionRenderer!,
      marqueeRenderer: this.marqueeRenderer!,
      cornerRadiusRenderer: this.cornerRadiusRenderer!,
      creationPreview: this.creationPreview!,
      creationHandler: this.creationHandler,
      interactionHandler: this.interactionHandler,
      getScreenSize: () => ({ width: this.app!.screen.width, height: this.app!.screen.height }),
      renderer: this.app!.renderer,
      stage: this.app!.stage,
    });
  }

  destroy(): void {
    this.renderLoop?.destroy();
    this.eventRouter?.destroy();
    this.navigationHandler?.destroy();
    this.interactionHandler?.destroy();
    this.creationHandler?.destroy();
    this.clipboardHandler?.destroy();
    this.cornerRadiusRenderer?.destroy();
    this.nodeSync?.destroy();
    this.backgroundRenderer?.destroy();
    this.selectionRenderer?.destroy();
    this.marqueeRenderer?.destroy();
    this.creationPreview?.destroy();
    this.dirtyTracker.destroy();
    this.app?.destroy(true, { children: true });
  }
}
