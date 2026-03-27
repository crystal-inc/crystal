import type { RGBA } from '@repo/engine';
import { Rectangle } from 'pixi.js';
import { BaseInputHandler } from './InteractionLayer';
import type { InteractionMode } from '../types';

export class EyedropperHandler extends BaseInputHandler {
  readonly name = 'EyedropperHandler';
  readonly priority = 200;

  private onPick: ((color: RGBA) => void) | null = null;
  private onCancel: (() => void) | null = null;
  private escapeHandler: ((e: KeyboardEvent) => void) | null = null;

  isActiveInMode(mode: InteractionMode): boolean {
    return mode === 'eyedropper';
  }

  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    return true;
  }

  activate(
    onPick: (color: RGBA) => void,
    onCancel: () => void,
  ): void {
    this.deactivate();
    this.onPick = onPick;
    this.onCancel = onCancel;

    this.escapeHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') this.cancel();
    };
    document.addEventListener('keydown', this.escapeHandler);
  }

  onPointerDown(event: PointerEvent, _canvas: HTMLCanvasElement): void {
    const color = this.pickColor(event.clientX, event.clientY);
    if (color && this.onPick) {
      this.onPick(color);
      this.deactivate();
    } else {
      this.cancel();
    }
  }

  onPointerMove(_event: PointerEvent, _canvas: HTMLCanvasElement): void {
    this.context.state.setCursor('crosshair');
  }

  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {
    // handled in onPointerDown
  }

  private pickColor(clientX: number, clientY: number): RGBA | null {
    const app = this.context.app;
    const canvas = this.context.canvas;
    const rect = canvas.getBoundingClientRect();
    const x = Math.round((clientX - rect.left) * (canvas.width / rect.width));
    const y = Math.round((clientY - rect.top) * (canvas.height / rect.height));

    try {
      const pixels = app.renderer.extract.pixels({
        target: app.stage,
        frame: new Rectangle(x, y, 1, 1),
      });
      const data = pixels.pixels;
      if (data && data.length >= 4) {
        return {
          r: data[0]! / 255,
          g: data[1]! / 255,
          b: data[2]! / 255,
          a: data[3]! / 255,
        };
      }
    } catch {
      // extraction failed
    }
    return null;
  }

  private deactivate(): void {
    if (this.escapeHandler) {
      document.removeEventListener('keydown', this.escapeHandler);
      this.escapeHandler = null;
    }
    this.onPick = null;
    this.onCancel = null;
    this.context.state.setCursor('default');
  }

  cancel(): void {
    if (this.onCancel) this.onCancel();
    this.deactivate();
  }

  destroy(): void {
    if (this.escapeHandler) {
      document.removeEventListener('keydown', this.escapeHandler);
    }
    this.onPick = null;
    this.onCancel = null;
  }
}
