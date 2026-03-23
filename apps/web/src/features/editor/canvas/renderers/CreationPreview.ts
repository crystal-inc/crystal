import { Graphics } from 'pixi.js';
import { useThemeColor } from '@/hooks/useThemeColor';

const PREVIEW_OPACITY = 0.5;

export interface PreviewState {
  type: 'rect' | 'ellipse' | 'frame' | 'line' | 'arrow' | 'text' | 'image';
  x: number;
  y: number;
  width: number;
  height: number;
  points?: [number, number][];
}

export class CreationPreviewRenderer {
  readonly graphics = new Graphics();

  constructor() {
    this.graphics.interactive = false;
    this.graphics.alpha = PREVIEW_OPACITY;
  }

  update(preview: PreviewState | null, viewportX: number, viewportY: number, scale: number): void {
    this.graphics.clear();
    if (!preview) return;

    const sx = preview.x * scale + viewportX;
    const sy = preview.y * scale + viewportY;
    const sw = preview.width * scale;
    const sh = preview.height * scale;

    switch (preview.type) {
      case 'frame':
        this.graphics.rect(sx, sy, sw, sh);
        this.graphics.stroke({ color: useThemeColor.getCssVar('--selection'), width: 1 });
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
        if (preview.points && preview.points.length >= 2) {
          const p0 = preview.points[0];
          const p1 = preview.points[preview.points.length - 1];
          this.graphics.moveTo(p0[0] * scale + viewportX, p0[1] * scale + viewportY);
          this.graphics.lineTo(p1[0] * scale + viewportX, p1[1] * scale + viewportY);
          this.graphics.stroke({ color: '#666666', width: 1 });
        }
        break;
      case 'text':
        this.graphics.rect(sx, sy, Math.max(sw, 100 * scale), Math.max(sh, 20 * scale));
        this.graphics.stroke({ color: useThemeColor.getCssVar('--selection'), width: 1 });
        break;
      case 'image':
        this.graphics.rect(sx, sy, sw, sh);
        this.graphics.stroke({ color: '#2196F3', width: 1 });
        break;
    }
  }

  destroy(): void {
    this.graphics.destroy();
  }
}
