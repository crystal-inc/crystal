// packages/canvas-renderer/src/rendering/BackgroundRenderer.ts
import { Graphics } from 'pixi.js';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import { DOT_SPACING, DOT_RADIUS } from '../config';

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

    const spacing = DOT_SPACING * scale;
    if (spacing < 4) return;

    const offsetX = viewportX % spacing;
    const offsetY = viewportY % spacing;

    for (let x = offsetX; x < screenWidth; x += spacing) {
      for (let y = offsetY; y < screenHeight; y += spacing) {
        this.graphics.circle(x, y, DOT_RADIUS);
      }
    }

    this.graphics.fill({ color: dotColor, alpha: 1 });
  }

  destroy(): void {
    this.graphics.destroy();
  }
}
