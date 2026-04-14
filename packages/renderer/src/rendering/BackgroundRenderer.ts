import { Graphics } from 'pixi.js';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import {
  DOT_SPACING, DOT_RADIUS, DOT_LOD_THRESHOLD, DOT_MIN_SPACING,
  PIXEL_GRID_MIN_SPACING,
} from '../config';

export class BackgroundRenderer extends BaseRenderer {
  readonly name = 'background';
  private graphics!: Graphics;

  init(context: import('../core/EnginePlugin').EngineContext): void {
    super.init(context);
    this.graphics = new Graphics();
    context.layers.background.addChild(this.graphics);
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
    const { background, dotColor, backgroundPattern } = this.context.state.getTheme();

    app.renderer.background.color = background;

    const screenWidth = app.screen.width;
    const screenHeight = app.screen.height;

    this.graphics.clear();

    if (backgroundPattern === 'plain') return;

    // 1-unit pixel grid — shows when zoom makes individual pixels readable
    this.drawPixelGrid(viewportX, viewportY, scale, screenWidth, screenHeight, dotColor);

    // Dot grid with progressive LOD
    this.drawDotGrid(viewportX, viewportY, scale, screenWidth, screenHeight, dotColor);
  }

  /**
   * 1-unit pixel grid — always 1 world-pixel spacing. Visible only when the
   * screen-space gap between lines (= viewport scale) is wide enough to read.
   * Below PIXEL_GRID_MIN_SPACING the grid is too dense and fades out.
   */
  private drawPixelGrid(
    viewportX: number, viewportY: number, scale: number,
    screenWidth: number, screenHeight: number, color: number,
  ): void {
    // spacing = scale because 1 world-unit = `scale` screen pixels
    if (scale < PIXEL_GRID_MIN_SPACING) return;

    // Fade in as spacing grows past threshold
    const alpha = Math.min(0.15, (scale - PIXEL_GRID_MIN_SPACING) / PIXEL_GRID_MIN_SPACING * 0.15);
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
  ): void {
    let spacing = DOT_SPACING * scale;
    while (spacing < DOT_LOD_THRESHOLD) {
      spacing *= 2;
    }

    if (spacing < DOT_MIN_SPACING) return;

    const alpha = Math.min(1, (spacing - DOT_MIN_SPACING) / (DOT_LOD_THRESHOLD - DOT_MIN_SPACING));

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
    this.graphics.destroy();
  }
}
