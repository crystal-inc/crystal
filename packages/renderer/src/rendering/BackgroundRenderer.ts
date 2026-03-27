// packages/renderer/src/rendering/BackgroundRenderer.ts
import { Graphics } from 'pixi.js';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import { DOT_SPACING, DOT_RADIUS, DOT_LOD_THRESHOLD, DOT_MIN_SPACING } from '../config';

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
    const { background, dotColor } = this.context.state.getTheme();

    app.renderer.background.color = background;

    const screenWidth = app.screen.width;
    const screenHeight = app.screen.height;

    this.graphics.clear();

    // Progressive LOD: double spacing at each threshold, skip dots that
    // would be too dense.  The raw spacing is the base grid scaled by zoom.
    let spacing = DOT_SPACING * scale;
    let lod = 1;
    while (spacing < DOT_LOD_THRESHOLD) {
      spacing *= 2;
      lod *= 2;
    }

    // Fully hidden when even the coarsest level is too dense
    if (spacing < DOT_MIN_SPACING) return;

    // Crossfade: alpha goes from 0→1 as spacing moves across the threshold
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
