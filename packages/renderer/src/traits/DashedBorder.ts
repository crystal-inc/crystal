import { Container, Graphics } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';

const DASH_COLOR = 0x9747FF;
const DASH_LENGTH = 8;
const GAP_LENGTH = 4;
const DASH_WIDTH = 1;

export class DashedBorder {
  private graphics: Graphics | null = null;

  constructor(private readonly parent: Container) {}

  update(node: BaseNode): void {
    const isComponentSet = hasComponent(node, 'componentSet');
    const childCount = node.components.children?.childrenIds.length ?? 0;
    const shouldShow = isComponentSet && childCount > 1;

    if (!shouldShow) {
      if (this.graphics) {
        this.graphics.visible = false;
      }
      return;
    }

    if (!this.graphics) {
      this.graphics = new Graphics();
      this.parent.addChild(this.graphics);
    }

    const { width, height } = node.components.transform;
    this.graphics.clear();
    this.graphics.setStrokeStyle({ width: DASH_WIDTH, color: DASH_COLOR });
    this.drawDashedRect(this.graphics, width, height);
    this.graphics.visible = true;
  }

  private drawDashedRect(g: Graphics, width: number, height: number): void {
    this.drawDashedLine(g, 0, 0, width, 0);
    this.drawDashedLine(g, width, 0, width, height);
    this.drawDashedLine(g, width, height, 0, height);
    this.drawDashedLine(g, 0, height, 0, 0);
  }

  private drawDashedLine(g: Graphics, x1: number, y1: number, x2: number, y2: number): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const ux = dx / dist;
    const uy = dy / dist;
    const stepLen = DASH_LENGTH + GAP_LENGTH;
    const steps = Math.floor(dist / stepLen);

    for (let i = 0; i < steps; i++) {
      const sx = x1 + ux * i * stepLen;
      const sy = y1 + uy * i * stepLen;
      g.moveTo(sx, sy);
      g.lineTo(sx + ux * DASH_LENGTH, sy + uy * DASH_LENGTH);
    }
    g.stroke();
  }

  destroy(): void {
    if (this.graphics) {
      this.graphics.destroy();
      this.graphics = null;
    }
  }
}
