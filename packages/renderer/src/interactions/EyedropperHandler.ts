import type { RGBA } from '@repo/paint';
import { Rectangle } from 'pixi.js';
import { BaseInputHandler } from './InteractionLayer';
import type { EngineContext } from '../core/EnginePlugin';
import type { InteractionMode } from '../types';
import { isKey } from '../shortcuts/matching';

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
  private escapeHandler: ((e: KeyboardEvent) => void) | null = null;

  /**
   * When set, render-core is the active painter — color-picking reads from this
   * (the GL/Skia surface) instead of the PixiJS canvas. `null` keeps the PixiJS
   * `extract` path. The flip (9b.9) supplies render-core's `samplePixel`; until
   * then the Pixi path is preserved so nothing breaks before the cutover.
   */
  private readonly samplePixel: PixelSampler | null;

  constructor(samplePixel: PixelSampler | null = null) {
    super();
    this.samplePixel = samplePixel;
  }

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
    this.cancelCallback = onCancel;

    this.escapeHandler = (e: KeyboardEvent) => {
      if (isKey(e, 'escape')) this.cancel();
    };
    document.addEventListener('keydown', this.escapeHandler);
  }

  onPointerDown(event: PointerEvent, _canvas: HTMLCanvasElement): void {
    // The sampler may be async (an IPC host); resolve it off the sync pointer
    // handler. Nothing consumes the return value, so fire-and-forget is safe.
    void this.pickAndApply(event.clientX, event.clientY);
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
    this.context.state.setCursor('crosshair');
  }

  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {
    // handled in onPointerDown
  }

  onCancel(): void {
    this.cancel();
  }

  private async pickColor(clientX: number, clientY: number): Promise<RGBA | null> {
    const canvas = this.context.canvas;
    const rect = canvas.getBoundingClientRect();
    // CSS → DEVICE pixel. The same mapping for both painters: render-core paints
    // the GL/Skia surface at the canvas's device dimensions (the viewport `dpr`
    // it was pushed with), so `canvas.width / rect.width` folds in DPR for the
    // render-core read exactly as it does for the PixiJS canvas read.
    const x = Math.round((clientX - rect.left) * (canvas.width / rect.width));
    const y = Math.round((clientY - rect.top) * (canvas.height / rect.height));

    // RENDER-CORE PAINTER (the flip): read the pixel off the Skia surface. Its
    // `samplePixel` returns top-left-origin screen pixels (Skia handles the GL
    // bottom-left flip), so `(x, y)` is the same screen space as the Pixi path.
    if (this.samplePixel) {
      // `await` a sync result passes straight through; an async host's Promise
      // resolves here before the caller applies the color.
      return await this.samplePixel(x, y);
    }

    // PIXIJS PAINTER (pre-flip): extract the pixel from the Pixi stage. Only the
    // PixiJS `CanvasEngine` passes a context carrying `app`; the fork always
    // supplies `samplePixel` above, so this branch never runs under render-core.
    const app = (this.context as Partial<EngineContext>).app;
    if (!app) return null;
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
    this.cancelCallback = null;
    this.context.state.setCursor('default');
  }

  cancel(): void {
    if (this.cancelCallback) this.cancelCallback();
    this.deactivate();
  }

  destroy(): void {
    this.deactivate();
  }
}
