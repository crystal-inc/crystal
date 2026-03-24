// packages/canvas-renderer/src/rendering/CreationPreviewRenderer.ts
import { Graphics } from 'pixi.js';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';

const PREVIEW_OPACITY = 0.5;

export interface PreviewState {
  type: 'rect' | 'ellipse' | 'frame' | 'line' | 'arrow' | 'text' | 'image';
  x: number;
  y: number;
  width: number;
  height: number;
  points?: [number, number][];
}

export class CreationPreviewRenderer extends BaseRenderer {
  readonly name = 'creationPreview';
  private graphics: Graphics | null = null;
  private preview: PreviewState | null = null;

  init(context: EngineContext): void {
    super.init(context);
    this.graphics = new Graphics();
    this.graphics.interactive = false;
    this.graphics.alpha = PREVIEW_OPACITY;
    context.layers.ui.addChild(this.graphics);
  }

  shouldUpdate(_dirty: DirtyFlags): boolean {
    // Preview is updated on demand via setPreview()
    return false;
  }

  update(_dirty: DirtyFlags): void {
    this.draw();
  }

  setPreview(preview: PreviewState | null): void {
    this.preview = preview;
    this.draw();
  }

  private draw(): void {
    if (!this.graphics) return;
    this.graphics.clear();
    if (!this.preview) return;

    const { x: viewportX, y: viewportY, scale } = this.context.state.getViewport();
    const { theme } = this.context.state.getTheme();

    const sx = this.preview.x * scale + viewportX;
    const sy = this.preview.y * scale + viewportY;
    const sw = this.preview.width * scale;
    const sh = this.preview.height * scale;

    // Use a theme-appropriate selection color
    const selectionColor = theme === 'dark' ? 0x4dabf7 : 0x2196f3;

    switch (this.preview.type) {
      case 'frame':
        this.graphics.rect(sx, sy, sw, sh);
        this.graphics.stroke({ color: selectionColor, width: 1 });
        break;
      case 'rect':
        this.graphics.rect(sx, sy, sw, sh);
        this.graphics.fill({ color: '#cccccc' });
        break;
      case 'ellipse':
        this.graphics.ellipse(sx + sw / 2, sy + sh / 2, sw / 2, sh / 2);
        this.graphics.fill({ color: '#cccccc' });
        break;
      case 'line':
      case 'arrow':
        if (this.preview.points && this.preview.points.length >= 2) {
          const p0 = this.preview.points[0]!;
          const p1 = this.preview.points[this.preview.points.length - 1]!;
          this.graphics.moveTo(p0[0]! * scale + viewportX, p0[1]! * scale + viewportY);
          this.graphics.lineTo(p1[0]! * scale + viewportX, p1[1]! * scale + viewportY);
          this.graphics.stroke({ color: '#666666', width: 1 });
        }
        break;
      case 'text':
        this.graphics.rect(sx, sy, Math.max(sw, 100 * scale), Math.max(sh, 20 * scale));
        this.graphics.stroke({ color: selectionColor, width: 1 });
        break;
      case 'image':
        this.graphics.rect(sx, sy, sw, sh);
        this.graphics.stroke({ color: '#2196F3', width: 1 });
        break;
    }
  }

  destroy(): void {
    this.graphics?.destroy();
  }
}
