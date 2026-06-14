import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';
import { MIN_SCALE, MAX_SCALE, ZOOM_SENSITIVITY } from '../../config';
import { hasMod } from '@repo/shared';
import { isKey } from '../../shortcuts/matching';

interface CursorManager {
  setTemporary(cursor: string): void;
  resetTemporary(): void;
}

export class NavigationHandler extends BaseInputHandler {
  readonly name = 'navigation';
  readonly priority = 100;

  private isPanning = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private spaceDown = false;
  private unsubKeyDown?: () => void;
  private unsubKeyUp?: () => void;
  private handleBlur!: () => void;
  private handleWheel!: (e: WheelEvent) => void;

  isActiveInMode(_mode: InteractionMode): boolean {
    // NavigationHandler is always active — it handles panning/zooming in any mode.
    return true;
  }

  private getCursorManager() {
    return this.context.getPlugin<CursorManager>('cursorManager');
  }

  init(context: SharedEngineContext): void {
    super.init(context);

    this.unsubKeyDown = context.keyboard.onKeydown((e: KeyboardEvent) => {
      if (isKey(e, 'space') && !e.repeat) {
        this.spaceDown = true;
        this.getCursorManager()?.setTemporary('grab');
      }
    });

    this.unsubKeyUp = context.keyboard.onKeyup((e: KeyboardEvent) => {
      if (isKey(e, 'space')) {
        this.spaceDown = false;
        if (!this.isPanning) {
          this.getCursorManager()?.resetTemporary();
        }
      }
    });

    // If the window loses focus while Space is held (e.g. Alt+Tab), the keyup
    // for Space will never fire and spaceDown stays true permanently — every
    // subsequent click would trigger panning instead of selection. Reset on blur.
    this.handleBlur = () => {
      this.spaceDown = false;
      if (!this.isPanning) this.getCursorManager()?.resetTemporary();
    };

    this.handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { x, y, scale } = context.state.getViewport();

      if (hasMod(e)) {
        // Pinch-to-zoom or Ctrl+scroll → zoom
        const direction = e.deltaY < 0 ? 1 : -1;
        const newScale = Math.min(
          MAX_SCALE,
          Math.max(MIN_SCALE, scale * Math.pow(ZOOM_SENSITIVITY, direction)),
        );

        const rect = context.canvas.getBoundingClientRect();
        const pointerX = e.clientX - rect.left;
        const pointerY = e.clientY - rect.top;

        const newX = pointerX - (pointerX - x) * (newScale / scale);
        const newY = pointerY - (pointerY - y) * (newScale / scale);

        context.state.setViewport({ x: newX, y: newY, scale: newScale });
      } else {
        // Two-finger scroll or scroll wheel → pan
        context.state.setViewport({ x: x - e.deltaX, y: y - e.deltaY });
      }
    };

    window.addEventListener('blur', this.handleBlur);
    context.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
  }

  canHandle(e: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    const { activeTool, activeSubTool } = this.context.state.getActiveTool();
    const isHand = activeTool === 'move' && activeSubTool === 'hand';
    return e.button === 1 || (e.button === 0 && (this.spaceDown || isHand));
  }

  onPointerDown(e: PointerEvent, _canvas: HTMLCanvasElement): void {
    this.isPanning = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.getCursorManager()?.setTemporary('grabbing');
  }

  onPointerMove(e: PointerEvent, _canvas: HTMLCanvasElement): void {
    if (!this.isPanning) return;

    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    const { x, y } = this.context.state.getViewport();
    this.context.state.setViewport({ x: x + dx, y: y + dy });
  }

  onPointerUp(_e: PointerEvent, _canvas: HTMLCanvasElement): void {
    if (!this.isPanning) return;
    this.isPanning = false;
    this.getCursorManager()?.resetTemporary();
  }

  get isActive(): boolean {
    return this.isPanning;
  }

  destroy(): void {
    this.unsubKeyDown?.();
    this.unsubKeyUp?.();
    window.removeEventListener('blur', this.handleBlur);
    this.context.canvas.removeEventListener('wheel', this.handleWheel);
  }
}
