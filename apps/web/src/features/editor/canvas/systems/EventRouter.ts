import type { NavigationHandler } from '../handlers/NavigationHandler';
import type { InteractionHandler } from '../handlers/InteractionHandler';
import type { CreationHandler } from '../handlers/CreationHandler';
import type { DirtyTracker } from './DirtyTracker';

type DownHandler = 'navigation' | 'creation' | 'interaction' | null;

export class EventRouter {
  canvas: HTMLCanvasElement;
  navigationHandler: NavigationHandler;
  interactionHandler: InteractionHandler;
  creationHandler: CreationHandler;
  dirtyTracker: DirtyTracker;
  canvasRect: DOMRect;
  // Tracks which handler received pointerdown so that pointerup always goes
  // to the same handler — even if the active tool changes mid-drag.
  // Without this, switching tools while holding the mouse leaves moveState
  // or isCreating non-null, causing ghost drags on the next pointer move.
  private downHandler: DownHandler = null;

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
      this.downHandler = 'navigation';
      this.navigationHandler.onPointerDown(e);
      return;
    }

    if (e.button !== 0) return;

    if (this.creationHandler.shouldHandle()) {
      this.downHandler = 'creation';
      this.creationHandler.onPointerDown(e, this.canvasRect);
      this.dirtyTracker.dirtySelection = true;
    } else {
      this.downHandler = 'interaction';
      this.interactionHandler.onPointerDown(e, this.canvasRect);
    }
  };

  onPointerMove = (e: PointerEvent): void => {
    this.canvasRect = this.canvas.getBoundingClientRect();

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
    const handler = this.downHandler;
    this.downHandler = null;

    switch (handler) {
      case 'navigation':
        this.navigationHandler.onPointerUp();
        break;
      case 'creation':
        this.creationHandler.onPointerUp(e, this.canvasRect);
        this.dirtyTracker.dirtySelection = true;
        break;
      case 'interaction':
        this.interactionHandler.onPointerUp(e);
        break;
      // null: pointerdown was outside the canvas — nothing to clean up
    }
  };

  destroy(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
  }
}
