import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { InputGesture } from '../../render-core/latency';
import type { InteractionMode } from '../../types';
import {
  BaseInputHandler,
  type EscapeContext,
  type EscapeResolution,
} from '../InteractionLayer';
import { reserveGestureInput } from '../helpers/gestureInputLatency';
import { wheelToViewport } from '../helpers/wheelToViewport';
import { hasMod } from '@repo/shared';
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
      const rect = context.canvas.getBoundingClientRect();
      const viewport = context.state.getViewport();
      const next = wheelToViewport(viewport, {
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        deltaMode: e.deltaMode,
        zoom: hasMod(e),
        horizontal: e.shiftKey,
      }, { x: e.clientX - rect.left, y: e.clientY - rect.top });
      const moved = (next.x ?? viewport.x) !== viewport.x
        || (next.y ?? viewport.y) !== viewport.y
        || (next.scale ?? viewport.scale) !== viewport.scale;
      const reservation = moved ? reserveGestureInput(context, context.canvas, 'camera', e) : null;
      try {
        context.state.setViewport(next);
      } catch (error) {
        reservation?.cancel();
        throw error;
      }
      reservation?.bind(context);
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
