import type { EngineContext } from '../../core/EnginePlugin';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';
import { MIN_SCALE, MAX_SCALE, ZOOM_SENSITIVITY } from '../../config';

export class NavigationHandler extends BaseInputHandler {
  readonly name = 'navigation';
  readonly priority = 100;

  private isPanning = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private spaceDown = false;

  private handleKeyDown!: (e: KeyboardEvent) => void;
  private handleKeyUp!: (e: KeyboardEvent) => void;
  private handleBlur!: () => void;
  private handleWheel!: (e: WheelEvent) => void;

  isActiveInMode(_mode: InteractionMode): boolean {
    // NavigationHandler is always active — it handles panning/zooming in any mode.
    return true;
  }

  init(context: EngineContext): void {
    super.init(context);

    this.handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat) {
        this.spaceDown = true;
        context.state.setCursor('grab');
      }
    };

    this.handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        this.spaceDown = false;
        if (!this.isPanning) {
          context.state.setCursor(null);
        }
      }
    };

    // If the window loses focus while Space is held (e.g. Alt+Tab), the keyup
    // for Space will never fire and spaceDown stays true permanently — every
    // subsequent click would trigger panning instead of selection. Reset on blur.
    this.handleBlur = () => {
      this.spaceDown = false;
      if (!this.isPanning) context.state.setCursor(null);
    };

    this.handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const { x, y, scale } = context.state.getViewport();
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
      }
    };

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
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
    this.context.state.setCursor('grabbing');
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
    this.context.state.setCursor(null);
  }

  get isActive(): boolean {
    return this.isPanning;
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.context.canvas.removeEventListener('wheel', this.handleWheel);
  }
}
