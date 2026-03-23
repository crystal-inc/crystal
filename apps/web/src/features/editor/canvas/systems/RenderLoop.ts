import type { DirtyTracker } from './DirtyTracker';
import type { ViewportManager } from './ViewportManager';
import type { CursorManager } from './CursorManager';
import type { NodeSync } from '../renderers/NodeSync';
import type { BackgroundRenderer } from '../renderers/BackgroundRenderer';
import type { SelectionRenderer } from '../renderers/SelectionRenderer';
import type { CornerRadiusRenderer } from '../renderers/CornerRadiusRenderer';
import type { TransformHandler } from '../handlers/TransformHandler';
import type { CreationPreviewRenderer } from '../renderers/CreationPreview';
import type { CreationHandler } from '../handlers/CreationHandler';
import type { InteractionHandler } from '../handlers/InteractionHandler';
import { useViewportStore } from '@/store/viewport';
import { Graphics, type Renderer, type Container } from 'pixi.js';

export class RenderLoop {
  dirtyTracker: DirtyTracker;
  viewportManager: ViewportManager;
  cursorManager: CursorManager;
  nodeSync: NodeSync;
  backgroundRenderer: BackgroundRenderer;
  selectionRenderer: SelectionRenderer;
  cornerRadiusRenderer: CornerRadiusRenderer;
  transformHandler: TransformHandler;
  creationPreview: CreationPreviewRenderer;
  creationHandler: CreationHandler;
  interactionHandler: InteractionHandler;
  getScreenSize: () => { width: number; height: number };
  getDotColor: () => string;
  renderer: Renderer;
  stage: Container;
  animationFrameId: number | null = null;
  marqueeGraphics = new Graphics();

  constructor(
    dirtyTracker: DirtyTracker,
    viewportManager: ViewportManager,
    cursorManager: CursorManager,
    nodeSync: NodeSync,
    backgroundRenderer: BackgroundRenderer,
    selectionRenderer: SelectionRenderer,
    cornerRadiusRenderer: CornerRadiusRenderer,
    transformHandler: TransformHandler,
    creationPreview: CreationPreviewRenderer,
    creationHandler: CreationHandler,
    interactionHandler: InteractionHandler,
    getScreenSize: () => { width: number; height: number },
    getDotColor: () => string,
    renderer: Renderer,
    stage: Container,
  ) {
    this.dirtyTracker = dirtyTracker;
    this.viewportManager = viewportManager;
    this.cursorManager = cursorManager;
    this.nodeSync = nodeSync;
    this.backgroundRenderer = backgroundRenderer;
    this.selectionRenderer = selectionRenderer;
    this.cornerRadiusRenderer = cornerRadiusRenderer;
    this.transformHandler = transformHandler;
    this.creationPreview = creationPreview;
    this.creationHandler = creationHandler;
    this.interactionHandler = interactionHandler;
    this.getScreenSize = getScreenSize;
    this.getDotColor = getDotColor;
    this.renderer = renderer;
    this.stage = stage;
  }

  getMarqueeGraphics(): Graphics {
    return this.marqueeGraphics;
  }

  start(): void {
    this.nodeSync.syncAll();
    this.tick();
  }

  tick = (): void => {
    this.animationFrameId = requestAnimationFrame(this.tick);

    const viewport = useViewportStore.getState();
    this.creationPreview.update(
      this.creationHandler.preview,
      viewport.x,
      viewport.y,
      viewport.scale,
    );
    this.updateMarqueeGraphics(viewport);

    if (!this.dirtyTracker.isDirty()) {
      // Still need to render for preview/marquee updates
      this.renderer.render(this.stage);
      return;
    }

    if (this.dirtyTracker.dirtyViewport) {
      this.viewportManager.update();
    }

    if (this.dirtyTracker.dirtyBackground) {
      const { width, height } = this.getScreenSize();
      this.backgroundRenderer.draw(
        viewport.x,
        viewport.y,
        viewport.scale,
        width,
        height,
        this.getDotColor(),
      );
    }

    if (this.dirtyTracker.dirtyNodes.size > 0) {
      for (const id of this.dirtyTracker.dirtyNodes) {
        this.nodeSync.syncNode(id);
      }
    }

    if (this.dirtyTracker.dirtyNodes.size > 0 || this.dirtyTracker.dirtySelection || this.dirtyTracker.dirtyViewport) {
      this.selectionRenderer.update();
      this.cornerRadiusRenderer.update(this.transformHandler.isActive);
    }

    if (this.dirtyTracker.dirtyCursor) {
      this.cursorManager.update();
    }

    this.dirtyTracker.clear();
    this.renderer.render(this.stage);
  };

  updateMarqueeGraphics(viewport: {
    x: number;
    y: number;
    scale: number;
  }): void {
    this.marqueeGraphics.clear();
    const marquee = this.interactionHandler.marquee;
    if (!marquee) return;

    const sx = marquee.startX * viewport.scale + viewport.x;
    const sy = marquee.startY * viewport.scale + viewport.y;
    const sw = (marquee.currentX - marquee.startX) * viewport.scale;
    const sh = (marquee.currentY - marquee.startY) * viewport.scale;

    this.marqueeGraphics.rect(sx, sy, sw, sh);
    this.marqueeGraphics.fill({ color: '#2196F3', alpha: 0.1 });
    this.marqueeGraphics.stroke({ color: '#2196F3', width: 1 });
  }

  stop(): void {
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
  }

  destroy(): void {
    this.stop();
    this.marqueeGraphics.destroy();
  }
}
