import type { Renderer, Container } from 'pixi.js';
import type { DirtyTracker } from './DirtyTracker';
import type { ViewportManager } from './ViewportManager';
import type { CursorManager } from './CursorManager';
import type { NodeSync } from '../renderers/NodeSync';
import type { BackgroundRenderer } from '../renderers/BackgroundRenderer';
import type { SelectionRenderer } from '../renderers/SelectionRenderer';
import type { MarqueeRenderer } from '../renderers/MarqueeRenderer';
import type { CornerRadiusRenderer } from '../renderers/CornerRadiusRenderer';
import type { CreationPreviewRenderer } from '../renderers/CreationPreview';
import type { CreationHandler } from '../handlers/CreationHandler';
import type { InteractionHandler } from '../handlers/InteractionHandler';
import { useViewportStore } from '@/store/viewport';

export interface RenderLoopDeps {
  dirtyTracker: DirtyTracker;
  viewportManager: ViewportManager;
  cursorManager: CursorManager;
  nodeSync: NodeSync;
  backgroundRenderer: BackgroundRenderer;
  selectionRenderer: SelectionRenderer;
  marqueeRenderer: MarqueeRenderer;
  cornerRadiusRenderer: CornerRadiusRenderer;
  creationPreview: CreationPreviewRenderer;
  creationHandler: CreationHandler;
  interactionHandler: InteractionHandler;
  getScreenSize: () => { width: number; height: number };
  renderer: Renderer;
  stage: Container;
}

export class RenderLoop {
  private readonly dirtyTracker: DirtyTracker;
  private readonly viewportManager: ViewportManager;
  private readonly cursorManager: CursorManager;
  private readonly nodeSync: NodeSync;
  private readonly backgroundRenderer: BackgroundRenderer;
  private readonly selectionRenderer: SelectionRenderer;
  private readonly marqueeRenderer: MarqueeRenderer;
  private readonly cornerRadiusRenderer: CornerRadiusRenderer;
  private readonly creationPreview: CreationPreviewRenderer;
  private readonly creationHandler: CreationHandler;
  private readonly interactionHandler: InteractionHandler;
  private readonly getScreenSize: () => { width: number; height: number };
  private readonly renderer: Renderer;
  private readonly stage: Container;
  private animationFrameId: number | null = null;

  constructor(deps: RenderLoopDeps) {
    this.dirtyTracker = deps.dirtyTracker;
    this.viewportManager = deps.viewportManager;
    this.cursorManager = deps.cursorManager;
    this.nodeSync = deps.nodeSync;
    this.backgroundRenderer = deps.backgroundRenderer;
    this.selectionRenderer = deps.selectionRenderer;
    this.marqueeRenderer = deps.marqueeRenderer;
    this.cornerRadiusRenderer = deps.cornerRadiusRenderer;
    this.creationPreview = deps.creationPreview;
    this.creationHandler = deps.creationHandler;
    this.interactionHandler = deps.interactionHandler;
    this.getScreenSize = deps.getScreenSize;
    this.renderer = deps.renderer;
    this.stage = deps.stage;
  }

  start(): void {
    this.nodeSync.syncAll();
    this.tick();
  }

  tick = (): void => {
    this.animationFrameId = requestAnimationFrame(this.tick);

    const viewport = useViewportStore.getState();
    this.creationPreview.update(this.creationHandler.preview, viewport.x, viewport.y, viewport.scale);
    this.marqueeRenderer.update(this.interactionHandler.marquee);

    if (this.dirtyTracker.isDirty()) {
      this.processDirtyFrame(viewport);
    }

    this.renderer.render(this.stage);
  };

  private processDirtyFrame(viewport: ReturnType<typeof useViewportStore.getState>): void {
    if (this.dirtyTracker.dirtyViewport) {
      this.viewportManager.update();
    }

    if (this.dirtyTracker.dirtyBackground) {
      const { width, height } = this.getScreenSize();
      this.backgroundRenderer.draw(viewport.x, viewport.y, viewport.scale, width, height);
    }

    if (this.dirtyTracker.dirtyNodes.size > 0) {
      if (this.dirtyTracker.dirtyNodes.has('__all__')) {
        this.nodeSync.syncAll();
      } else {
        for (const id of this.dirtyTracker.dirtyNodes) {
          this.nodeSync.syncNode(id);
        }
      }
    }

    if (this.dirtyTracker.dirtyNodes.size > 0 || this.dirtyTracker.dirtySelection || this.dirtyTracker.dirtyViewport) {
      this.selectionRenderer.update();
      this.cornerRadiusRenderer.update(this.interactionHandler.isTransforming);
    }

    if (this.dirtyTracker.dirtyCursor) {
      this.cursorManager.update();
    }

    this.dirtyTracker.clear();
  }

  stop(): void {
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
  }

  destroy(): void {
    this.stop();
  }
}
