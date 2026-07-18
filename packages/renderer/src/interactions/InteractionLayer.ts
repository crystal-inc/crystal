import type { EnginePlugin, SharedEngineContext } from '../core/EnginePlugin';
import { EngineLayer } from '../core/EngineLayer';
import type { InteractionMode } from '../types';

export interface InputHandler extends EnginePlugin {
  readonly priority: number;
  isActiveInMode(mode: InteractionMode): boolean;
  canHandle(event: PointerEvent, canvas: HTMLCanvasElement): boolean;
  onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void;
  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void;
  onPointerUp(event: PointerEvent, canvas: HTMLCanvasElement): void;
  onCancel(reason: InteractionCancelReason, event?: PointerEvent, canvas?: HTMLCanvasElement): void;
  isInteractionActive(): boolean;
}

export type InteractionCancelReason =
  | 'pointer-cancel'
  | 'lost-capture'
  | 'context-changed'
  | 'destroy';

export abstract class BaseInputHandler implements InputHandler {
  abstract readonly name: string;
  abstract readonly priority: number;
  protected context!: SharedEngineContext;

  init(context: SharedEngineContext): void { this.context = context; }
  isActiveInMode(_mode: InteractionMode): boolean { return true; }
  abstract canHandle(event: PointerEvent, canvas: HTMLCanvasElement): boolean;
  abstract onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void;
  abstract onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void;
  abstract onPointerUp(event: PointerEvent, canvas: HTMLCanvasElement): void;
  onCancel(_reason: InteractionCancelReason, event?: PointerEvent, canvas?: HTMLCanvasElement): void {
    if (!event || !canvas) return;
    const normalized = event.type === 'pointercancel'
      ? event
      : new PointerEvent('pointercancel', {
          pointerId: event.pointerId,
          pointerType: event.pointerType,
          clientX: event.clientX,
          clientY: event.clientY,
          button: event.button,
          buttons: event.buttons,
        });
    this.onPointerUp(normalized, canvas);
  }
  isInteractionActive(): boolean { return false; }
  destroy(): void {}
}

// TODO: Add prototyping after the interaction and presentation runtime model are approved.
export class InteractionLayer extends EngineLayer {
  private mode: InteractionMode = 'select';
  private activeHandler: InputHandler | null = null;
  private activePointerId: number | null = null;
  private activeEvent: PointerEvent | null = null;
  private activeCanvas: HTMLCanvasElement | null = null;
  private activePageId: string | null = null;
  private activeGraph: unknown = null;
  private context: SharedEngineContext | null = null;
  private unsubscribeState: (() => void) | null = null;

  initAll(context: SharedEngineContext): void {
    this.context = context;
    context.canvas.style.touchAction = 'none';
    this.plugins.sort((a, b) => (b as InputHandler).priority - (a as InputHandler).priority);
    super.initAll(context);
    this.unsubscribeState = context.state.subscribe(() => this.reconcileContext());
  }

  route(event: PointerEvent, canvas: HTMLCanvasElement): void {
    this.reconcileContext();
    if (event.type === 'pointerdown') {
      if (this.activePointerId !== null && event.pointerId !== this.activePointerId) return;
      if (this.activeHandler?.isInteractionActive()) {
        this.activePointerId = event.pointerId;
        this.activeEvent = event;
        this.activeCanvas = canvas;
        this.activeHandler.onPointerDown(event, canvas);
        return;
      }
      for (const plugin of this.plugins) {
        const handler = plugin as InputHandler;
        if (handler.isActiveInMode(this.mode) && handler.canHandle(event, canvas)) {
          this.activeHandler = handler;
          this.activePointerId = event.pointerId;
          this.activeEvent = event;
          this.activeCanvas = canvas;
          this.captureContext();
          handler.onPointerDown(event, canvas);
          return;
        }
      }
    } else if (event.type === 'pointermove') {
      if (this.activePointerId !== null && event.pointerId !== this.activePointerId) return;
      if (this.activeHandler) {
        this.activeEvent = event;
        this.activeHandler.onPointerMove(event, canvas);
      } else {
        for (const plugin of this.plugins) {
          const handler = plugin as InputHandler;
          if (handler.isActiveInMode(this.mode)) {
            handler.onPointerMove(event, canvas);
          }
        }
      }
    } else if (event.type === 'pointerup') {
      if (!this.activeHandler || event.pointerId !== this.activePointerId) return;
      const handler = this.activeHandler;
      this.activeEvent = event;
      handler.onPointerUp(event, canvas);
      this.activePointerId = null;
      if (!handler.isInteractionActive()) this.clearActive();
    } else if (event.type === 'pointercancel' || event.type === 'lostpointercapture') {
      if (!this.activeHandler || event.pointerId !== this.activePointerId) return;
      this.cancelActive(event.type === 'pointercancel' ? 'pointer-cancel' : 'lost-capture', event, canvas);
    }
  }

  cancelActive(
    reason: InteractionCancelReason,
    event?: PointerEvent,
    canvas: HTMLCanvasElement | null = this.activeCanvas,
  ): void {
    const handler = this.activeHandler;
    const cancellationEvent = event ?? this.activeEvent ?? undefined;
    this.clearActive();
    if (handler) handler.onCancel(reason, cancellationEvent, canvas ?? undefined);
  }

  private captureContext(): void {
    const state = this.context?.state;
    this.activePageId = state?.getActivePageId() ?? null;
    this.activeGraph = state?.getGraph() ?? null;
  }

  private reconcileContext(): void {
    if (!this.activeHandler || !this.context) return;
    const state = this.context.state;
    if (state.getActivePageId() !== this.activePageId || state.getGraph() !== this.activeGraph) {
      this.cancelActive('context-changed');
    }
  }

  private clearActive(): void {
    this.activeHandler = null;
    this.activePointerId = null;
    this.activeEvent = null;
    this.activeCanvas = null;
    this.activePageId = null;
    this.activeGraph = null;
  }

  setMode(mode: InteractionMode): void { this.mode = mode; }
  getMode(): InteractionMode { return this.mode; }

  destroy(): void {
    this.cancelActive('destroy');
    this.unsubscribeState?.();
    this.unsubscribeState = null;
    this.context = null;
    super.destroy();
  }
}
