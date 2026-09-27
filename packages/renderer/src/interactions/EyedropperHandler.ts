import type { RGBA } from '@repo/paint';
import {
  BaseInputHandler,
  type EscapeContext,
  type EscapeResolution,
} from './InteractionLayer';
import type { InteractionMode } from '../types';
import type { CursorManager } from '../systems/CursorManager';

/**
 * Reads the RGBA of a single DEVICE pixel at top-left screen-space `(x, y)` off
 * the painted surface. The flip's drop-in for the eyedropper: render-core's
 * `samplePixel` (a {@link import('../render-core/RenderCoreHost').RenderCoreHost}
 * method) satisfies this. Returns `null` when the read fails (out of bounds, no
 * painted surface). `x` / `y` are device pixels. An IPC host may answer with a
 * Promise (the pixel arrives after the round-trip); the handler awaits it.
 */
export type PixelSampler = (
  x: number,
  y: number,
) => RGBA | null | Promise<RGBA | null>;

export class EyedropperHandler extends BaseInputHandler {
  readonly name = 'EyedropperHandler';
  readonly priority = 200;

  private onPick: ((color: RGBA) => void) | null = null;
  private cancelCallback: (() => void) | null = null;

  /**
   * The active painter's pixel sampler — color-picking reads a device pixel off
   * render-core's GL/Skia surface through it. Injected by the host
   * (`core.samplePixel`).
   */
  private readonly samplePixel: PixelSampler;

  constructor(samplePixel: PixelSampler) {
    super();
    this.samplePixel = samplePixel;
  }

  isActiveInMode(mode: InteractionMode): boolean {
    return mode === 'eyedropper';
  }

  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    return true;
  }

  activate(onPick: (color: RGBA) => void, onCancel: () => void): void {
    this.deactivate();
    this.onPick = onPick;
    this.cancelCallback = onCancel;
  }

  onPointerDown(
    event: PointerEvent,
    _canvas: HTMLCanvasElement,
  ): Promise<void> {
    return this.pickAndApply(event.clientX, event.clientY);
  }

  private async pickAndApply(clientX: number, clientY: number): Promise<void> {
    const color = await this.pickColor(clientX, clientY);
    if (color && this.onPick) {
      this.onPick(color);
      this.deactivate();
    } else {
      this.cancel();
    }
  }

  onPointerMove(_event: PointerEvent, _canvas: HTMLCanvasElement): void {
    this.context
      .getPlugin<CursorManager>('cursorManager')
      ?.setTemporary('crosshair');
  }

  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {
    // handled in onPointerDown
  }

  onEscape(_context: EscapeContext): EscapeResolution {
    this.cancel();
    return { handled: true, releasePointer: true };
  }

  onCancel(): void {
    this.cancel();
  }

  private async pickColor(
    clientX: number,
    clientY: number,
  ): Promise<RGBA | null> {
    const canvas = this.context.canvas;
    const rect = canvas.getBoundingClientRect();
    // CSS → DEVICE pixel. The same mapping for both painters: render-core paints
    // the GL/Skia surface at the canvas's device dimensions (the viewport `dpr`
    // it was pushed with), so `canvas.width / rect.width` folds in DPR for the
    // render-core read exactly as it does for any canvas readback.
    const x = Math.round((clientX - rect.left) * (canvas.width / rect.width));
    const y = Math.round((clientY - rect.top) * (canvas.height / rect.height));

    // Read the pixel off the Skia surface. `samplePixel` returns top-left-origin
    // screen pixels (Skia handles the GL bottom-left flip). An IPC host may
    // answer with a Promise; `await` a sync result passes straight through.
    return await this.samplePixel(x, y);
  }

  private deactivate(): void {
    this.onPick = null;
    this.cancelCallback = null;
    this.context.getPlugin<CursorManager>('cursorManager')?.resetTemporary();
  }

  cancel(): void {
    if (this.cancelCallback) this.cancelCallback();
    this.deactivate();
  }

  isInteractionActive(): boolean {
    return this.cancelCallback !== null;
  }

  isEscapeActive(): boolean {
    return this.isInteractionActive();
  }

  destroy(): void {
    this.deactivate();
  }
}
