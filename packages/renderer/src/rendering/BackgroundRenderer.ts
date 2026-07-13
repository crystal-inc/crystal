import { Graphics } from 'pixi.js';
import { cssToPixi } from '@repo/paint';
import { BaseRenderer } from './RenderingLayer';
import type { EngineContext } from '../core/EnginePlugin';
import {
  CANVAS_BACKGROUND_GESTURE_SLOT,
  readKeyedPresenceSlot,
} from '../core/PresenceProvider';
import type { CanvasBackgroundState, DirtyFlags } from '../types';
import {
  DOT_SPACING, DOT_RADIUS, DOT_LOD_THRESHOLD, DOT_MIN_SPACING,
  PIXEL_GRID_MIN_SPACING,
} from '../config';

export class BackgroundRenderer extends BaseRenderer {
  readonly name = 'background';
  private graphics!: Graphics;
  /** Unsubscribe for the canvas-background keyed-preview wake (see init). */
  private offBgPreview: (() => void) | null = null;

  init(context: EngineContext): void {
    super.init(context);
    this.graphics = new Graphics();
    context.layers.background.addChild(this.graphics);
    // A canvas-background docState gesture writes the new background to a keyed
    // presence slot (setLocalKey), which the DirtyTracker does NOT wake on. Wake
    // the render loop ourselves on every keyed change so the live preview paints;
    // DirtyTracker's poll then flags `background` and this redraws off the slot.
    this.offBgPreview = context.presence.subscribeKeyed(
      CANVAS_BACKGROUND_GESTURE_SLOT,
      () => context.requestRender(),
    );
    this.drawBackground();
  }

  shouldUpdate(dirty: DirtyFlags): boolean {
    return dirty.viewport || dirty.background;
  }

  update(_dirty: DirtyFlags): void {
    this.drawBackground();
  }

  private drawBackground(): void {
    const { app } = this.context;
    const { x: viewportX, y: viewportY, scale } = this.context.state.getViewport();
    const theme = this.context.state.getTheme();
    const { dotColor } = theme;

    // Live canvas-background preview: a docState gesture (property-panel color
    // scrub) writes the pending background to the keyed slot WITHOUT committing.
    // Render that over the committed background so the drag previews live; on
    // release the gesture's commit writes it to the doc + clears the slot, and
    // this reverts to the (now-updated) committed background.
    const override = asCanvasBackground(
      readKeyedPresenceSlot(this.context.presence, CANVAS_BACKGROUND_GESTURE_SLOT),
    );
    const background = override ? cssToPixi(override.color) : theme.background;
    const backgroundPattern = override ? override.pattern : theme.backgroundPattern;

    app.renderer.background.color = background;

    const screenWidth = app.screen.width;
    const screenHeight = app.screen.height;

    this.graphics.clear();

    // Pixel grid presence: 0 (below threshold) → 1 (fully visible).
    // Used to crossfade dots out as pixel grid fades in.
    const gridPresence = scale < PIXEL_GRID_MIN_SPACING
      ? 0
      : Math.min(1, (scale - PIXEL_GRID_MIN_SPACING) / PIXEL_GRID_MIN_SPACING);

    // 1-unit pixel grid — always drawn when zoom is high enough
    if (gridPresence > 0) {
      this.drawPixelGrid(viewportX, viewportY, scale, screenWidth, screenHeight, dotColor, gridPresence);
    }

    // Dot grid — fades out as pixel grid takes over, hidden when pattern is 'plain'
    if (backgroundPattern !== 'plain' && gridPresence < 1) {
      this.drawDotGrid(viewportX, viewportY, scale, screenWidth, screenHeight, dotColor, 1 - gridPresence);
    }
  }

  /**
   * 1-unit pixel grid — always 1 world-pixel spacing. Visible only when the
   * screen-space gap between lines (= viewport scale) is wide enough to read.
   * Below PIXEL_GRID_MIN_SPACING the grid is too dense and fades out.
   */
  private drawPixelGrid(
    viewportX: number, viewportY: number, scale: number,
    screenWidth: number, screenHeight: number, color: number,
    presence: number,
  ): void {
    const alpha = presence * 0.15;
    if (alpha <= 0) return;

    const offsetX = ((viewportX % scale) + scale) % scale;
    const offsetY = ((viewportY % scale) + scale) % scale;

    for (let x = offsetX; x < screenWidth; x += scale) {
      this.graphics.moveTo(x, 0);
      this.graphics.lineTo(x, screenHeight);
    }
    for (let y = offsetY; y < screenHeight; y += scale) {
      this.graphics.moveTo(0, y);
      this.graphics.lineTo(screenWidth, y);
    }

    this.graphics.stroke({ color, alpha, width: 1 });
  }

  private drawDotGrid(
    viewportX: number, viewportY: number, scale: number,
    screenWidth: number, screenHeight: number, dotColor: number,
    fade: number,
  ): void {
    let spacing = DOT_SPACING * scale;
    while (spacing < DOT_LOD_THRESHOLD) {
      spacing *= 2;
    }

    if (spacing < DOT_MIN_SPACING) return;

    const alpha = Math.min(1, (spacing - DOT_MIN_SPACING) / (DOT_LOD_THRESHOLD - DOT_MIN_SPACING)) * fade;

    const offsetX = ((viewportX % spacing) + spacing) % spacing;
    const offsetY = ((viewportY % spacing) + spacing) % spacing;

    for (let x = offsetX; x < screenWidth; x += spacing) {
      for (let y = offsetY; y < screenHeight; y += spacing) {
        this.graphics.circle(x, y, DOT_RADIUS);
      }
    }

    this.graphics.fill({ color: dotColor, alpha });
  }

  destroy(): void {
    this.offBgPreview?.();
    this.offBgPreview = null;
    this.graphics.destroy();
  }
}

/** Structural guard for the canvas-background keyed override (crosses as
 *  `unknown`). Both fields required — a malformed push falls through to the
 *  committed background rather than a half-applied preview. */
function asCanvasBackground(v: unknown): CanvasBackgroundState | null {
  if (v === null || typeof v !== 'object') return null;
  const bg = v as Partial<CanvasBackgroundState>;
  const valid = typeof bg.color === 'string' && (bg.pattern === 'dots' || bg.pattern === 'plain');
  return valid ? (v as CanvasBackgroundState) : null;
}
