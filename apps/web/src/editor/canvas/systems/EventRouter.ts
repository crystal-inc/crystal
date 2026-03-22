import type { NavigationHandler } from '../handlers/NavigationHandler';
import type { InteractionHandler } from '../handlers/InteractionHandler';
import type { CreationHandler } from '../handlers/CreationHandler';
import type { DirtyTracker } from './DirtyTracker';

export class EventRouter {
  canvas: HTMLCanvasElement;
  navigationHandler: NavigationHandler;
  interactionHandler: InteractionHandler;
  creationHandler: CreationHandler;
  dirtyTracker: DirtyTracker;
  canvasRect: DOMRect;

  constructor(
    canvas: HTMLCanvasElement,
    navigationHandler: NavigationHandler,
    interactionHandler: InteractionHandler,
    creationHandler: CreationHandler,
    dirtyTracker: DirtyTracker,
  ) {
    this.canvas = canvas;
    this.navigationHandler = navigationHandler;
    this.interactionHandler = interactionHandler;
    this.creationHandler = creationHandler;
    this.dirtyTracker = dirtyTracker;
    this.canvasRect = canvas.getBoundingClientRect();

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
  }

  onPointerDown = (e: PointerEvent): void => {
    this.canvasRect = this.canvas.getBoundingClientRect();

    if (this.navigationHandler.shouldHandlePointerDown(e)) {
      this.navigationHandler.onPointerDown(e);
      return;
    }

    if (e.button !== 0) return;

    if (this.creationHandler.shouldHandle()) {
      this.creationHandler.onPointerDown(e, this.canvasRect);
      this.dirtyTracker.dirtySelection = true;
    } else {
      this.interactionHandler.onPointerDown(e, this.canvasRect);
    }
  };

  onPointerMove = (e: PointerEvent): void => {
    if (this.navigationHandler.isActive) {
      this.navigationHandler.onPointerMove(e);
      return;
    }

    if (this.creationHandler.shouldHandle()) {
      this.creationHandler.onPointerMove(e, this.canvasRect);
    } else {
      this.interactionHandler.onPointerMove(e, this.canvasRect);
    }
  };

  onPointerUp = (e: PointerEvent): void => {
    if (this.navigationHandler.isActive) {
      this.navigationHandler.onPointerUp();
      return;
    }

    if (this.creationHandler.shouldHandle()) {
      this.creationHandler.onPointerUp(e, this.canvasRect);
      this.dirtyTracker.dirtySelection = true;
    } else {
      this.interactionHandler.onPointerUp();
    }
  };

  destroy(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
  }
}
