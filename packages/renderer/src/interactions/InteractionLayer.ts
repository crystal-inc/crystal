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
}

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
  destroy(): void {}
}

// TODO: Add prototyping after the interaction and presentation runtime model are approved.
export class InteractionLayer extends EngineLayer {
  private mode: InteractionMode = 'select';
  private activeHandler: InputHandler | null = null;

  initAll(context: SharedEngineContext): void {
    this.plugins.sort((a, b) => (b as InputHandler).priority - (a as InputHandler).priority);
    super.initAll(context);
  }

  route(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (event.type === 'pointerdown') {
      for (const plugin of this.plugins) {
        const handler = plugin as InputHandler;
        if (handler.isActiveInMode(this.mode) && handler.canHandle(event, canvas)) {
          this.activeHandler = handler;
          handler.onPointerDown(event, canvas);
          return;
        }
      }
    } else if (event.type === 'pointermove') {
      if (this.activeHandler) {
        this.activeHandler.onPointerMove(event, canvas);
      } else {
        for (const plugin of this.plugins) {
          const handler = plugin as InputHandler;
          if (handler.isActiveInMode(this.mode)) {
            handler.onPointerMove(event, canvas);
          }
        }
      }
    } else if (event.type === 'pointerup' || event.type === 'pointercancel') {
      if (this.activeHandler) {
        this.activeHandler.onPointerUp(event, canvas);
        this.activeHandler = null;
      }
    }
  }

  setMode(mode: InteractionMode): void { this.mode = mode; }
  getMode(): InteractionMode { return this.mode; }
}
