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
import { hasMod, isKey } from '@repo/shared';

interface CursorManager {
  setTemporary(cursor: string): void;
  resetTemporary(): void;
}

export class NavigationHandler extends BaseInputHandler {
  readonly name = 'navigation';

  /**
   * Everything this handler does to a pointer is camera movement, panning with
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
  private cameraDragButton: number | null = null;
  private cameraDragBounds: DOMRect | null = null;
  private spaceDown = false;
  private unsubKeyDown?: () => void;
  private unsubKeyUp?: () => void;
  private handleBlur!: () => void;
  private handleWheel!: (e: WheelEvent) => void;
  private acknowledgeCamera(
    kind: 'drag' | 'wheel',
    event: MouseEvent,
    bounds: DOMRect,
  ): void {
    const { cameraGesturePreview, canvas, state } = this.context;
    if (!cameraGesturePreview || !event.isTrusted) return;
    const { x, y, scale } = state.getViewport();
    cameraGesturePreview.acknowledge({
      kind,
      timeMs: performance.timeOrigin + event.timeStamp,
      dragButton: this.cameraDragButton,
      point: [event.clientX, event.clientY],
      bounds: [bounds.left, bounds.top, bounds.width, bounds.height],
      camera: [
        x / scale,
        y / scale,
        scale,
        canvas.width,
        canvas.height,
        window.devicePixelRatio || 1,
      ],
    });
  }

  isActiveInMode(_mode: InteractionMode): boolean {
    // NavigationHandler is always active. It handles panning/zooming in any mode.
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
    // for Space will never fire and spaceDown stays true permanently: every
    // subsequent click would trigger panning instead of selection. Reset on blur.
    this.handleBlur = () => {
      this.spaceDown = false;
      this.context.cameraGesturePreview?.cancel();
      if (!this.isPanning) this.getCursorManager()?.resetTemporary();
    };

    this.handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = context.canvas.getBoundingClientRect();
      const wheel = {
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        deltaMode: e.deltaMode,
        zoom: hasMod(e),
        horizontal: e.shiftKey,
      };
      const pointer = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const before = context.state.getViewport();
      const reservation = reserveGestureInput(
        context,
        context.canvas,
        'camera',
        e,
      );
      try {
        context.state.setViewport(
          (camera) => wheelToViewport(camera, wheel, pointer),
          wheel.zoom ? 'zooming' : undefined,
        );
      } catch (error) {
        reservation?.cancel();
        throw error;
      }
      // A step under a device pixel only adds up; no frame will answer it.
      const after = context.state.getViewport();
      const moved =
        after.x !== before.x ||
        after.y !== before.y ||
        after.scale !== before.scale;
      if (moved) reservation?.bind(context);
      else reservation?.cancel();
      this.acknowledgeCamera('wheel', e, rect);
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
    if (this.context.cameraGesturePreview && e.isTrusted) {
      this.cameraDragButton = e.button;
      this.cameraDragBounds = this.context.canvas.getBoundingClientRect();
      this.acknowledgeCamera('drag', e, this.cameraDragBounds);
    }
  }

  onPointerMove(e: PointerEvent, _canvas: HTMLCanvasElement): void {
    if (!this.isPanning) return;
    this.panTo(e);
    if (this.cameraDragBounds) {
      this.acknowledgeCamera('drag', e, this.cameraDragBounds);
    }
  }

  private panTo({ clientX, clientY }: MouseEvent): void {
    const dx = clientX - this.lastPointerX;
    const dy = clientY - this.lastPointerY;
    if (dx === 0 && dy === 0) return;
    this.lastPointerX = clientX;
    this.lastPointerY = clientY;
    this.context.state.setViewport(({ x, y }) => ({ x: x + dx, y: y + dy }));
  }

  private finishPan(event?: PointerEvent): void {
    if (!this.isPanning) return;
    this.isPanning = false;
    const bounds = this.cameraDragBounds;
    this.cameraDragBounds = null;
    this.cameraDragButton = null;
    // Keep an exact final pose available while its scene frame is in flight.
    // A real release ends native prediction without dropping that pose.
    if (event?.type === 'pointerup' && event.isTrusted && bounds) {
      this.panTo(event);
      this.acknowledgeCamera('drag', event, bounds);
    } else {
      this.context.cameraGesturePreview?.cancel();
    }
    this.getCursorManager()?.resetTemporary();
  }

  onPointerUp(event: PointerEvent, _canvas: HTMLCanvasElement): void {
    this.finishPan(event);
  }

  onEscape(_context: EscapeContext): EscapeResolution {
    this.finishPan();
    return { handled: true, releasePointer: true };
  }

  get isActive(): boolean {
    return this.isPanning;
  }

  destroy(): void {
    this.context.cameraGesturePreview?.cancel();
    this.unsubKeyDown?.();
    this.unsubKeyUp?.();
    window.removeEventListener('blur', this.handleBlur);
    (
      this.context.interactionSurface ?? this.context.canvas
    ).removeEventListener('wheel', this.handleWheel);
  }
}
