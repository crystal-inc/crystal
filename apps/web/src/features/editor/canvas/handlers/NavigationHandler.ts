import { useViewportStore } from '@/store/viewport';
import { useToolStore } from '@/store/tools';
import { MIN_SCALE, MAX_SCALE, ZOOM_SENSITIVITY } from '@/constants/canvas';
import type { CursorManager } from '../systems/CursorManager';

export class NavigationHandler {
  canvas: HTMLCanvasElement;
  cursorManager: CursorManager;
  isPanning = false;
  lastPointerX = 0;
  lastPointerY = 0;
  spaceDown = false;

  handleKeyDown: (e: KeyboardEvent) => void;
  handleKeyUp: (e: KeyboardEvent) => void;
  handleWheel: (e: WheelEvent) => void;
  handleBlur: () => void;

  constructor(canvas: HTMLCanvasElement, cursorManager: CursorManager) {
    this.canvas = canvas;
    this.cursorManager = cursorManager;

    this.handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat) {
        this.spaceDown = true;
        this.cursorManager.setTemporary('grab');
      }
    };

    this.handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        this.spaceDown = false;
        if (!this.isPanning) {
          this.cursorManager.resetTemporary();
        }
      }
    };

    // If the window loses focus while Space is held (e.g. Alt+Tab), the keyup
    // for Space will never fire and spaceDown stays true permanently — every
    // subsequent click would trigger panning instead of selection. Reset on blur.
    this.handleBlur = () => {
      this.spaceDown = false;
      if (!this.isPanning) this.cursorManager.resetTemporary();
    };

    this.handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const { x, y, scale } = useViewportStore.getState();
        const direction = e.deltaY < 0 ? 1 : -1;
        const newScale = Math.min(
          MAX_SCALE,
          Math.max(MIN_SCALE, scale * Math.pow(ZOOM_SENSITIVITY, direction)),
        );

        const rect = this.canvas.getBoundingClientRect();
        const pointerX = e.clientX - rect.left;
        const pointerY = e.clientY - rect.top;

        const newX = pointerX - (pointerX - x) * (newScale / scale);
        const newY = pointerY - (pointerY - y) * (newScale / scale);

        useViewportStore.getState().setViewport({ x: newX, y: newY, scale: newScale });
      }
    };

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
  }

  shouldHandlePointerDown(e: PointerEvent): boolean {
    const { activeTool, activeSubTools } = useToolStore.getState();
    const isHand = activeTool === 'move' && activeSubTools.move === 'hand';
    return e.button === 1 || (e.button === 0 && (this.spaceDown || isHand));
  }

  onPointerDown(e: PointerEvent): void {
    this.isPanning = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.cursorManager.setTemporary('grabbing');
  }

  onPointerMove(e: PointerEvent): void {
    if (!this.isPanning) return;

    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    const { x, y } = useViewportStore.getState();
    useViewportStore.getState().setViewport({ x: x + dx, y: y + dy });
  }

  onPointerUp(): void {
    if (!this.isPanning) return;
    this.isPanning = false;
    this.cursorManager.resetTemporary();
  }

  get isActive(): boolean {
    return this.isPanning;
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.canvas.removeEventListener('wheel', this.handleWheel);
  }
}
