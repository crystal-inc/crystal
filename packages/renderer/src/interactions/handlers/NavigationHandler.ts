import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { InputGesture } from '../../render-core/latency';
import type { InteractionMode } from '../../types';
import {
  BaseInputHandler,
  type EscapeContext,
  type EscapeResolution,
} from '../InteractionLayer';
import { ZOOM_WHEEL_COEFF, MAX_WHEEL_DELTA, WHEEL_LINE_HEIGHT_PX, PAN_SPEED } from '../../config';
import { hasMod } from '@repo/shared';
import { zoomViewportToPoint } from '@repo/engine/geometry';
import { isKey } from '../../shortcuts/matching';

interface CursorManager {
  setTemporary(cursor: string): void;
  resetTemporary(): void;
}

export class NavigationHandler extends BaseInputHandler {
  readonly name = 'navigation';

  /**
   * Everything this handler does to a pointer is camera movement — panning with
   * space or a middle button, and wheel-driven zoom. One answer, no state to
   * inspect.
   */
  latencyGesture(): InputGesture {
    return 'camera';
  }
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
      const viewport = context.state.getViewport();

      // Normalize line-mode (deltaMode === 1) deltas to px ONCE — both zoom and
      // pan below consume these, so line-reporting mice/browsers don't crawl.
      // deltaMode === 2 (page) is left as-is: no real browser emits it for wheel,
      // so handling it would be speculative.
      const unit = e.deltaMode === 1 ? WHEEL_LINE_HEIGHT_PX : 1;
      const deltaX = e.deltaX * unit;
      const deltaY = e.deltaY * unit;

      if (hasMod(e)) {
        // Zoom — ONE path for every device. Trackpad pinch (Mac + Win) and
        // Ctrl/Cmd+wheel all arrive here (browsers set ctrlKey on pinch). The
        // magnitude of deltaY carries intent: pinch streams tiny deltas (smooth),
        // a mouse notch sends a big one. Clamp so a chunky notch can't overshoot
        // while pinch stays continuous, then map to an exponential factor.
        // Anchored under the pointer.
        const clamped = Math.max(-MAX_WHEEL_DELTA, Math.min(MAX_WHEEL_DELTA, deltaY));
        const factor = Math.pow(2, -clamped * ZOOM_WHEEL_COEFF);

        const rect = context.canvas.getBoundingClientRect();
        const pointerX = e.clientX - rect.left;
        const pointerY = e.clientY - rect.top;

        context.state.setViewport(
          zoomViewportToPoint(viewport, pointerX, pointerY, viewport.scale * factor),
        );
      } else if (e.shiftKey) {
        // Shift + scroll → horizontal pan. A mouse wheel only reports deltaY, so
        // route the active axis to X — the standard "lock to horizontal" modifier
        // (matches the reference design tool). Firefox pre-swaps the axes under
        // Shift so the delta arrives in deltaX, Chrome leaves it in deltaY;
        // `deltaX || deltaY` covers both without double-counting.
        const amount = deltaX !== 0 ? deltaX : deltaY;
        context.state.setViewport({
          x: viewport.x - amount * PAN_SPEED,
          y: viewport.y,
        });
      } else {
        // Two-finger scroll or scroll wheel → pan, scaled to keep up with the gesture.
        context.state.setViewport({
          x: viewport.x - deltaX * PAN_SPEED,
          y: viewport.y - deltaY * PAN_SPEED,
        });
      }
    };

    window.addEventListener('blur', this.handleBlur);
    (context.interactionSurface ?? context.canvas).addEventListener(
      'wheel',
      this.handleWheel,
      { passive: false },
    );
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

  onEscape({ pointerEvent, canvas }: EscapeContext): EscapeResolution {
    this.onPointerUp(pointerEvent, canvas);
    return { handled: true, releasePointer: true };
  }

  get isActive(): boolean {
    return this.isPanning;
  }

  destroy(): void {
    this.unsubKeyDown?.();
    this.unsubKeyUp?.();
    window.removeEventListener('blur', this.handleBlur);
    (this.context.interactionSurface ?? this.context.canvas).removeEventListener(
      'wheel',
      this.handleWheel,
    );
  }
}
