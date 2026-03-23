import { Application, Container } from 'pixi.js';
import { DirtyTracker } from './systems/DirtyTracker';
import { RenderLoop } from './systems/RenderLoop';
import { ViewportManager } from './systems/ViewportManager';
import { CursorManager } from './systems/CursorManager';
import { EventRouter } from './systems/EventRouter';
import { NavigationHandler } from './handlers/NavigationHandler';
import { InteractionHandler } from './handlers/InteractionHandler';
import { CreationHandler } from './handlers/CreationHandler';
import { TransformHandler } from './handlers/TransformHandler';
import { CornerRadiusHandler } from './handlers/CornerRadiusHandler';
import { CornerRadiusRenderer } from './renderers/CornerRadiusRenderer';
import { NodeRegistry } from './renderers/NodeRegistry';
import { NodeSync } from './renderers/NodeSync';
import { BackgroundRenderer } from './renderers/BackgroundRenderer';
import { SelectionRenderer } from './renderers/SelectionRenderer';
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
  transformHandler: TransformHandler | null = null;
  cornerRadiusHandler: CornerRadiusHandler | null = null;
  cornerRadiusRenderer: CornerRadiusRenderer | null = null;
  nodeRegistry: NodeRegistry;
  nodeSync: NodeSync | null = null;
  backgroundRenderer: BackgroundRenderer | null = null;
  selectionRenderer: SelectionRenderer | null = null;
  creationPreview: CreationPreviewRenderer | null = null;

  backgroundLayer: Container | null = null;
  contentLayer: Container | null = null;
  uiLayer: Container | null = null;

  constructor() {
    this.dirtyTracker = new DirtyTracker();
    this.nodeRegistry = new NodeRegistry();
  }

  async init(
    container: HTMLDivElement,
    getDotColor: () => string,
    getBgColor: () => string,
  ): Promise<void> {
    this.app = new Application();
    await this.app.init({
      resizeTo: container,
      backgroundAlpha: 1,
      backgroundColor: getBgColor(),
      antialias: true,
      autoDensity: true,
      resolution: window.devicePixelRatio || 1,
    });

    container.appendChild(this.app.canvas);

    // Disable Pixi's built-in ticker — we render manually from our rAF loop
    this.app.ticker.autoStart = false;
    this.app.ticker.stop();

    // Create renderers AFTER app.init() so Graphics have a valid context
    this.backgroundRenderer = new BackgroundRenderer();
    this.selectionRenderer = new SelectionRenderer();
    this.cornerRadiusRenderer = new CornerRadiusRenderer();
    this.creationPreview = new CreationPreviewRenderer();

    // Create layers
    this.backgroundLayer = new Container();
    this.contentLayer = new Container();
    this.uiLayer = new Container();

    this.app.stage.addChild(this.backgroundLayer);
    this.app.stage.addChild(this.contentLayer);
    this.app.stage.addChild(this.uiLayer);

    // Background
    this.backgroundLayer.addChild(this.backgroundRenderer!.graphics);

    // UI layer elements
    this.uiLayer.addChild(this.selectionRenderer!.container);
    this.uiLayer.addChild(this.cornerRadiusRenderer!.container);
    this.uiLayer.addChild(this.creationPreview!.graphics);

    // Systems
    this.viewportManager = new ViewportManager(this.contentLayer);
    this.cursorManager = new CursorManager(
      this.app.canvas as HTMLCanvasElement,
    );
    this.nodeSync = new NodeSync(this.nodeRegistry, this.contentLayer);

    // Handlers
    this.navigationHandler = new NavigationHandler(
      this.app.canvas as HTMLCanvasElement,
      this.cursorManager,
    );
    this.interactionHandler = new InteractionHandler(
      this.contentLayer,
      this.nodeRegistry,
      this.dirtyTracker,
    );
    this.creationHandler = new CreationHandler();
    this.transformHandler = new TransformHandler(
      this.selectionRenderer!,
      this.dirtyTracker,
      this.cursorManager,
    );
    this.cornerRadiusHandler = new CornerRadiusHandler(
      this.cornerRadiusRenderer!,
      this.dirtyTracker,
      this.cursorManager,
    );

    // Event router
    this.eventRouter = new EventRouter(
      this.app.canvas as HTMLCanvasElement,
      this.navigationHandler,
      this.interactionHandler,
      this.creationHandler,
      this.transformHandler,
      this.cornerRadiusHandler,
      this.dirtyTracker,
    );

    // Render loop
    this.renderLoop = new RenderLoop(
      this.dirtyTracker,
      this.viewportManager,
      this.cursorManager,
      this.nodeSync,
      this.backgroundRenderer!,
      this.selectionRenderer!,
      this.cornerRadiusRenderer!,
      this.transformHandler,
      this.creationPreview!,
      this.creationHandler,
      this.interactionHandler,
      () => ({
        width: this.app!.screen.width,
        height: this.app!.screen.height,
      }),
      getDotColor,
      this.app.renderer,
      this.app.stage,
    );

    // Add marquee graphics to UI layer
    this.uiLayer.addChild(this.renderLoop.getMarqueeGraphics());

    // Subscribe to stores
    this.dirtyTracker.subscribe();

    // Start render loop
    this.renderLoop.start();
  }

  destroy(): void {
    this.renderLoop?.destroy();
    this.eventRouter?.destroy();
    this.navigationHandler?.destroy();
    this.interactionHandler?.destroy();
    this.creationHandler?.destroy();
    this.transformHandler?.destroy();
    this.cornerRadiusHandler?.destroy();
    this.cornerRadiusRenderer?.destroy();
    this.nodeSync?.destroy();
    this.backgroundRenderer?.destroy();
    this.selectionRenderer?.destroy();
    this.creationPreview?.destroy();
    this.dirtyTracker.destroy();
    this.app?.destroy(true, { children: true });
  }
}
