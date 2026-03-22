import { Graphics } from 'pixi.js';
import { DOT_SPACING, DOT_RADIUS } from '../../../constants/canvas';

export class BackgroundRenderer {
  readonly graphics = new Graphics();

  draw(
    viewportX: number,
    viewportY: number,
    scale: number,
    screenWidth: number,
    screenHeight: number,
    dotColor: string,
  ): void {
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
