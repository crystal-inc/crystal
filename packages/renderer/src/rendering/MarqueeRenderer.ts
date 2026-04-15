// packages/renderer/src/rendering/MarqueeRenderer.ts
import { Graphics } from 'pixi.js';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';

export interface MarqueeState {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

export class MarqueeRenderer extends BaseRenderer {
  readonly name = 'marquee';
  private graphics: Graphics | null = null;
  private marquee: MarqueeState | null = null;

  init(context: EngineContext): void {
    super.init(context);
    this.graphics = new Graphics();
    context.layers.ui.addChild(this.graphics);
  }

  shouldUpdate(_dirty: DirtyFlags): boolean {
    // Marquee is updated on demand via setMarquee()
    return false;
  }

  update(_dirty: DirtyFlags): void {
    this.draw();
  }

  setMarquee(marquee: MarqueeState | null): void {
    this.marquee = marquee;
    this.draw();
    this.context.requestRender();
  }

  private draw(): void {
    if (!this.graphics) return;
    this.graphics.clear();
    if (!this.marquee) return;

    const { x, y, scale } = this.context.state.getViewport();
    const sx = Math.min(this.marquee.startX, this.marquee.currentX) * scale + x;
    const sy = Math.min(this.marquee.startY, this.marquee.currentY) * scale + y;
    const sw = Math.abs(this.marquee.currentX - this.marquee.startX) * scale;
    const sh = Math.abs(this.marquee.currentY - this.marquee.startY) * scale;

    const { primaryColor } = this.context.state.getTheme();
    this.graphics.rect(sx, sy, sw, sh);
    this.graphics.fill({ color: primaryColor, alpha: 0.1 });
    this.graphics.stroke({ color: primaryColor, width: 1 });
  }

  destroy(): void {
    this.graphics?.destroy();
  }
}
