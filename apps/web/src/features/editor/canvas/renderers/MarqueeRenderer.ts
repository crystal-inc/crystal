import { Graphics } from 'pixi.js';
import { useViewportStore } from '@/store/viewport';
import { useThemeColor } from '@/hooks/useThemeColor';
import type { MarqueeState } from '../handlers/interactions/MarqueeInteraction';

export class MarqueeRenderer {
  readonly graphics = new Graphics();

  update(marquee: MarqueeState | null): void {
    this.graphics.clear();
    if (!marquee) return;

    const { x, y, scale } = useViewportStore.getState();
    const sx = Math.min(marquee.startX, marquee.currentX) * scale + x;
    const sy = Math.min(marquee.startY, marquee.currentY) * scale + y;
    const sw = Math.abs(marquee.currentX - marquee.startX) * scale;
    const sh = Math.abs(marquee.currentY - marquee.startY) * scale;

    const color = useThemeColor.getCssVar('--selection');
    this.graphics.rect(sx, sy, sw, sh);
    this.graphics.fill({ color, alpha: 0.1 });
    this.graphics.stroke({ color, width: 1 });
  }

  destroy(): void {
    this.graphics.destroy();
  }
}
